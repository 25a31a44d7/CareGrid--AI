"""Application service layer for CareGrid operational workflows with hospital isolation and RBAC audit."""

from __future__ import annotations

import json
import sqlite3
import uuid
from typing import Any

from fastapi import HTTPException, status

from backend.agents import HAS_LANGGRAPH, run_multi_agent_workflow
from backend.auth import AuthenticatedUser, is_demo_login_enabled
from backend.config import DISCLAIMER_TEXT, get_gemini_api_key, is_fallback_forced
from backend.constraints import (
    validate_discharge_clearance_constraints,
    validate_placement_constraints,
)
from backend.db import append_audit_log, utc_now_iso
from backend.migrations import DEFAULT_DEMO_HOSPITAL_ID
from backend.optimizer import HAS_ORTOOLS, solve_placements
from backend.schemas import (
    AgentOutputOut,
    AgentRunOut,
    AlertOut,
    AuditLogOut,
    BedOut,
    DashboardOut,
    DischargeBarrierOut,
    DischargeQueueItemOut,
    PatientOut,
    ProposalOut,
    QueueReadyDischargesOut,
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


AUDIT_LOG_ALLOWED_ROLES = frozenset({"ADMIN", "APPROVER"})


def can_view_audit_logs(user: AuthenticatedUser) -> bool:
    """Only authenticated ADMIN and APPROVER operators may receive audit log entries."""
    return (not user.is_demo_session) and (user.role in AUDIT_LOG_ALLOWED_ROLES)


def _rows_to_dicts(rows: list[sqlite3.Row]) -> list[dict[str, Any]]:
    return [dict(r) for r in rows]


def _load_raw_state(
    conn: sqlite3.Connection,
    hospital_id: str = DEFAULT_DEMO_HOSPITAL_ID,
    *,
    synthetic_only: bool = False,
    include_audit_logs: bool = True,
) -> dict[str, list[dict[str, Any]]]:
    ensure_seeded_if_needed = True
    has_units = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='units'"
    ).fetchone()
    if has_units and conn.execute("SELECT COUNT(*) FROM units").fetchone()[0] > 0:
        ensure_seeded_if_needed = False
    if ensure_seeded_if_needed:
        ensure_seeded(conn)
    src_clause = " AND data_source = 'SYNTHETIC_DEMO'" if synthetic_only else ""
    return {
        "units": _rows_to_dicts(
            conn.execute(
                f"SELECT * FROM units WHERE hospital_id = ?{src_clause} ORDER BY is_emergency DESC, id",
                (hospital_id,),
            ).fetchall()
        ),
        "beds": _rows_to_dicts(
            conn.execute(
                f"SELECT * FROM beds WHERE hospital_id = ?{src_clause} ORDER BY id",
                (hospital_id,),
            ).fetchall()
        ),
        "patients": _rows_to_dicts(
            conn.execute(
                f"SELECT * FROM patients WHERE hospital_id = ?{src_clause} ORDER BY acuity_level ASC, wait_minutes DESC",
                (hospital_id,),
            ).fetchall()
        ),
        "staff": _rows_to_dicts(
            conn.execute(
                f"SELECT * FROM staff WHERE hospital_id = ?{src_clause} ORDER BY role, unit_id, id",
                (hospital_id,),
            ).fetchall()
        ),
        "barriers": _rows_to_dicts(
            conn.execute(
                f"SELECT * FROM discharge_barriers WHERE hospital_id = ?{src_clause} ORDER BY ready_to_clear DESC, id",
                (hospital_id,),
            ).fetchall()
        ),
        "proposals": _rows_to_dicts(
            conn.execute(
                f"SELECT * FROM proposals WHERE hospital_id = ?{src_clause} ORDER BY created_at DESC, rowid DESC",
                (hospital_id,),
            ).fetchall()
        ),
        "audit_logs": _rows_to_dicts(
            conn.execute(
                "SELECT * FROM audit_logs WHERE hospital_id = ? ORDER BY id DESC LIMIT 200",
                (hospital_id,),
            ).fetchall()
        )
        if include_audit_logs
        else [],
    }


def get_runtime_modes() -> dict[str, str]:
    forced = is_fallback_forced()
    return {
        "orchestration": "deterministic_fallback" if (forced or not HAS_LANGGRAPH) else "langgraph",
        "optimizer": "deterministic_fallback" if (forced or not HAS_ORTOOLS) else "ortools",
        "llm_summary": "gemini" if get_gemini_api_key() else "deterministic_local",
        "data_mode": "synthetic_local",
    }


