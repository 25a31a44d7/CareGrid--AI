"""LangGraph multi-agent operational workflow with deterministic fallback and optional Gemini summary."""

from __future__ import annotations

import json
import uuid
from typing import Any, TypedDict

import httpx

from backend.config import get_gemini_api_key, get_gemini_model, is_fallback_forced
from backend.db import utc_now_iso
from backend.optimizer import OptimizationResult, compute_priority_score, solve_placements

try:
    from langgraph.graph import END, START, StateGraph  # type: ignore

    HAS_LANGGRAPH = True
except Exception:  # pragma: no cover - exercised when langgraph unavailable
    StateGraph = None
    START = None
    END = None
    HAS_LANGGRAPH = False


class CommandCenterState(TypedDict, total=False):
    units: list[dict[str, Any]]
    beds: list[dict[str, Any]]
    patients: list[dict[str, Any]]
    staff: list[dict[str, Any]]
    barriers: list[dict[str, Any]]
    prioritized_patients: list[dict[str, Any]]
    optimization_result: OptimizationResult
    discharge_candidates: list[dict[str, Any]]
    alerts: list[dict[str, Any]]
    agent_outputs: list[dict[str, Any]]
    llm_mode: str
    llm_summary: str


def _triage_support_node(state: CommandCenterState) -> dict[str, Any]:
    """Agent 1: Prioritize waiting patients strictly by synthetic acuity and wait time."""
    waiting = [p for p in state["patients"] if p["status"] == "waiting"]
    prioritized = sorted(
        waiting,
        key=lambda p: (-compute_priority_score(p["acuity_level"], p["wait_minutes"]), p["synthetic_code"]),
    )
    top_items = [
        f"{p['synthetic_code']}: Tier {p['acuity_level']}, {p['wait_minutes']}m wait -> {p['target_unit']}"
        for p in prioritized[:4]
    ]
    output = {
        "agent_name": "triage_support",
        "title": "Triage Support Agent",
        "status": "completed",
        "summary": (
            f"Ranked {len(prioritized)} waiting synthetic queue entries strictly by synthetic acuity tier "
            f"and wait duration (operational coordination only; no diagnosis or care guidance)."
        ),
        "highlights": top_items or ["No waiting entries in incoming queue."],
    }
    return {
        "prioritized_patients": prioritized,
        "agent_outputs": [*state.get("agent_outputs", []), output],
    }


def _bed_manager_node(state: CommandCenterState) -> dict[str, Any]:
    """Agent 2: Match prioritized patients with compatible available beds via OR-Tools or fallback."""
    opt = solve_placements(
        patients=state["prioritized_patients"],
        beds=state["beds"],
        staff=state["staff"],
        units=state["units"],
    )
    highlights = [
        f"{p.patient_code} -> {p.bed_id} ({p.target_unit}, Tier {p.acuity_level})"
        for p in opt.placements[:4]
    ]
    if opt.unmet:
        highlights.append(f"{len(opt.unmet)} waiting entry(ies) currently lack compatible capacity.")
    output = {
        "agent_name": "bed_manager",
        "title": "Bed Manager Agent",
        "status": "completed",
        "summary": (
            f"Evaluated unit capacity using {opt.mode}; matched {len(opt.placements)} placement(s) "
            f"with {len(opt.unmet)} unmet demand item(s)."
        ),
        "highlights": highlights or ["No compatible bed placements available."],
    }
    return {
        "optimization_result": opt,
        "agent_outputs": [*state.get("agent_outputs", []), output],
    }


def _staff_allocation_node(state: CommandCenterState) -> dict[str, Any]:
    """Agent 3: Verify active same-unit doctor & nurse allocations and summarize workload balance."""
    opt: OptimizationResult = state["optimization_result"]
    staff_by_id = {s["id"]: s for s in state["staff"]}
    active_docs = [s for s in state["staff"] if s["role"] == "doctor" and bool(s["active"])]
    active_nurses = [s for s in state["staff"] if s["role"] == "nurse" and bool(s["active"])]
    inactive_count = sum(1 for s in state["staff"] if not bool(s["active"]))

    highlights = [
        f"{p.patient_code} ({p.target_unit}): {p.doctor_name} + {p.nurse_name}"
        for p in opt.placements[:4]
    ]
    if inactive_count:
        highlights.append(f"Excluded {inactive_count} off-shift/inactive staff member(s) from assignments.")

    # Compute max load ratio among active staff
    max_util = max(
        (int(s["current_load"]) / max(1, int(s["max_load"])) for s in active_docs + active_nurses),
        default=0.0,
    )
    output = {
        "agent_name": "staff_allocation",
        "title": "Staff Allocation Agent",
        "status": "completed",
        "summary": (
            f"Paired {len(opt.placements)} placement(s) with active same-unit clinicians "
            f"({len(active_docs)} active doctors, {len(active_nurses)} active nurses; "
            f"peak current load {round(max_util * 100)}%)."
        ),
        "highlights": highlights or ["No staff assignments proposed."],
    }
    _ = staff_by_id
    return {
        "agent_outputs": [*state.get("agent_outputs", []), output],
    }


