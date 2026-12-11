"""Application service layer for CareGrid operational workflows."""

from __future__ import annotations

import json
import sqlite3
import uuid
from typing import Any

from fastapi import HTTPException

from backend.agents import HAS_LANGGRAPH, run_multi_agent_workflow
from backend.config import DISCLAIMER_TEXT, get_gemini_api_key, is_fallback_forced
from backend.constraints import (
    validate_discharge_clearance_constraints,
    validate_placement_constraints,
)
from backend.db import append_audit_log, utc_now_iso
from backend.optimizer import HAS_ORTOOLS, solve_placements
from backend.schemas import (
    AgentOutputOut,
    AgentRunOut,
    AlertOut,
    AuditLogOut,
    BedOut,
    DashboardOut,
    DischargeBarrierOut,
    PatientOut,
    ProposalOut,
    StaffOut,
    SummaryStatsOut,
    SurgeSimulationOut,
    SurgeSimulationRequest,
    UnitOut,
)
from backend.seed import ensure_seeded, reset_demo_data
from backend.simulation import run_surge_simulation_dry_run

ACUITY_LABELS = {
    1: "Tier 1 (Critical)",
    2: "Tier 2 (High)",
    3: "Tier 3 (Moderate)",
    4: "Tier 4 (Standard)",
    5: "Tier 5 (Low)",
}


def _rows_to_dicts(rows: list[sqlite3.Row]) -> list[dict[str, Any]]:
    return [dict(r) for r in rows]


def _load_raw_state(conn: sqlite3.Connection) -> dict[str, list[dict[str, Any]]]:
    ensure_seeded(conn)
    return {
        "units": _rows_to_dicts(conn.execute("SELECT * FROM units ORDER BY is_emergency DESC, id").fetchall()),
        "beds": _rows_to_dicts(conn.execute("SELECT * FROM beds ORDER BY id").fetchall()),
        "patients": _rows_to_dicts(conn.execute("SELECT * FROM patients ORDER BY acuity_level ASC, wait_minutes DESC").fetchall()),
        "staff": _rows_to_dicts(conn.execute("SELECT * FROM staff ORDER BY role, unit_id, id").fetchall()),
        "barriers": _rows_to_dicts(conn.execute("SELECT * FROM discharge_barriers ORDER BY ready_to_clear DESC, id").fetchall()),
        "proposals": _rows_to_dicts(conn.execute("SELECT * FROM proposals ORDER BY created_at DESC, id DESC").fetchall()),
        "audit_logs": _rows_to_dicts(conn.execute("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 200").fetchall()),
    }


def get_runtime_modes() -> dict[str, str]:
    forced = is_fallback_forced()
    return {
        "orchestration": "deterministic_fallback" if (forced or not HAS_LANGGRAPH) else "langgraph",
        "optimizer": "deterministic_fallback" if (forced or not HAS_ORTOOLS) else "ortools",
        "llm_summary": "gemini" if get_gemini_api_key() else "deterministic_local",
        "data_mode": "synthetic_local",
    }