def build_dashboard(
    conn: sqlite3.Connection,
    *,
    hospital_id: str = DEFAULT_DEMO_HOSPITAL_ID,
    synthetic_only: bool = False,
    demo_mode: bool = False,
    include_audit_logs: bool = False,
    demo_login_enabled: bool | None = None,
) -> DashboardOut:
    audit_allowed = (not demo_mode) and include_audit_logs
    raw = _load_raw_state(
        conn,
        hospital_id=hospital_id,
        synthetic_only=synthetic_only,
        include_audit_logs=audit_allowed,
    )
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
                hospital_id=u.get("hospital_id", hospital_id),
                data_source=u.get("data_source", "SYNTHETIC_DEMO"),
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

    src_clause = " AND data_source = 'SYNTHETIC_DEMO'" if synthetic_only else ""
    latest_run_row = conn.execute(
        f"SELECT * FROM agent_runs WHERE hospital_id = ?{src_clause} ORDER BY timestamp DESC, rowid DESC LIMIT 1",
        (hospital_id,),
    ).fetchone()
    latest_agent_run = None
    if latest_run_row is not None:
        parsed_agents = [AgentOutputOut(**a) for a in json.loads(latest_run_row["agents_json"])]
        failed_entry = next((a for a in parsed_agents if a.status == "failed"), None)
        skipped_entry = next((a for a in parsed_agents if a.status == "skipped"), None)
        run_status: str = "failed" if failed_entry else ("partial" if skipped_entry else "completed")
        latest_agent_run = AgentRunOut(
            run_id=latest_run_row["run_id"],
            timestamp=latest_run_row["timestamp"],
            status=run_status,  # type: ignore[arg-type]
            failed_agent=failed_entry.agent_name if failed_entry else None,
            failure_reason=(failed_entry.error or failed_entry.summary) if failed_entry else None,
            orchestration_mode=latest_run_row["orchestration_mode"],
            optimizer_mode=latest_run_row["optimizer_mode"],
            llm_mode=latest_run_row["llm_mode"],
            llm_summary=latest_run_row["llm_summary"],
            agents=parsed_agents,
            alerts=[AlertOut(**al) for al in json.loads(latest_run_row["alerts_json"])],
        )

    sources_present = sorted(
        {
            row.get("data_source", "SYNTHETIC_DEMO")
            for collection in (raw["units"], raw["beds"], raw["patients"], raw["staff"], raw["barriers"])
            for row in collection
        }
    ) or ["SYNTHETIC_DEMO"]

    audit_by_proposal: dict[str, dict[str, Any]] = {}
    if audit_allowed:
        for row in raw["audit_logs"]:
            if row.get("entity_type") == "proposal" and row.get("entity_id"):
                pid = str(row["entity_id"])
                if pid not in audit_by_proposal:
                    audit_by_proposal[pid] = row

    role_by_display_name: dict[str, str] = {}
    if not demo_mode:
        for u_row in conn.execute(
            "SELECT display_name, role FROM users WHERE hospital_id = ?",
            (hospital_id,),
        ).fetchall():
            role_by_display_name[str(u_row["display_name"])] = str(u_row["role"])

    def _proposal_decision_meta(pr: dict[str, Any]) -> tuple[str | None, int | None, str | None]:
        audit_row = audit_by_proposal.get(pr["id"])
        audit_id = int(audit_row["id"]) if audit_row else None
        audit_summary = str(audit_row["summary"]) if audit_row else None
        role: str | None = None
        if not demo_mode:
            if audit_row:
                try:
                    parsed_details = json.loads(audit_row.get("details_json") or "{}")
                    if parsed_details.get("reviewer_role"):
                        role = str(parsed_details["reviewer_role"])
                except Exception:
                    role = None
            if role is None and pr.get("decided_by"):
                role = role_by_display_name.get(str(pr["decided_by"]))
        return role, audit_id, audit_summary

    return DashboardOut(
        disclaimer=DISCLAIMER_TEXT,
        demo_mode=demo_mode,
        demo_login_enabled=is_demo_login_enabled() if demo_login_enabled is None else demo_login_enabled,
        access_mode="public_readonly_demo" if demo_mode else "authenticated",
        audit_logs_restricted=not audit_allowed,
        hospital_id=hospital_id,
        data_sources_present=sources_present,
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
                decided_by=(
                    "Authorized Operator" if (demo_mode and pr.get("decided_by")) else pr["decided_by"]
                ),
                reviewer_role=_proposal_decision_meta(pr)[0],
                decision_note=pr["decision_note"],
                audit_event_id=_proposal_decision_meta(pr)[1],
                audit_summary=_proposal_decision_meta(pr)[2],
                hospital_id=pr.get("hospital_id", hospital_id),
                data_source=pr.get("data_source", "SYNTHETIC_DEMO"),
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
                hospital_id=a.get("hospital_id", hospital_id),
                user_id=a.get("user_id"),
                action=a.get("action"),
                entity_type=a.get("entity_type"),
                entity_id=a.get("entity_id"),
                outcome=a.get("outcome", "SUCCESS"),
            )
            for a in raw["audit_logs"]
        ],
    )