def _discharge_coordinator_node(state: CommandCenterState) -> dict[str, Any]:
    """Agent 4: Identify synthetic discharge barriers ready for human clearance review."""
    barriers = state["barriers"]
    ready = [b for b in barriers if b["status"] == "ready_for_review" and bool(b["ready_to_clear"])]
    active = [b for b in barriers if b["status"] == "active"]

    highlights = [
        f"{b['id']} ({b['bed_id']} / {b['unit_id']}): {b['barrier_type']} — ready for human review"
        for b in ready
    ]
    for b in active[:2]:
        highlights.append(f"{b['id']} ({b['bed_id']}): {b['barrier_type']} — in progress")

    output = {
        "agent_name": "discharge_coordinator",
        "title": "Discharge Coordination Agent",
        "status": "completed",
        "summary": (
            f"Tracked {len(ready)} discharge barrier(s) ready for operator clearance review and "
            f"{len(active)} barrier(s) still in progress."
        ),
        "highlights": highlights or ["No pending discharge barriers."],
    }
    return {
        "discharge_candidates": ready,
        "agent_outputs": [*state.get("agent_outputs", []), output],
    }


def _generate_optional_gemini_summary(
    *,
    unit_metrics: list[dict[str, Any]],
    unmet_by_unit: dict[str, int],
    ready_discharges_count: int,
    placements_count: int,
    alerts: list[dict[str, Any]],
) -> tuple[str, str]:
    """Produce a brief operational summary via Gemini using strictly non-identifying aggregates."""
    api_key = get_gemini_api_key()
    deterministic_summary = (
        f"Operational coordination snapshot: {placements_count} constraint-verified placement proposal(s) "
        f"and {ready_discharges_count} discharge review item(s) prepared. "
        f"Unmet queue demand: {sum(unmet_by_unit.values())} across {len(unmet_by_unit)} unit(s). "
        f"Active bottleneck alerts: {len(alerts)}. Human approval is required before any state change."
    )
    if not api_key:
        return "deterministic_local", deterministic_summary

    payload_summary = {
        "unit_metrics": unit_metrics,
        "unmet_demand_by_unit": unmet_by_unit,
        "proposed_placements": placements_count,
        "ready_discharge_reviews": ready_discharges_count,
        "alerts_count": len(alerts),
    }
    prompt = (
        "You are an operational hospital capacity coordinator assistant. "
        "Summarize the anonymized aggregate unit capacity metrics below in 2 concise sentences. "
        "Do NOT give clinical advice, diagnoses, or treatment recommendations, and remind the user "
        "that all actions require human approval.\n"
        f"Metrics: {json.dumps(payload_summary)}"
    )
    model = get_gemini_model()
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    try:
        with httpx.Client(timeout=8.0) as client:
            resp = client.post(
                url,
                params={"key": api_key},
                json={"contents": [{"parts": [{"text": prompt}]}]},
            )
            resp.raise_for_status()
            data = resp.json()
            text = (
                data.get("candidates", [{}])[0]
                .get("content", {})
                .get("parts", [{}])[0]
                .get("text", "")
                .strip()
            )
            if text:
                return "gemini", text
    except Exception:
        pass
    return "deterministic_local", deterministic_summary


