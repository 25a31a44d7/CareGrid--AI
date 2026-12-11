"""Constrained placement optimizer using OR-Tools CP-SAT with deterministic fallback."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from backend.config import is_fallback_forced

try:
    from ortools.sat.python import cp_model  # type: ignore

    HAS_ORTOOLS = True
except Exception:  # pragma: no cover - exercised when ortools unavailable
    cp_model = None
    HAS_ORTOOLS = False


@dataclass(frozen=True)
class PlannedPlacement:
    patient_id: str
    patient_code: str
    acuity_level: int
    wait_minutes: int
    target_unit: str
    bed_id: str
    doctor_id: str
    doctor_name: str
    nurse_id: str
    nurse_name: str
    priority_score: float
    rationale: str


@dataclass(frozen=True)
class UnmetPatient:
    patient_id: str
    patient_code: str
    acuity_level: int
    wait_minutes: int
    target_unit: str
    reason: str


@dataclass(frozen=True)
class OptimizationResult:
    mode: str  # "ortools" | "deterministic_fallback"
    placements: list[PlannedPlacement]
    unmet: list[UnmetPatient]


def compute_priority_score(acuity_level: int, wait_minutes: int) -> int:
    """Synthetic priority score: Tier 1 (Critical) highest, scaled with wait time."""
    acuity_weight = (6 - int(acuity_level)) * 1000
    wait_weight = min(int(wait_minutes), 600) * 3
    return acuity_weight + wait_weight


def _is_unit_compatible(patient: dict[str, Any], bed: dict[str, Any], unit: dict[str, Any]) -> bool:
    if bed["status"] != "available":
        return False
    if bed["unit_id"] != patient["target_unit"]:
        return False
    acuity = int(patient["acuity_level"])
    return int(unit["compatible_acuity_min"]) <= acuity <= int(unit["compatible_acuity_max"])


def _explain_unmet(
    patient: dict[str, Any],
    beds: list[dict[str, Any]],
    staff: list[dict[str, Any]],
    units_by_id: dict[str, dict[str, Any]],
) -> str:
    target = patient["target_unit"]
    unit = units_by_id.get(target)
    if not unit:
        return f"Target unit {target} not recognized."
    acuity = int(patient["acuity_level"])
    if not (int(unit["compatible_acuity_min"]) <= acuity <= int(unit["compatible_acuity_max"])):
        return f"Acuity tier {acuity} incompatible with {target}."
    avail_beds = [b for b in beds if b["unit_id"] == target and b["status"] == "available"]
    if not avail_beds:
        return f"No available beds in {target}."
    avail_docs = [
        s for s in staff
        if s["role"] == "doctor" and s["unit_id"] == target and bool(s["active"]) and int(s["current_load"]) < int(s["max_load"])
    ]
    if not avail_docs:
        return f"No active {target} doctor with available workload capacity."
    avail_nurses = [
        s for s in staff
        if s["role"] == "nurse" and s["unit_id"] == target and bool(s["active"]) and int(s["current_load"]) < int(s["max_load"])
    ]
    if not avail_nurses:
        return f"No active {target} nurse with available workload capacity."
    return f"Higher-priority {target} demand exhausted available unit capacity."


def solve_placements(
    *,
    patients: list[dict[str, Any]],
    beds: list[dict[str, Any]],
    staff: list[dict[str, Any]],
    units: list[dict[str, Any]],
    force_fallback: bool | None = None,
) -> OptimizationResult:
    """Solve bed + doctor + nurse assignment subject to hard operational constraints."""
    use_fallback = is_fallback_forced() if force_fallback is None else force_fallback
    waiting_patients = [p for p in patients if p["status"] == "waiting"]
    waiting_patients.sort(
        key=lambda p: (-compute_priority_score(p["acuity_level"], p["wait_minutes"]), p["synthetic_code"])
    )

    if not use_fallback and HAS_ORTOOLS and cp_model is not None:
        return _solve_with_ortools(waiting_patients, beds, staff, units)
    return _solve_deterministic(waiting_patients, beds, staff, units)


def _solve_with_ortools(
    waiting_patients: list[dict[str, Any]],
    beds: list[dict[str, Any]],
    staff: list[dict[str, Any]],
    units: list[dict[str, Any]],
) -> OptimizationResult:
    units_by_id = {u["id"]: u for u in units}
    available_beds = [b for b in beds if b["status"] == "available"]
    active_doctors = [
        s for s in staff
        if s["role"] == "doctor" and bool(s["active"]) and int(s["current_load"]) < int(s["max_load"])
    ]
    active_nurses = [
        s for s in staff
        if s["role"] == "nurse" and bool(s["active"]) and int(s["current_load"]) < int(s["max_load"])
    ]

    model = cp_model.CpModel()

    # Decision variables
    x: dict[tuple[int, int], Any] = {}
    d_var: dict[tuple[int, int], Any] = {}
    n_var: dict[tuple[int, int], Any] = {}

    for pi, p in enumerate(waiting_patients):
        unit = units_by_id.get(p["target_unit"])
        if not unit:
            continue
        for bi, b in enumerate(available_beds):
            if _is_unit_compatible(p, b, unit):
                x[(pi, bi)] = model.NewBoolVar(f"x_{pi}_{bi}")
        for di, doc in enumerate(active_doctors):
            if doc["unit_id"] == p["target_unit"]:
                d_var[(pi, di)] = model.NewBoolVar(f"d_{pi}_{di}")
        for ni, nurse in enumerate(active_nurses):
            if nurse["unit_id"] == p["target_unit"]:
                n_var[(pi, ni)] = model.NewBoolVar(f"n_{pi}_{ni}")

    # Each patient gets at most 1 bed; if placed, gets exactly 1 same-unit doctor and 1 same-unit nurse
    for pi, _p in enumerate(waiting_patients):
        p_beds = [x[(pi, bi)] for bi in range(len(available_beds)) if (pi, bi) in x]
        p_docs = [d_var[(pi, di)] for di in range(len(active_doctors)) if (pi, di) in d_var]
        p_nurses = [n_var[(pi, ni)] for ni in range(len(active_nurses)) if (pi, ni) in n_var]

        if not p_beds or not p_docs or not p_nurses:
            for var in p_beds + p_docs + p_nurses:
                model.Add(var == 0)
            continue

        placed = sum(p_beds)
        model.Add(placed <= 1)
        model.Add(sum(p_docs) == placed)
        model.Add(sum(p_nurses) == placed)

    # Each available bed gets at most 1 patient
    for bi in range(len(available_beds)):
        b_vars = [x[(pi, bi)] for pi in range(len(waiting_patients)) if (pi, bi) in x]
        if b_vars:
            model.Add(sum(b_vars) <= 1)

    # Staff workload capacities
    for di, doc in enumerate(active_doctors):
        rem = int(doc["max_load"]) - int(doc["current_load"])
        d_vars = [d_var[(pi, di)] for pi in range(len(waiting_patients)) if (pi, di) in d_var]
        if d_vars:
            model.Add(sum(d_vars) <= rem)

    for ni, nurse in enumerate(active_nurses):
        rem = int(nurse["max_load"]) - int(nurse["current_load"])
        n_vars = [n_var[(pi, ni)] for pi in range(len(waiting_patients)) if (pi, ni) in n_var]
        if n_vars:
            model.Add(sum(n_vars) <= rem)

    # Objective: maximize patient priority score, gently preferring lower-load staff for balance
    objective_terms = []
    for (pi, bi), var in x.items():
        p = waiting_patients[pi]
        score = compute_priority_score(p["acuity_level"], p["wait_minutes"])
        objective_terms.append(score * var)
    for (pi, di), var in d_var.items():
        load_penalty = int(active_doctors[di]["current_load"]) * 10
        objective_terms.append(-load_penalty * var)
    for (pi, ni), var in n_var.items():
        load_penalty = int(active_nurses[ni]["current_load"]) * 10
        objective_terms.append(-load_penalty * var)

    model.Maximize(sum(objective_terms))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = 3.0
    status = solver.Solve(model)

    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return _solve_deterministic(waiting_patients, beds, staff, units)

    placements: list[PlannedPlacement] = []
    placed_patient_ids: set[str] = set()

    for pi, p in enumerate(waiting_patients):
        chosen_bed = None
        for bi, b in enumerate(available_beds):
            if (pi, bi) in x and solver.Value(x[(pi, bi)]) == 1:
                chosen_bed = b
                break
        if chosen_bed is None:
            continue

        chosen_doc = next(
            doc for di, doc in enumerate(active_doctors)
            if (pi, di) in d_var and solver.Value(d_var[(pi, di)]) == 1
        )
        chosen_nurse = next(
            nurse for ni, nurse in enumerate(active_nurses)
            if (pi, ni) in n_var and solver.Value(n_var[(pi, ni)]) == 1
        )
        score = float(compute_priority_score(p["acuity_level"], p["wait_minutes"]))
        placed_patient_ids.add(p["id"])
        placements.append(
            PlannedPlacement(
                patient_id=p["id"],
                patient_code=p["synthetic_code"],
                acuity_level=int(p["acuity_level"]),
                wait_minutes=int(p["wait_minutes"]),
                target_unit=p["target_unit"],
                bed_id=chosen_bed["id"],
                doctor_id=chosen_doc["id"],
                doctor_name=chosen_doc["synthetic_name"],
                nurse_id=chosen_nurse["id"],
                nurse_name=chosen_nurse["synthetic_name"],
                priority_score=score,
                rationale=(
                    f"OR-Tools CP-SAT matched {p['synthetic_code']} (Acuity Tier {p['acuity_level']}, "
                    f"{p['wait_minutes']}m wait) to {chosen_bed['id']} with same-unit active staff "
                    f"{chosen_doc['synthetic_name']} & {chosen_nurse['synthetic_name']}."
                ),
            )
        )

    unmet = [
        UnmetPatient(
            patient_id=p["id"],
            patient_code=p["synthetic_code"],
            acuity_level=int(p["acuity_level"]),
            wait_minutes=int(p["wait_minutes"]),
            target_unit=p["target_unit"],
            reason=_explain_unmet(p, beds, staff, units_by_id),
        )
        for p in waiting_patients
        if p["id"] not in placed_patient_ids
    ]

    placements.sort(key=lambda item: (-item.priority_score, item.patient_code))
    return OptimizationResult(mode="ortools", placements=placements, unmet=unmet)


def _solve_deterministic(
    waiting_patients: list[dict[str, Any]],
    beds: list[dict[str, Any]],
    staff: list[dict[str, Any]],
    units: list[dict[str, Any]],
) -> OptimizationResult:
    units_by_id = {u["id"]: u for u in units}
    remaining_beds = [dict(b) for b in beds if b["status"] == "available"]
    staff_state = [dict(s) for s in staff]

    placements: list[PlannedPlacement] = []
    unmet: list[UnmetPatient] = []

    for p in waiting_patients:
        unit = units_by_id.get(p["target_unit"])
        if not unit:
            unmet.append(
                UnmetPatient(
                    patient_id=p["id"],
                    patient_code=p["synthetic_code"],
                    acuity_level=int(p["acuity_level"]),
                    wait_minutes=int(p["wait_minutes"]),
                    target_unit=p["target_unit"],
                    reason=f"Unknown target unit {p['target_unit']}.",
                )
            )
            continue

        bed_idx = next(
            (idx for idx, b in enumerate(remaining_beds) if _is_unit_compatible(p, b, unit)),
            None,
        )
        docs = [
            s for s in staff_state
            if s["role"] == "doctor" and s["unit_id"] == p["target_unit"]
            and bool(s["active"]) and int(s["current_load"]) < int(s["max_load"])
        ]
        docs.sort(key=lambda s: (int(s["current_load"]) / max(1, int(s["max_load"])), s["id"]))

        nurses = [
            s for s in staff_state
            if s["role"] == "nurse" and s["unit_id"] == p["target_unit"]
            and bool(s["active"]) and int(s["current_load"]) < int(s["max_load"])
        ]
        nurses.sort(key=lambda s: (int(s["current_load"]) / max(1, int(s["max_load"])), s["id"]))

        if bed_idx is None or not docs or not nurses:
            unmet.append(
                UnmetPatient(
                    patient_id=p["id"],
                    patient_code=p["synthetic_code"],
                    acuity_level=int(p["acuity_level"]),
                    wait_minutes=int(p["wait_minutes"]),
                    target_unit=p["target_unit"],
                    reason=_explain_unmet(p, remaining_beds, staff_state, units_by_id),
                )
            )
            continue

        chosen_bed = remaining_beds.pop(bed_idx)
        chosen_doc = docs[0]
        chosen_nurse = nurses[0]
        chosen_doc["current_load"] = int(chosen_doc["current_load"]) + 1
        chosen_nurse["current_load"] = int(chosen_nurse["current_load"]) + 1

        score = float(compute_priority_score(p["acuity_level"], p["wait_minutes"]))
        placements.append(
            PlannedPlacement(
                patient_id=p["id"],
                patient_code=p["synthetic_code"],
                acuity_level=int(p["acuity_level"]),
                wait_minutes=int(p["wait_minutes"]),
                target_unit=p["target_unit"],
                bed_id=chosen_bed["id"],
                doctor_id=chosen_doc["id"],
                doctor_name=chosen_doc["synthetic_name"],
                nurse_id=chosen_nurse["id"],
                nurse_name=chosen_nurse["synthetic_name"],
                priority_score=score,
                rationale=(
                    f"Deterministic heuristic matched {p['synthetic_code']} (Acuity Tier {p['acuity_level']}, "
                    f"{p['wait_minutes']}m wait) to {chosen_bed['id']} with balanced active staff "
                    f"{chosen_doc['synthetic_name']} & {chosen_nurse['synthetic_name']}."
                ),
            )
        )

    return OptimizationResult(mode="deterministic_fallback", placements=placements, unmet=unmet)