def execute_agent_cycle(
    conn: sqlite3.Connection,
    *,
    generate_proposals: bool,
    user: AuthenticatedUser,
    demo_login_enabled: bool | None = None,
) -> DashboardOut:
    hospital_id = user.hospital_id
    audit_user_id = None if user.is_demo_session else user.id
    raw = _load_raw_state(conn, hospital_id=hospital_id, synthetic_only=user.is_demo_session)

    existing_pending = conn.execute(
        """
        SELECT patient_id, bed_id, doctor_id, nurse_id, barrier_id
        FROM proposals
        WHERE status = 'pending' AND hospital_id = ?
        """,
        (hospital_id,),
    ).fetchall()
    pending_patients = {r["patient_id"] for r in existing_pending if r["patient_id"]}
    pending_beds = {r["bed_id"] for r in existing_pending if r["bed_id"]}
    pending_barriers = {r["barrier_id"] for r in existing_pending if r["barrier_id"]}
    pending_staff_load: dict[str, int] = {}
    for r in existing_pending:
        if r["doctor_id"]:
            pending_staff_load[r["doctor_id"]] = pending_staff_load.get(r["doctor_id"], 0) + 1
        if r["nurse_id"]:
            pending_staff_load[r["nurse_id"]] = pending_staff_load.get(r["nurse_id"], 0) + 1

    result = run_multi_agent_workflow(
        units=raw["units"],
        beds=raw["beds"],
        patients=raw["patients"],
        staff=raw["staff"],
        barriers=raw["barriers"],
        reserved_patient_ids=pending_patients,
        reserved_bed_ids=pending_beds,
        reserved_barrier_ids=pending_barriers,
        pending_staff_load=pending_staff_load,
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
                run_id, timestamp, orchestration_mode, optimizer_mode, llm_mode, llm_summary,
                agents_json, alerts_json, hospital_id, data_source
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNTHETIC_DEMO')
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
                hospital_id,
            ),
        )

        if result.get("workflow_status") == "failed":
            failed_agent = result.get("failed_agent") or "unknown_agent"
            failure_reason = result.get("failure_reason") or "Unknown workflow failure."
            append_audit_log(
                conn,
                event_type="agent_analysis_failed",
                actor=user.display_name,
                user_id=audit_user_id,
                hospital_id=hospital_id,
                action="proposals_generated" if generate_proposals else "agent_analysis",
                entity_type="agent_run",
                entity_id=result["run_id"],
                outcome="FAILED",
                summary=f"Workflow {result['run_id']} failed in {failed_agent}: {failure_reason}",
                details={
                    "run_id": result["run_id"],
                    "failed_agent": failed_agent,
                    "failure_reason": failure_reason,
                    "orchestration_mode": result["orchestration_mode"],
                    "generate_proposals": generate_proposals,
                    **({"demo_mode": True} if user.is_demo_session else {}),
                },
            )
        elif generate_proposals:
            opt = result["optimization_result"]
            if opt is not None:
                for p in opt.placements:
                    if p.patient_id in pending_patients or p.bed_id in pending_beds:
                        continue
                    patient_row = patients_by_id.get(p.patient_id)
                    bed_row = beds_by_id.get(p.bed_id)
                    check = validate_placement_constraints(
                        patient=patient_row,
                        bed=bed_row,
                        unit=units_by_id.get(p.target_unit),
                        doctor=staff_by_id.get(p.doctor_id),
                        nurse=staff_by_id.get(p.nurse_id),
                    )
                    if not check.valid:
                        continue

                    source = (
                        patient_row.get("data_source", "SYNTHETIC_DEMO")
                        if patient_row
                        else "SYNTHETIC_DEMO"
                    )
                    prop_id = f"PROP-{uuid.uuid4().hex[:8].upper()}"
                    conn.execute(
                        """
                        INSERT INTO proposals (
                            id, proposal_type, status, patient_id, patient_code, bed_id,
                            doctor_id, doctor_name, nurse_id, nurse_name, barrier_id,
                            target_unit, priority_score, rationale, agent_source,
                            constraints_checked_json, created_at, hospital_id, data_source
                        )
                        VALUES (?, 'placement', 'pending', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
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
                            hospital_id,
                            source,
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
                        constraints_checked_json, created_at, hospital_id, data_source
                    )
                    VALUES (?, 'discharge_clearance', 'pending', NULL, ?, ?, NULL, NULL, NULL, NULL, ?, ?, 5500, ?, ?, ?, ?, ?, ?)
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
                        hospital_id,
                        barrier.get("data_source", "SYNTHETIC_DEMO"),
                    ),
                )
                pending_barriers.add(barrier["id"])
                created_count += 1

        if result.get("workflow_status") != "failed":
            event_type = "proposals_generated" if generate_proposals else "agent_analysis"
            append_audit_log(
                conn,
                event_type=event_type,
                actor=user.display_name,
                user_id=audit_user_id,
                hospital_id=hospital_id,
                action=event_type,
                entity_type="agent_run",
                entity_id=result["run_id"],
                outcome="SUCCESS",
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
                    **({"demo_mode": True} if user.is_demo_session else {}),
                },
            )

    if result.get("workflow_status") == "failed":
        failed_agent = result.get("failed_agent") or "unknown_agent"
        failure_reason = result.get("failure_reason") or "Unknown workflow failure."
        raise HTTPException(
            status_code=500,
            detail=f"Agent workflow {result['run_id']} failed in {failed_agent}: {failure_reason}",
        )

    return build_dashboard(
        conn,
        hospital_id=hospital_id,
        synthetic_only=user.is_demo_session,
        demo_mode=user.is_demo_session,
        include_audit_logs=can_view_audit_logs(user),
        demo_login_enabled=demo_login_enabled,
    )


def queue_ready_discharges(
    conn: sqlite3.Connection,
    *,
    user: AuthenticatedUser,
    demo_login_enabled: bool | None = None,
) -> QueueReadyDischargesOut:
    """Queue human-review discharge clearance proposals only for eligible ready_for_review barriers."""
    hospital_id = user.hospital_id
    audit_user_id = None if user.is_demo_session else user.id
    demo_meta = {"demo_mode": True} if user.is_demo_session else {}
    now = utc_now_iso()

    queued: list[DischargeQueueItemOut] = []
    skipped: list[DischargeQueueItemOut] = []
    already_queued: list[DischargeQueueItemOut] = []
    unresolved_barrier: list[DischargeQueueItemOut] = []
    ineligible: list[DischargeQueueItemOut] = []
    failed: list[DischargeQueueItemOut] = []

    conn.execute("BEGIN IMMEDIATE")
    try:
        raw = _load_raw_state(conn, hospital_id=hospital_id, synthetic_only=user.is_demo_session)
        beds_by_id = {b["id"]: b for b in raw["beds"]}
        existing_pending = conn.execute(
            """
            SELECT id, barrier_id
            FROM proposals
            WHERE status = 'pending' AND proposal_type = 'discharge_clearance' AND hospital_id = ? AND barrier_id IS NOT NULL
            """,
            (hospital_id,),
        ).fetchall()
        pending_by_barrier = {r["barrier_id"]: r["id"] for r in existing_pending}

        for barrier in raw["barriers"]:
            bid = barrier["id"]
            try:
                existing_prop_id = pending_by_barrier.get(bid)
                if existing_prop_id:
                    item = DischargeQueueItemOut(
                        barrier_id=bid,
                        bed_id=barrier["bed_id"],
                        unit_id=barrier["unit_id"],
                        patient_code=barrier["patient_code"],
                        barrier_type=barrier["barrier_type"],
                        barrier_status=barrier["status"],
                        outcome="skipped",
                        category="already_queued",
                        reason=f"Pending clearance proposal {existing_prop_id} is already queued for human review.",
                        proposal_id=existing_prop_id,
                    )
                    already_queued.append(item)
                    skipped.append(item)
                    continue

                bed = beds_by_id.get(barrier["bed_id"])
                check = validate_discharge_clearance_constraints(barrier=barrier, bed=bed)
                if not check.valid:
                    if barrier["status"] == "active":
                        cat: str = "unresolved_barrier"
                        reason_text = (
                            f"Skipped due to unresolved operational barrier ({barrier['barrier_type']}: status=active). "
                            "Resolve barrier to ready_for_review before queueing discharge clearance."
                        )
                    else:
                        cat = "ineligible"
                        reason_text = (
                            f"Already resolved and completed on {barrier['bed_id']} (no further clearance required)."
                            if barrier["status"] == "resolved"
                            else "; ".join(check.reasons)
                        )
                    item = DischargeQueueItemOut(
                        barrier_id=bid,
                        bed_id=barrier["bed_id"],
                        unit_id=barrier["unit_id"],
                        patient_code=barrier["patient_code"],
                        barrier_type=barrier["barrier_type"],
                        barrier_status=barrier["status"],
                        outcome="skipped",
                        category=cat,  # type: ignore[arg-type]
                        reason=reason_text,
                    )
                    if cat == "unresolved_barrier":
                        unresolved_barrier.append(item)
                    else:
                        ineligible.append(item)
                    skipped.append(item)
                    continue

                prop_id = f"PROP-{uuid.uuid4().hex[:8].upper()}"
                conn.execute(
                    """
                    INSERT INTO proposals (
                        id, proposal_type, status, patient_id, patient_code, bed_id,
                        doctor_id, doctor_name, nurse_id, nurse_name, barrier_id,
                        target_unit, priority_score, rationale, agent_source,
                        constraints_checked_json, created_at, hospital_id, data_source
                    )
                    VALUES (?, 'discharge_clearance', 'pending', NULL, ?, ?, NULL, NULL, NULL, NULL, ?, ?, 5500, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        prop_id,
                        barrier["patient_code"],
                        barrier["bed_id"],
                        bid,
                        barrier["unit_id"],
                        (
                            f"[Operational Discharge Review Proposal] {barrier['barrier_type']} on "
                            f"{barrier['bed_id']} ({barrier['unit_id']}) is marked ready for operator clearance."
                        ),
                        "discharge_coordinator",
                        json.dumps(check.checks_passed),
                        now,
                        hospital_id,
                        barrier.get("data_source", "SYNTHETIC_DEMO"),
                    ),
                )
                pending_by_barrier[bid] = prop_id
                queued.append(
                    DischargeQueueItemOut(
                        barrier_id=bid,
                        bed_id=barrier["bed_id"],
                        unit_id=barrier["unit_id"],
                        patient_code=barrier["patient_code"],
                        barrier_type=barrier["barrier_type"],
                        barrier_status=barrier["status"],
                        outcome="queued",
                        category="queued",
                        reason="Eligible barrier queued for human clearance approval (bed remains occupied until approved).",
                        proposal_id=prop_id,
                    )
                )
            except Exception as barrier_exc:
                err_item = DischargeQueueItemOut(
                    barrier_id=bid,
                    bed_id=barrier.get("bed_id", ""),
                    unit_id=barrier.get("unit_id", ""),
                    patient_code=barrier.get("patient_code", ""),
                    barrier_type=barrier.get("barrier_type", ""),
                    barrier_status=barrier.get("status", "unknown"),
                    outcome="skipped",
                    category="failed",
                    reason=f"Failed evaluating barrier {bid}: {barrier_exc}",
                )
                failed.append(err_item)
                skipped.append(err_item)

        append_audit_log(
            conn,
            event_type="discharges_queued",
            actor=user.display_name,
            user_id=audit_user_id,
            hospital_id=hospital_id,
            action="queue_ready_discharges",
            entity_type="discharge_barrier",
            entity_id=queued[0].barrier_id if len(queued) == 1 else hospital_id,
            outcome="SUCCESS" if not failed else "PARTIAL",
            summary=(
                f"Evaluated {len(raw['barriers'])} discharge barrier(s): queued {len(queued)}, "
                f"already_queued {len(already_queued)}, unresolved {len(unresolved_barrier)}, "
                f"ineligible {len(ineligible)}, failed {len(failed)}."
            ),
            details={
                "queued_count": len(queued),
                "already_queued_count": len(already_queued),
                "unresolved_barrier_count": len(unresolved_barrier),
                "ineligible_count": len(ineligible),
                "failed_count": len(failed),
                "queued_barriers": [item.barrier_id for item in queued],
                **demo_meta,
            },
        )
        conn.commit()
    except HTTPException:
        raise
    except Exception as exc:
        conn.rollback()
        raise HTTPException(status_code=500, detail=f"Failed to queue ready discharges: {exc}") from exc

    dashboard = build_dashboard(
        conn,
        hospital_id=hospital_id,
        synthetic_only=user.is_demo_session,
        demo_mode=user.is_demo_session,
        include_audit_logs=can_view_audit_logs(user),
        demo_login_enabled=demo_login_enabled,
    )
    return QueueReadyDischargesOut(
        dashboard=dashboard,
        queued=queued,
        skipped=skipped,
        already_queued=already_queued,
        unresolved_barrier=unresolved_barrier,
        ineligible=ineligible,
        failed=failed,
    )