def build_dashboard(conn: sqlite3.Connection) -> DashboardOut:
    raw = _load_raw_state(conn)
    beds = raw["beds"]
    patients = raw["patients"]
    staff = raw["staff"]
    barriers = raw["barriers"]
    proposals = raw["proposals"]

    unit_outs: list[UnitOut] = []
    for u in raw["units"]:
        u_beds = [b for b in beds if b["unit_id"] == u["id"]]
        total = len(u_beds)
        avail = sum(1 for b in u_beds if b["status"] == "available")
        occ = sum(1 for b in u_beds if b["status"] == "occupied")
        clean = sum(1 for b in u_beds if b["status"] == "cleaning")
        blocked = sum(1 for b in u_beds if b["status"] == "blocked")
        occ_pct = round((occ / total) * 100, 1) if total else 0.0
        unit_outs.append(
            UnitOut(
                id=u["id"],
                name=u["name"],
                total_beds=total,
                available_beds=avail,
                occupied_beds=occ,
                cleaning_beds=clean,
                blocked_beds=blocked,
                occupancy_pct=occ_pct,
                compatible_acuity_min=int(u["compatible_acuity_min"]),
                compatible_acuity_max=int(u["compatible_acuity_max"]),
                is_emergency=bool(u["is_emergency"]),
            )
        )

    total_beds = len(beds)
    emergency_unit_ids = {u["id"] for u in raw["units"] if bool(u["is_emergency"])}
    emergency_beds = sum(1 for b in beds if b["unit_id"] in emergency_unit_ids)
    available_beds = sum(1 for b in beds if b["status"] == "available")
    occupied_beds = sum(1 for b in beds if b["status"] == "occupied")
    cleaning_beds = sum(1 for b in beds if b["status"] == "cleaning")
    blocked_beds = sum(1 for b in beds if b["status"] == "blocked")

    doctors = [s for s in staff if s["role"] == "doctor"]
    nurses = [s for s in staff if s["role"] == "nurse"]

    summary = SummaryStatsOut(
        total_beds=total_beds,
        emergency_beds=emergency_beds,
        available_beds=available_beds,
        occupied_beds=occupied_beds,
        cleaning_beds=cleaning_beds,
        blocked_beds=blocked_beds,
        overall_occupancy_pct=round((occupied_beds / total_beds) * 100, 1) if total_beds else 0.0,
        waiting_patients=sum(1 for p in patients if p["status"] == "waiting"),
        total_incoming_patients=len(patients),
        active_doctors=sum(1 for d in doctors if bool(d["active"])),
        total_doctors=len(doctors),
        active_nurses=sum(1 for n in nurses if bool(n["active"])),
        total_nurses=len(nurses),
        pending_proposals=sum(1 for pr in proposals if pr["status"] == "pending"),
        ready_discharge_barriers=sum(
            1 for b in barriers if b["status"] == "ready_for_review" and bool(b["ready_to_clear"])
        ),
    )

    latest_run_row = conn.execute(
        "SELECT * FROM agent_runs ORDER BY timestamp DESC LIMIT 1"
    ).fetchone()
    latest_agent_run = None
    if latest_run_row is not None:
        latest_agent_run = AgentRunOut(
            run_id=latest_run_row["run_id"],
            timestamp=latest_run_row["timestamp"],
            orchestration_mode=latest_run_row["orchestration_mode"],
            optimizer_mode=latest_run_row["optimizer_mode"],
            llm_mode=latest_run_row["llm_mode"],
            llm_summary=latest_run_row["llm_summary"],
            agents=[AgentOutputOut(**a) for a in json.loads(latest_run_row["agents_json"])],
            alerts=[AlertOut(**al) for al in json.loads(latest_run_row["alerts_json"])],
        )

    return DashboardOut(
        disclaimer=DISCLAIMER_TEXT,
        runtime_modes=get_runtime_modes(),
        summary=summary,
        units=unit_outs,
        beds=[BedOut(**b) for b in beds],
        patients=[
            PatientOut(
                **p,
                acuity_label=ACUITY_LABELS.get(int(p["acuity_level"]), f"Tier {p['acuity_level']}"),
            )
            for p in patients
        ],
        staff=[StaffOut(**{**s, "active": bool(s["active"])}) for s in staff],
        discharge_barriers=[
            DischargeBarrierOut(**{**b, "ready_to_clear": bool(b["ready_to_clear"])})
            for b in barriers
        ],
        proposals=[
            ProposalOut(
                id=pr["id"],
                proposal_type=pr["proposal_type"],
                status=pr["status"],
                patient_id=pr["patient_id"],
                patient_code=pr["patient_code"],
                bed_id=pr["bed_id"],
                doctor_id=pr["doctor_id"],
                doctor_name=pr["doctor_name"],
                nurse_id=pr["nurse_id"],
                nurse_name=pr["nurse_name"],
                barrier_id=pr["barrier_id"],
                target_unit=pr["target_unit"],
                priority_score=float(pr["priority_score"]),
                rationale=pr["rationale"],
                agent_source=pr["agent_source"],
                constraints_checked=json.loads(pr["constraints_checked_json"]),
                created_at=pr["created_at"],
                decided_at=pr["decided_at"],
                decided_by=pr["decided_by"],
                decision_note=pr["decision_note"],
            )
            for pr in proposals
        ],
        latest_agent_run=latest_agent_run,
        audit_logs=[
            AuditLogOut(
                id=a["id"],
                timestamp=a["timestamp"],
                event_type=a["event_type"],
                actor=a["actor"],
                summary=a["summary"],
                details=json.loads(a["details_json"]),
            )
            for a in raw["audit_logs"]
        ],
    )


