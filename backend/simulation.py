"""Dry-run emergency surge simulation for CareGrid (never mutates live operational records)."""

from __future__ import annotations

from typing import Any

from backend.config import DISCLAIMER_TEXT
from backend.optimizer import solve_placements
from backend.schemas import (
    AlertOut,
    ProjectedPlacementOut,
    ProjectedUnitOutcomeOut,
    SurgeSimulationOut,
    SurgeSimulationRequest,
)


def run_surge_simulation_dry_run(
    *,
    req: SurgeSimulationRequest,
    units: list[dict[str, Any]],
    beds: list[dict[str, Any]],
    patients: list[dict[str, Any]],
    staff: list[dict[str, Any]],
    barriers: list[dict[str, Any]],
) -> SurgeSimulationOut:
    """Simulate additional emergency surge arrivals using deep-copied in-memory state only."""
    sim_units = [dict(u) for u in units]
    sim_beds = [dict(b) for b in beds]
    sim_staff = [dict(s) for s in staff]
    sim_patients = [dict(p) for p in patients if p["status"] == "waiting"]

    units_by_id = {u["id"]: u for u in sim_units}

    # Optionally model freeing occupied beds whose discharge barriers are ready_for_review
    if req.include_ready_discharges:
        ready_bed_ids = {
            b["bed_id"]
            for b in barriers
            if b["status"] == "ready_for_review" and bool(b["ready_to_clear"])
        }
        for bed in sim_beds:
            if bed["id"] in ready_bed_ids and bed["status"] == "occupied":
                bed["status"] = "available"
                bed["patient_code"] = None

    # Build synthetic surge arrivals
    mixed_units = ["ED", "ICU", "STEP_DOWN", "TELEMETRY", "MED_SURG"]
    unit_default_acuity = {
        "ED": 2,
        "ICU": 1,
        "STEP_DOWN": 2,
        "TELEMETRY": 3,
        "MED_SURG": 4,
    }

    surge_patient_ids: set[str] = set()
    for idx in range(1, req.additional_patients + 1):
        unit_id = (
            mixed_units[(idx - 1) % len(mixed_units)]
            if req.target_unit == "MIXED" or req.target_unit not in units_by_id
            else req.target_unit
        )
        unit = units_by_id[unit_id]
        if req.acuity_tier == "MIXED":
            acuity = unit_default_acuity.get(unit_id, int(unit["compatible_acuity_min"]))
        else:
            acuity = max(
                int(unit["compatible_acuity_min"]),
                min(int(unit["compatible_acuity_max"]), int(req.acuity_tier)),
            )

        pid = f"SIM-PT-{idx:03d}"
        surge_patient_ids.add(pid)
        sim_patients.append(
            {
                "id": pid,
                "synthetic_code": pid,
                "acuity_level": acuity,
                "wait_minutes": 10 + idx * 4,
                "target_unit": unit_id,
                "arrival_type": "Simulated Emergency Surge",
                "status": "waiting",
                "assigned_bed_id": None,
                "assigned_doctor_id": None,
                "assigned_nurse_id": None,
                "operational_note": "Dry-run surge simulation entry",
            }
        )

    opt = solve_placements(
        patients=sim_patients,
        beds=sim_beds,
        staff=sim_staff,
        units=sim_units,
    )

    placements_out: list[ProjectedPlacementOut] = []
    placed_by_unit: dict[str, int] = {}
    unmet_by_unit: dict[str, int] = {}

    for p in opt.placements:
        placed_by_unit[p.target_unit] = placed_by_unit.get(p.target_unit, 0) + 1
        placements_out.append(
            ProjectedPlacementOut(
                patient_code=p.patient_code,
                is_surge_synthetic=p.patient_id in surge_patient_ids,
                acuity_level=p.acuity_level,
                target_unit=p.target_unit,
                projected_bed_id=p.bed_id,
                projected_doctor=p.doctor_name,
                projected_nurse=p.nurse_name,
                status="projected_placed",
                reason="Dry-run constraint-compliant placement",
            )
        )

    for u_item in opt.unmet:
        unmet_by_unit[u_item.target_unit] = unmet_by_unit.get(u_item.target_unit, 0) + 1
        placements_out.append(
            ProjectedPlacementOut(
                patient_code=u_item.patient_code,
                is_surge_synthetic=u_item.patient_id in surge_patient_ids,
                acuity_level=u_item.acuity_level,
                target_unit=u_item.target_unit,
                projected_bed_id=None,
                projected_doctor=None,
                projected_nurse=None,
                status="unmet_demand",
                reason=u_item.reason,
            )
        )

    unit_outcomes: list[ProjectedUnitOutcomeOut] = []
    alerts: list[AlertOut] = []
    total_beds = len(beds)
    total_cur_occ = sum(1 for b in beds if b["status"] == "occupied")
    total_proj_occ = sum(1 for b in sim_beds if b["status"] == "occupied") + len(opt.placements)

    for u in sim_units:
        uid = u["id"]
        cur_u_beds = [b for b in beds if b["unit_id"] == uid]
        sim_u_beds = [b for b in sim_beds if b["unit_id"] == uid]
        u_total = len(cur_u_beds)
        cur_occ = sum(1 for b in cur_u_beds if b["status"] == "occupied")
        cur_avail = sum(1 for b in cur_u_beds if b["status"] == "available")

        new_places = placed_by_unit.get(uid, 0)
        base_sim_occ = sum(1 for b in sim_u_beds if b["status"] == "occupied")
        base_sim_avail = sum(1 for b in sim_u_beds if b["status"] == "available")
        proj_occ = base_sim_occ + new_places
        proj_avail = max(0, base_sim_avail - new_places)
        proj_unmet = unmet_by_unit.get(uid, 0)

        cur_pct = round((cur_occ / u_total) * 100, 1) if u_total else 0.0
        proj_pct = round((proj_occ / u_total) * 100, 1) if u_total else 0.0

        unit_outcomes.append(
            ProjectedUnitOutcomeOut(
                unit_id=uid,
                unit_name=u["name"],
                total_beds=u_total,
                current_occupied=cur_occ,
                current_available=cur_avail,
                projected_new_placements=new_places,
                projected_occupied=proj_occ,
                projected_available=proj_avail,
                projected_unmet=proj_unmet,
                current_occupancy_pct=cur_pct,
                projected_occupancy_pct=proj_pct,
            )
        )

        if proj_unmet > 0 or proj_avail == 0:
            alerts.append(
                AlertOut(
                    severity="critical" if proj_unmet > 0 else "warning",
                    unit_id=uid,
                    title=f"Projected {u['name']} Saturation",
                    message=(
                        f"Projected {proj_pct}% occupancy with {proj_avail} remaining bed(s) "
                        f"and {proj_unmet} unmet arrival(s)."
                    ),
                )
            )

    cur_overall_pct = round((total_cur_occ / total_beds) * 100, 1) if total_beds else 0.0
    proj_overall_pct = round((total_proj_occ / total_beds) * 100, 1) if total_beds else 0.0

    summary_text = (
        f"DRY-RUN SURGE PROJECTION: Adding {req.additional_patients} synthetic surge arrival(s) "
        f"(total queue evaluated: {len(sim_patients)}) results in {len(opt.placements)} projected placement(s) "
        f"and {len(opt.unmet)} unmet demand item(s). Overall occupancy moves from {cur_overall_pct}% to "
        f"{proj_overall_pct}%. Live hospital records remain unchanged."
    )

    return SurgeSimulationOut(
        dry_run=True,
        disclaimer=DISCLAIMER_TEXT,
        optimizer_mode=opt.mode,  # type: ignore[arg-type]
        additional_patients_requested=req.additional_patients,
        total_waiting_considered=len(sim_patients),
        projected_placements_count=len(opt.placements),
        unmet_demand_count=len(opt.unmet),
        overall_current_occupancy_pct=cur_overall_pct,
        overall_projected_occupancy_pct=proj_overall_pct,
        unit_outcomes=unit_outcomes,
        placements=placements_out,
        alerts=alerts,
        summary_text=summary_text,
    )