def approve_proposal(
    conn: sqlite3.Connection,
    *,
    proposal_id: str,
    user: AuthenticatedUser,
    note: str | None = None,
    demo_login_enabled: bool | None = None,
) -> DashboardOut:
    ensure_seeded_if_needed = True
    has_units = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='units'"
    ).fetchone()
    if has_units and conn.execute("SELECT COUNT(*) FROM units").fetchone()[0] > 0:
        ensure_seeded_if_needed = False
    if ensure_seeded_if_needed:
        ensure_seeded(conn)
    audit_user_id = None if user.is_demo_session else user.id
    demo_meta = {"demo_mode": True} if user.is_demo_session else {}
    now = utc_now_iso()
    conn.execute("BEGIN IMMEDIATE")
    try:
        prop_row = conn.execute("SELECT * FROM proposals WHERE id = ?", (proposal_id,)).fetchone()
        if prop_row is None:
            conn.rollback()
            raise HTTPException(status_code=404, detail=f"Proposal {proposal_id} not found.")
        prop = dict(prop_row)

        if user.is_demo_session and prop.get("data_source", "SYNTHETIC_DEMO") != "SYNTHETIC_DEMO":
            conn.rollback()
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="DEMO_MODE permits synthetic records only.",
            )

        if prop.get("hospital_id", DEFAULT_DEMO_HOSPITAL_ID) != user.hospital_id:
            append_audit_log(
                conn,
                event_type="cross_hospital_denied",
                actor=user.display_name,
                user_id=audit_user_id,
                hospital_id=user.hospital_id,
                action="approve_proposal",
                entity_type="proposal",
                entity_id=proposal_id,
                outcome="DENIED",
                summary=f"Blocked cross-hospital approval attempt on {proposal_id} from hospital {user.hospital_id}.",
                details={"target_hospital_id": prop.get("hospital_id"), "user_hospital_id": user.hospital_id, **demo_meta},
            )
            conn.commit()
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cross-hospital access denied.",
            )

        if prop["status"] != "pending":
            conn.rollback()
            raise HTTPException(
                status_code=409,
                detail=f"Proposal {proposal_id} cannot be approved (current status={prop['status']}).",
            )

        if prop["proposal_type"] == "placement":
            patient = conn.execute(
                "SELECT * FROM patients WHERE id = ? AND hospital_id = ?",
                (prop["patient_id"], user.hospital_id),
            ).fetchone()
            bed = conn.execute(
                "SELECT * FROM beds WHERE id = ? AND hospital_id = ?",
                (prop["bed_id"], user.hospital_id),
            ).fetchone()
            unit = (
                conn.execute(
                    "SELECT * FROM units WHERE id = ? AND hospital_id = ?",
                    (bed["unit_id"], user.hospital_id),
                ).fetchone()
                if bed is not None
                else None
            )
            doctor = conn.execute(
                "SELECT * FROM staff WHERE id = ? AND hospital_id = ?",
                (prop["doctor_id"], user.hospital_id),
            ).fetchone()
            nurse = conn.execute(
                "SELECT * FROM staff WHERE id = ? AND hospital_id = ?",
                (prop["nurse_id"], user.hospital_id),
            ).fetchone()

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
                    WHERE id = ? AND hospital_id = ?
                    """,
                    (now, user.display_name, f"Constraint recheck failed: {reason_text}", proposal_id, user.hospital_id),
                )
                append_audit_log(
                    conn,
                    event_type="constraint_recheck_failed",
                    actor=user.display_name,
                    user_id=audit_user_id,
                    hospital_id=user.hospital_id,
                    action="approve_proposal",
                    entity_type="proposal",
                    entity_id=proposal_id,
                    outcome="FAILURE",
                    summary=f"Blocked approval of {proposal_id} on pre-apply constraint recheck: {reason_text}",
                    details={"proposal_id": proposal_id, "reasons": check.reasons, "reviewer_role": user.role, **demo_meta},
                )
                conn.commit()
                raise HTTPException(status_code=409, detail=f"Constraint recheck failed: {reason_text}")

            conn.execute(
                """
                UPDATE beds
                SET status = 'occupied', patient_code = ?, notes = 'Occupied via human-approved coordination'
                WHERE id = ? AND hospital_id = ?
                """,
                (prop["patient_code"], prop["bed_id"], user.hospital_id),
            )
            conn.execute(
                """
                UPDATE patients
                SET status = 'admitted', assigned_bed_id = ?, assigned_doctor_id = ?, assigned_nurse_id = ?
                WHERE id = ? AND hospital_id = ?
                """,
                (prop["bed_id"], prop["doctor_id"], prop["nurse_id"], prop["patient_id"], user.hospital_id),
            )
            conn.execute(
                "UPDATE staff SET current_load = current_load + 1 WHERE id IN (?, ?) AND hospital_id = ?",
                (prop["doctor_id"], prop["nurse_id"], user.hospital_id),
            )
            conn.execute(
                """
                UPDATE proposals
                SET status = 'approved', decided_at = ?, decided_by = ?, decision_note = ?
                WHERE id = ? AND hospital_id = ?
                """,
                (now, user.display_name, note or "Approved after pre-apply constraint recheck.", proposal_id, user.hospital_id),
            )
            append_audit_log(
                conn,
                event_type="proposal_approved",
                actor=user.display_name,
                user_id=audit_user_id,
                hospital_id=user.hospital_id,
                action="approve_placement",
                entity_type="proposal",
                entity_id=proposal_id,
                outcome="SUCCESS",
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
                    "reviewer_role": user.role,
                    **demo_meta,
                },
            )

        elif prop["proposal_type"] == "discharge_clearance":
            barrier = conn.execute(
                "SELECT * FROM discharge_barriers WHERE id = ? AND hospital_id = ?",
                (prop["barrier_id"], user.hospital_id),
            ).fetchone()
            bed = conn.execute(
                "SELECT * FROM beds WHERE id = ? AND hospital_id = ?",
                (prop["bed_id"], user.hospital_id),
            ).fetchone()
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
                    WHERE id = ? AND hospital_id = ?
                    """,
                    (now, user.display_name, f"Constraint recheck failed: {reason_text}", proposal_id, user.hospital_id),
                )
                append_audit_log(
                    conn,
                    event_type="constraint_recheck_failed",
                    actor=user.display_name,
                    user_id=audit_user_id,
                    hospital_id=user.hospital_id,
                    action="approve_discharge",
                    entity_type="proposal",
                    entity_id=proposal_id,
                    outcome="FAILURE",
                    summary=f"Blocked discharge approval of {proposal_id}: {reason_text}",
                    details={"proposal_id": proposal_id, "reasons": check.reasons, "reviewer_role": user.role, **demo_meta},
                )
                conn.commit()
                raise HTTPException(status_code=409, detail=f"Constraint recheck failed: {reason_text}")

            conn.execute(
                """
                UPDATE discharge_barriers
                SET status = 'resolved', ready_to_clear = 0, updated_at = ?
                WHERE id = ? AND hospital_id = ?
                """,
                (now, prop["barrier_id"], user.hospital_id),
            )
            conn.execute(
                """
                UPDATE beds
                SET status = 'available', patient_code = NULL, notes = 'Cleared via approved discharge coordination'
                WHERE id = ? AND hospital_id = ?
                """,
                (prop["bed_id"], user.hospital_id),
            )
            conn.execute(
                """
                UPDATE proposals
                SET status = 'approved', decided_at = ?, decided_by = ?, decision_note = ?
                WHERE id = ? AND hospital_id = ?
                """,
                (now, user.display_name, note or "Discharge clearance approved; bed returned to available pool.", proposal_id, user.hospital_id),
            )
            append_audit_log(
                conn,
                event_type="discharge_approved",
                actor=user.display_name,
                user_id=audit_user_id,
                hospital_id=user.hospital_id,
                action="approve_discharge",
                entity_type="proposal",
                entity_id=proposal_id,
                outcome="SUCCESS",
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
                    "reviewer_role": user.role,
                    **demo_meta,
                },
            )
        conn.commit()
    except HTTPException:
        raise
    except Exception as exc:
        conn.rollback()
        raise HTTPException(status_code=500, detail=f"Failed to approve proposal: {exc}") from exc

    return build_dashboard(
        conn,
        hospital_id=user.hospital_id,
        synthetic_only=user.is_demo_session,
        demo_mode=user.is_demo_session,
        include_audit_logs=can_view_audit_logs(user),
        demo_login_enabled=demo_login_enabled,
    )