def execute_agent_cycle(
    conn: sqlite3.Connection,
    *,
    generate_proposals: bool,
    actor: str,
) -> DashboardOut:
    raw = _load_raw_state(conn)
    result = run_multi_agent_workflow(
        units=raw["units"],
        beds=raw["beds"],
        patients=raw["patients"],
        staff=raw["staff"],
        barriers=raw["barriers"],
    )

    units_by_id = {u["id"]: u for u in raw["units"]}
    beds_by_id = {b["id"]: b for b in raw["beds"]}
    patients_by_id = {p["id"]: p for p in raw["patients"]}
    staff_by_id = {s["id"]: s for s in raw["staff"]}

    created_count = 0
    now = utc_now_iso()

    with conn:
        conn.execute(
            """
            INSERT INTO agent_runs (
                run_id, timestamp, orchestration_mode, optimizer_mode, llm_mode, llm_summary, agents_json, alerts_json
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                result["run_id"],
                result["timestamp"],
                result["orchestration_mode"],
                result["optimizer_mode"],
                result["llm_mode"],
                result["llm_summary"],
                json.dumps(result["agents"]),
                json.dumps(result["alerts"]),
            ),
        )

        if generate_proposals:
            existing_pending = conn.execute(
                "SELECT patient_id, bed_id, doctor_id, nurse_id, barrier_id FROM proposals WHERE status = 'pending'"
            ).fetchall()
            pending_patients = {r["patient_id"] for r in existing_pending if r["patient_id"]}
            pending_beds = {r["bed_id"] for r in existing_pending if r["bed_id"]}
            pending_barriers = {r["barrier_id"] for r in existing_pending if r["barrier_id"]}

            if pending_patients or pending_beds:
                pending_staff_load: dict[str, int] = {}
                for r in existing_pending:
                    if r["doctor_id"]:
                        pending_staff_load[r["doctor_id"]] = pending_staff_load.get(r["doctor_id"], 0) + 1
                    if r["nurse_id"]:
                        pending_staff_load[r["nurse_id"]] = pending_staff_load.get(r["nurse_id"], 0) + 1

                unreserved_patients = [p for p in raw["patients"] if p["id"] not in pending_patients]
                unreserved_beds = [b for b in raw["beds"] if b["id"] not in pending_beds]
                adjusted_staff = [
                    {
                        **s,
                        "current_load": int(s["current_load"]) + pending_staff_load.get(s["id"], 0),
                    }
                    for s in raw["staff"]
                ]
                opt = solve_placements(
                    patients=unreserved_patients,
                    beds=unreserved_beds,
                    staff=adjusted_staff,
                    units=raw["units"],
                )
            else:
                opt = result["optimization_result"]

            for p in opt.placements:
                if p.patient_id in pending_patients or p.bed_id in pending_beds:
                    continue
                check = validate_placement_constraints(
                    patient=patients_by_id.get(p.patient_id),
                    bed=beds_by_id.get(p.bed_id),
                    unit=units_by_id.get(p.target_unit),
                    doctor=staff_by_id.get(p.doctor_id),
                    nurse=staff_by_id.get(p.nurse_id),
                )
                if not check.valid:
                    continue

                prop_id = f"PROP-{uuid.uuid4().hex[:8].upper()}"
                conn.execute(
                    """
                    INSERT INTO proposals (
                        id, proposal_type, status, patient_id, patient_code, bed_id,
                        doctor_id, doctor_name, nurse_id, nurse_name, barrier_id,
                        target_unit, priority_score, rationale, agent_source,
                        constraints_checked_json, created_at
                    )
                    VALUES (?, 'placement', 'pending', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        prop_id,
                        p.patient_id,
                        p.patient_code,
                        p.bed_id,
                        p.doctor_id,
                        p.doctor_name,
                        p.nurse_id,
                        p.nurse_name,
                        p.target_unit,
                        p.priority_score,
                        f"[Operational Coordination Proposal] {p.rationale}",
                        f"{result['orchestration_mode']}+{result['optimizer_mode']}",
                        json.dumps(check.checks_passed),
                        now,
                    ),
                )
                pending_patients.add(p.patient_id)
                pending_beds.add(p.bed_id)
                created_count += 1

            for barrier in result["discharge_candidates"]:
                if barrier["id"] in pending_barriers:
                    continue
                bed = beds_by_id.get(barrier["bed_id"])
                check = validate_discharge_clearance_constraints(barrier=barrier, bed=bed)
                if not check.valid:
                    continue
                prop_id = f"PROP-{uuid.uuid4().hex[:8].upper()}"
                conn.execute(
                    """
                    INSERT INTO proposals (
                        id, proposal_type, status, patient_id, patient_code, bed_id,
                        doctor_id, doctor_name, nurse_id, nurse_name, barrier_id,
                        target_unit, priority_score, rationale, agent_source,
                        constraints_checked_json, created_at
                    )
                    VALUES (?, 'discharge_clearance', 'pending', NULL, ?, ?, NULL, NULL, NULL, NULL, ?, ?, 5500, ?, ?, ?, ?)
                    """,
                    (
                        prop_id,
                        barrier["patient_code"],
                        barrier["bed_id"],
                        barrier["id"],
                        barrier["unit_id"],
                        (
                            f"[Operational Discharge Review Proposal] {barrier['barrier_type']} on "
                            f"{barrier['bed_id']} ({barrier['unit_id']}) is marked ready for operator clearance."
                        ),
                        "discharge_coordinator",
                        json.dumps(check.checks_passed),
                        now,
                    ),
                )
                pending_barriers.add(barrier["id"])
                created_count += 1

        append_audit_log(
            conn,
            event_type="proposals_generated" if generate_proposals else "agent_analysis",
            actor=actor,
            summary=(
                f"Ran 5-agent workflow ({result['orchestration_mode']} / {result['optimizer_mode']}); "
                + (
                    f"queued {created_count} new human-review proposal(s)."
                    if generate_proposals
                    else f"surfaced {len(result['alerts'])} operational alert(s)."
                )
            ),
            details={
                "run_id": result["run_id"],
                "orchestration_mode": result["orchestration_mode"],
                "optimizer_mode": result["optimizer_mode"],
                "llm_mode": result["llm_mode"],
                "new_proposals": created_count,
                "alerts": len(result["alerts"]),
            },
        )

    return build_dashboard(conn)