def _surge_monitor_node(state: CommandCenterState) -> dict[str, Any]:
    """Agent 5: Detect unit occupancy bottlenecks, unmet demand, and summarize coordination posture."""
    units = state["units"]
    beds = state["beds"]
    staff = state["staff"]
    opt: OptimizationResult = state["optimization_result"]
    ready_discharges = state.get("discharge_candidates", [])

    alerts: list[dict[str, Any]] = []
    unit_metrics: list[dict[str, Any]] = []
    unmet_by_unit: dict[str, int] = {}
    for item in opt.unmet:
        unmet_by_unit[item.target_unit] = unmet_by_unit.get(item.target_unit, 0) + 1

    for u in units:
        u_beds = [b for b in beds if b["unit_id"] == u["id"]]
        total = len(u_beds)
        occupied = sum(1 for b in u_beds if b["status"] == "occupied")
        available = sum(1 for b in u_beds if b["status"] == "available")
        occ_pct = round((occupied / total) * 100, 1) if total else 0.0
        unit_metrics.append(
            {"unit": u["id"], "total": total, "occupied": occupied, "available": available, "occupancy_pct": occ_pct}
        )

        unmet_cnt = unmet_by_unit.get(u["id"], 0)
        if available == 0 or unmet_cnt > 0:
            severity = "critical" if (u["id"] in {"ED", "ICU"} and unmet_cnt > 0) or available == 0 else "warning"
            alerts.append(
                {
                    "severity": severity,
                    "unit_id": u["id"],
                    "title": f"{u['name']} Capacity Bottleneck",
                    "message": (
                        f"{available} available bed(s), {occ_pct}% occupied, "
                        f"and {unmet_cnt} unmet incoming queue request(s)."
                    ),
                }
            )
        elif occ_pct >= 75.0:
            alerts.append(
                {
                    "severity": "warning",
                    "unit_id": u["id"],
                    "title": f"{u['name']} Elevated Utilization",
                    "message": f"Unit is at {occ_pct}% occupancy ({occupied}/{total} occupied).",
                }
            )

    # Check staff near saturation
    for u in units:
        active_docs = [s for s in staff if s["unit_id"] == u["id"] and s["role"] == "doctor" and bool(s["active"])]
        rem_doc_cap = sum(int(s["max_load"]) - int(s["current_load"]) for s in active_docs)
        if rem_doc_cap <= 1:
            alerts.append(
                {
                    "severity": "warning",
                    "unit_id": u["id"],
                    "title": f"{u['name']} Physician Bandwidth Tight",
                    "message": f"Only {rem_doc_cap} remaining physician slot(s) across active {u['id']} doctors.",
                }
            )

    if ready_discharges:
        alerts.append(
            {
                "severity": "info",
                "unit_id": None,
                "title": "Discharge Capacity Unlock Available",
                "message": (
                    f"{len(ready_discharges)} discharge barrier(s) are ready for operator review "
                    f"and would free occupied beds if approved."
                ),
            }
        )

    llm_mode, llm_summary = _generate_optional_gemini_summary(
        unit_metrics=unit_metrics,
        unmet_by_unit=unmet_by_unit,
        ready_discharges_count=len(ready_discharges),
        placements_count=len(opt.placements),
        alerts=alerts,
    )

    output = {
        "agent_name": "surge_monitor",
        "title": "Surge Monitor Agent",
        "status": "completed",
        "summary": (
            f"Detected {len(alerts)} operational alert(s). "
            f"Summary mode: {llm_mode}. Ready for dry-run surge stress testing."
        ),
        "highlights": [f"[{a['severity'].upper()}] {a['title']}: {a['message']}" for a in alerts[:4]]
        or ["All units currently within nominal capacity thresholds."],
    }
    return {
        "alerts": alerts,
        "llm_mode": llm_mode,
        "llm_summary": llm_summary,
        "agent_outputs": [*state.get("agent_outputs", []), output],
    }


def run_multi_agent_workflow(
    *,
    units: list[dict[str, Any]],
    beds: list[dict[str, Any]],
    patients: list[dict[str, Any]],
    staff: list[dict[str, Any]],
    barriers: list[dict[str, Any]],
    force_fallback: bool | None = None,
) -> dict[str, Any]:
    """Execute the 5-agent workflow via LangGraph StateGraph or deterministic sequential fallback."""
    use_fallback = is_fallback_forced() if force_fallback is None else force_fallback

    initial_state: CommandCenterState = {
        "units": units,
        "beds": beds,
        "patients": patients,
        "staff": staff,
        "barriers": barriers,
        "agent_outputs": [],
    }

    if not use_fallback and HAS_LANGGRAPH and StateGraph is not None:
        graph = StateGraph(CommandCenterState)
        graph.add_node("triage_support", _triage_support_node)
        graph.add_node("bed_manager", _bed_manager_node)
        graph.add_node("staff_allocation", _staff_allocation_node)
        graph.add_node("discharge_coordinator", _discharge_coordinator_node)
        graph.add_node("surge_monitor", _surge_monitor_node)

        graph.add_edge(START, "triage_support")
        graph.add_edge("triage_support", "bed_manager")
        graph.add_edge("bed_manager", "staff_allocation")
        graph.add_edge("staff_allocation", "discharge_coordinator")
        graph.add_edge("discharge_coordinator", "surge_monitor")
        graph.add_edge("surge_monitor", END)

        compiled = graph.compile()
        final_state = compiled.invoke(initial_state)
        orchestration_mode = "langgraph"
    else:
        state = dict(initial_state)
        for node_fn in (
            _triage_support_node,
            _bed_manager_node,
            _staff_allocation_node,
            _discharge_coordinator_node,
            _surge_monitor_node,
        ):
            updates = node_fn(state)  # type: ignore[arg-type]
            state.update(updates)
        final_state = state
        orchestration_mode = "deterministic_fallback"

    opt: OptimizationResult = final_state["optimization_result"]
    return {
        "run_id": f"RUN-{uuid.uuid4().hex[:8].upper()}",
        "timestamp": utc_now_iso(),
        "orchestration_mode": orchestration_mode,
        "optimizer_mode": opt.mode,
        "llm_mode": final_state.get("llm_mode", "deterministic_local"),
        "llm_summary": final_state.get("llm_summary", ""),
        "agents": final_state.get("agent_outputs", []),
        "alerts": final_state.get("alerts", []),
        "optimization_result": opt,
        "discharge_candidates": final_state.get("discharge_candidates", []),
    }