def reject_proposal(
    conn: sqlite3.Connection,
    *,
    proposal_id: str,
    user: AuthenticatedUser,
    note: str | None = None,
    demo_login_enabled: bool | None = None,
) -> DashboardOut:
    ensure_seeded_if_needed = True
    has_units = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='units'"
    ).fetchone()
    if has_units and conn.execute("SELECT COUNT(*) FROM units").fetchone()[0] > 0:
        ensure_seeded_if_needed = False
    if ensure_seeded_if_needed:
        ensure_seeded(conn)
    audit_user_id = None if user.is_demo_session else user.id
    demo_meta = {"demo_mode": True} if user.is_demo_session else {}
    now = utc_now_iso()
    with conn:
        prop_row = conn.execute("SELECT * FROM proposals WHERE id = ?", (proposal_id,)).fetchone()
        if prop_row is None:
            raise HTTPException(status_code=404, detail=f"Proposal {proposal_id} not found.")
        prop = dict(prop_row)

        if user.is_demo_session and prop.get("data_source", "SYNTHETIC_DEMO") != "SYNTHETIC_DEMO":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="DEMO_MODE permits synthetic records only.",
            )

        if prop.get("hospital_id", DEFAULT_DEMO_HOSPITAL_ID) != user.hospital_id:
            append_audit_log(
                conn,
                event_type="cross_hospital_denied",
                actor=user.display_name,
                user_id=audit_user_id,
                hospital_id=user.hospital_id,
                action="reject_proposal",
                entity_type="proposal",
                entity_id=proposal_id,
                outcome="DENIED",
                summary=f"Blocked cross-hospital rejection attempt on {proposal_id} from hospital {user.hospital_id}.",
                details={"target_hospital_id": prop.get("hospital_id"), "user_hospital_id": user.hospital_id, **demo_meta},
                commit=True,
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cross-hospital access denied.",
            )

        if prop["status"] != "pending":
            raise HTTPException(
                status_code=409,
                detail=f"Proposal {proposal_id} cannot be rejected (current status={prop['status']}).",
            )
        conn.execute(
            """
            UPDATE proposals
            SET status = 'rejected', decided_at = ?, decided_by = ?, decision_note = ?
            WHERE id = ? AND hospital_id = ?
            """,
            (now, user.display_name, note or "Rejected by human operator; operational state unchanged.", proposal_id, user.hospital_id),
        )
        append_audit_log(
            conn,
            event_type="proposal_rejected",
            actor=user.display_name,
            user_id=audit_user_id,
            hospital_id=user.hospital_id,
            action="reject_proposal",
            entity_type="proposal",
            entity_id=proposal_id,
            outcome="SUCCESS",
            summary=(
                f"Rejected {prop['proposal_type']} proposal {proposal_id} "
                f"({prop['patient_code'] or prop['barrier_id']}); live operational state unchanged."
            ),
            details={
                "proposal_id": proposal_id,
                "proposal_type": prop["proposal_type"],
                "bed_id": prop["bed_id"],
                "note": note,
                "reviewer_role": user.role,
                **demo_meta,
            },
        )
    return build_dashboard(
        conn,
        hospital_id=user.hospital_id,
        synthetic_only=user.is_demo_session,
        demo_mode=user.is_demo_session,
        include_audit_logs=can_view_audit_logs(user),
        demo_login_enabled=demo_login_enabled,
    )