def approve_proposal(
    conn: sqlite3.Connection,
    *,
    proposal_id: str,
    actor: str,
    note: str | None = None,
) -> DashboardOut:
    ensure_seeded(conn)
    now = utc_now_iso()
    conn.execute("BEGIN IMMEDIATE")
    try:
        prop_row = conn.execute("SELECT * FROM proposals WHERE id = ?", (proposal_id,)).fetchone()
        if prop_row is None:
            conn.rollback()
            raise HTTPException(status_code=404, detail=f"Proposal {proposal_id} not found.")
        prop = dict(prop_row)
        if prop["status"] != "pending":
            conn.rollback()
            raise HTTPException(
                status_code=409,
                detail=f"Proposal {proposal_id} cannot be approved (current status={prop['status']}).",
            )

        if prop["proposal_type"] == "placement":
            patient = conn.execute("SELECT * FROM patients WHERE id = ?", (prop["patient_id"],)).fetchone()
            bed = conn.execute("SELECT * FROM beds WHERE id = ?", (prop["bed_id"],)).fetchone()
            unit = (
                conn.execute("SELECT * FROM units WHERE id = ?", (bed["unit_id"],)).fetchone()
                if bed is not None
                else None
            )
            doctor = conn.execute("SELECT * FROM staff WHERE id = ?", (prop["doctor_id"],)).fetchone()
            nurse = conn.execute("SELECT * FROM staff WHERE id = ?", (prop["nurse_id"],)).fetchone()

            check = validate_placement_constraints(
                patient=dict(patient) if patient else None,
                bed=dict(bed) if bed else None,
                unit=dict(unit) if unit else None,
                doctor=dict(doctor) if doctor else None,
                nurse=dict(nurse) if nurse else None,
            )
            if not check.valid:
                reason_text = "; ".join(check.reasons)
                conn.execute(
                    """
                    UPDATE proposals
                    SET status = 'invalidated', decided_at = ?, decided_by = ?, decision_note = ?
                    WHERE id = ?
                    """,
                    (now, actor, f"Constraint recheck failed: {reason_text}", proposal_id),
                )
                append_audit_log(
                    conn,
                    event_type="constraint_recheck_failed",
                    actor=actor,
                    summary=f"Blocked approval of {proposal_id} on pre-apply constraint recheck: {reason_text}",
                    details={"proposal_id": proposal_id, "reasons": check.reasons},
                )
                conn.commit()
                raise HTTPException(status_code=409, detail=f"Constraint recheck failed: {reason_text}")

            # Apply placement atomically
            conn.execute(
                """
                UPDATE beds
                SET status = 'occupied', patient_code = ?, notes = 'Occupied via human-approved coordination'
                WHERE id = ?
                """,
                (prop["patient_code"], prop["bed_id"]),
            )
            conn.execute(
                """
                UPDATE patients
                SET status = 'admitted', assigned_bed_id = ?, assigned_doctor_id = ?, assigned_nurse_id = ?
                WHERE id = ?
                """,
                (prop["bed_id"], prop["doctor_id"], prop["nurse_id"], prop["patient_id"]),
            )
            conn.execute("UPDATE staff SET current_load = current_load + 1 WHERE id IN (?, ?)", (prop["doctor_id"], prop["nurse_id"]))
            conn.execute(
                """
                UPDATE proposals
                SET status = 'approved', decided_at = ?, decided_by = ?, decision_note = ?
                WHERE id = ?
                """,
                (now, actor, note or "Approved after pre-apply constraint recheck.", proposal_id),
            )
            append_audit_log(
                conn,
                event_type="proposal_approved",
                actor=actor,
                summary=(
                    f"Approved placement {proposal_id}: {prop['patient_code']} -> {prop['bed_id']} "
                    f"({prop['target_unit']}) with {prop['doctor_name']} & {prop['nurse_name']}."
                ),
                details={
                    "proposal_id": proposal_id,
                    "proposal_type": "placement",
                    "patient_code": prop["patient_code"],
                    "bed_id": prop["bed_id"],
                    "doctor_id": prop["doctor_id"],
                    "nurse_id": prop["nurse_id"],
                    "note": note,
                },
            )

        elif prop["proposal_type"] == "discharge_clearance":
            barrier = conn.execute(
                "SELECT * FROM discharge_barriers WHERE id = ?", (prop["barrier_id"],)
            ).fetchone()
            bed = conn.execute("SELECT * FROM beds WHERE id = ?", (prop["bed_id"],)).fetchone()
            check = validate_discharge_clearance_constraints(
                barrier=dict(barrier) if barrier else None,
                bed=dict(bed) if bed else None,
            )
            if not check.valid:
                reason_text = "; ".join(check.reasons)
                conn.execute(
                    """
                    UPDATE proposals
                    SET status = 'invalidated', decided_at = ?, decided_by = ?, decision_note = ?
                    WHERE id = ?
                    """,
                    (now, actor, f"Constraint recheck failed: {reason_text}", proposal_id),
                )
                append_audit_log(
                    conn,
                    event_type="constraint_recheck_failed",
                    actor=actor,
                    summary=f"Blocked discharge approval of {proposal_id}: {reason_text}",
                    details={"proposal_id": proposal_id, "reasons": check.reasons},
                )
                conn.commit()
                raise HTTPException(status_code=409, detail=f"Constraint recheck failed: {reason_text}")

            conn.execute(
                """
                UPDATE discharge_barriers
                SET status = 'resolved', ready_to_clear = 0, updated_at = ?
                WHERE id = ?
                """,
                (now, prop["barrier_id"]),
            )
            conn.execute(
                """
                UPDATE beds
                SET status = 'available', patient_code = NULL, notes = 'Cleared via approved discharge coordination'
                WHERE id = ?
                """,
                (prop["bed_id"],),
            )
            conn.execute(
                """
                UPDATE proposals
                SET status = 'approved', decided_at = ?, decided_by = ?, decision_note = ?
                WHERE id = ?
                """,
                (now, actor, note or "Discharge clearance approved; bed returned to available pool.", proposal_id),
            )
            append_audit_log(
                conn,
                event_type="discharge_approved",
                actor=actor,
                summary=(
                    f"Approved discharge clearance {proposal_id}: resolved {prop['barrier_id']} "
                    f"and returned {prop['bed_id']} ({prop['target_unit']}) to available."
                ),
                details={
                    "proposal_id": proposal_id,
                    "barrier_id": prop["barrier_id"],
                    "bed_id": prop["bed_id"],
                    "unit_id": prop["target_unit"],
                    "note": note,
                },
            )
        conn.commit()
    except HTTPException:
        raise
    except Exception as exc:
        conn.rollback()
        raise HTTPException(status_code=500, detail=f"Failed to approve proposal: {exc}") from exc

    return build_dashboard(conn)


def reject_proposal(
    conn: sqlite3.Connection,
    *,
    proposal_id: str,
    actor: str,
    note: str | None = None,
) -> DashboardOut:
    ensure_seeded(conn)
    now = utc_now_iso()
    with conn:
        prop_row = conn.execute("SELECT * FROM proposals WHERE id = ?", (proposal_id,)).fetchone()
        if prop_row is None:
            raise HTTPException(status_code=404, detail=f"Proposal {proposal_id} not found.")
        prop = dict(prop_row)
        if prop["status"] != "pending":
            raise HTTPException(
                status_code=409,
                detail=f"Proposal {proposal_id} cannot be rejected (current status={prop['status']}).",
            )
        conn.execute(
            """
            UPDATE proposals
            SET status = 'rejected', decided_at = ?, decided_by = ?, decision_note = ?
            WHERE id = ?
            """,
            (now, actor, note or "Rejected by human operator; operational state unchanged.", proposal_id),
        )
        append_audit_log(
            conn,
            event_type="proposal_rejected",
            actor=actor,
            summary=(
                f"Rejected {prop['proposal_type']} proposal {proposal_id} "
                f"({prop['patient_code'] or prop['barrier_id']}); live operational state unchanged."
            ),
            details={
                "proposal_id": proposal_id,
                "proposal_type": prop["proposal_type"],
                "bed_id": prop["bed_id"],
                "note": note,
            },
        )
    return build_dashboard(conn)