def run_surge_simulation(
    conn: sqlite3.Connection,
    req: SurgeSimulationRequest,
    *,
    user: AuthenticatedUser,
) -> SurgeSimulationOut:
    if user.is_demo_session and req.additional_patients > 20:
        raise HTTPException(
            status_code=422,
            detail="Public demo simulation is limited to 1-20 additional patients.",
        )

    raw = _load_raw_state(conn, hospital_id=user.hospital_id, synthetic_only=user.is_demo_session)
    allowed_targets = {"MIXED", *{u["id"] for u in raw["units"]}}
    if req.target_unit not in allowed_targets:
        raise HTTPException(
            status_code=422,
            detail=f"Invalid target_unit '{req.target_unit}'. Choose MIXED or a valid hospital unit.",
        )

    outcome = run_surge_simulation_dry_run(
        req=req,
        units=raw["units"],
        beds=raw["beds"],
        patients=raw["patients"],
        staff=raw["staff"],
        barriers=raw["barriers"],
    )

    if user.is_demo_session:
        # Option 2: strictly stateless read-only preview for public visitors (zero SQLite writes)
        outcome.stateless_public_preview = True
        outcome.summary_text = (
            f"{outcome.summary_text} [Stateless public preview — no database or audit records modified.]"
        )
        return outcome

    append_audit_log(
        conn,
        event_type="simulation_run",
        actor=user.display_name,
        user_id=user.id,
        hospital_id=user.hospital_id,
        action="simulation_run",
        entity_type="hospital",
        entity_id=user.hospital_id,
        outcome="SUCCESS",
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


def reset_demo(
    conn: sqlite3.Connection,
    *,
    user: AuthenticatedUser,
    demo_login_enabled: bool | None = None,
) -> DashboardOut:
    reset_demo_data(
        conn,
        actor=user.display_name,
        user_id=None if user.is_demo_session else user.id,
        hospital_id=user.hospital_id,
        log_event=True,
        event_type="demo_reset",
        demo_mode=user.is_demo_session,
    )
    return build_dashboard(
        conn,
        hospital_id=user.hospital_id,
        synthetic_only=user.is_demo_session,
        demo_mode=user.is_demo_session,
        include_audit_logs=can_view_audit_logs(user),
        demo_login_enabled=demo_login_enabled,
    )