def run_surge_simulation(conn: sqlite3.Connection, req: SurgeSimulationRequest) -> SurgeSimulationOut:
    raw = _load_raw_state(conn)
    outcome = run_surge_simulation_dry_run(
        req=req,
        units=raw["units"],
        beds=raw["beds"],
        patients=raw["patients"],
        staff=raw["staff"],
        barriers=raw["barriers"],
    )
    append_audit_log(
        conn,
        event_type="simulation_run",
        actor=req.actor,
        summary=(
            f"Dry-run surge simulation (+{req.additional_patients} arrivals, unit={req.target_unit}): "
            f"{outcome.projected_placements_count} projected placements, {outcome.unmet_demand_count} unmet demand. "
            f"Live records untouched."
        ),
        details={
            "dry_run": True,
            "additional_patients": req.additional_patients,
            "target_unit": req.target_unit,
            "acuity_tier": req.acuity_tier,
            "include_ready_discharges": req.include_ready_discharges,
            "projected_placements": outcome.projected_placements_count,
            "unmet_demand": outcome.unmet_demand_count,
        },
        commit=True,
    )
    return outcome


def reset_demo(conn: sqlite3.Connection, *, actor: str) -> DashboardOut:
    reset_demo_data(conn, actor=actor, log_event=True, event_type="demo_reset")
    return build_dashboard(conn)
