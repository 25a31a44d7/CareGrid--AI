"""Hard operational constraint validation for CareGrid."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class ConstraintResult:
    valid: bool
    reasons: list[str]
    checks_passed: list[str]


def validate_placement_constraints(
    *,
    patient: dict[str, Any] | None,
    bed: dict[str, Any] | None,
    unit: dict[str, Any] | None,
    doctor: dict[str, Any] | None,
    nurse: dict[str, Any] | None,
) -> ConstraintResult:
    """Validate all hard constraints for bed + staff placement."""
    reasons: list[str] = []
    checks: list[str] = []

    if patient is None:
        reasons.append("Incoming patient record does not exist.")
        return ConstraintResult(valid=False, reasons=reasons, checks_passed=checks)
    if patient["status"] != "waiting":
        reasons.append(f"Patient {patient['synthetic_code']} is no longer waiting (status={patient['status']}).")
    else:
        checks.append("patient_waiting")

    if bed is None:
        reasons.append("Target bed record does not exist.")
        return ConstraintResult(valid=False, reasons=reasons, checks_passed=checks)
    if bed["status"] != "available":
        reasons.append(f"Bed {bed['id']} is not available (status={bed['status']}).")
    else:
        checks.append("bed_available")

    if unit is None:
        reasons.append(f"Unit {bed['unit_id']} does not exist.")
        return ConstraintResult(valid=False, reasons=reasons, checks_passed=checks)

    if bed["unit_id"] != patient["target_unit"]:
        reasons.append(
            f"Incompatible unit: bed {bed['id']} is in {bed['unit_id']}, "
            f"but patient {patient['synthetic_code']} requires {patient['target_unit']}."
        )
    else:
        checks.append("unit_match")

    acuity = int(patient["acuity_level"])
    if not (int(unit["compatible_acuity_min"]) <= acuity <= int(unit["compatible_acuity_max"])):
        reasons.append(
            f"Acuity tier {acuity} is outside unit {unit['id']} compatibility "
            f"({unit['compatible_acuity_min']}..{unit['compatible_acuity_max']})."
        )
    else:
        checks.append("acuity_compatible")

    for role_label, member in (("doctor", doctor), ("nurse", nurse)):
        if member is None:
            reasons.append(f"Assigned {role_label} record is missing.")
            continue
        if member["role"] != role_label:
            reasons.append(f"Staff {member['id']} has role {member['role']}, expected {role_label}.")
            continue
        if not bool(member["active"]):
            reasons.append(f"Staff {member['synthetic_name']} ({member['id']}) is inactive / off-shift.")
            continue
        if member["unit_id"] != bed["unit_id"]:
            reasons.append(
                f"Wrong-unit staff: {member['synthetic_name']} belongs to {member['unit_id']}, "
                f"cannot be assigned to {bed['unit_id']}."
            )
            continue
        if int(member["current_load"]) >= int(member["max_load"]):
            reasons.append(
                f"Staff capacity exceeded: {member['synthetic_name']} is at "
                f"{member['current_load']}/{member['max_load']}."
            )
            continue
        checks.append(f"{role_label}_active_unit_capacity")

    return ConstraintResult(valid=len(reasons) == 0, reasons=reasons, checks_passed=checks)


def validate_discharge_clearance_constraints(
    *,
    barrier: dict[str, Any] | None,
    bed: dict[str, Any] | None,
) -> ConstraintResult:
    """Validate hard constraints before clearing a synthetic discharge barrier."""
    reasons: list[str] = []
    checks: list[str] = []

    if barrier is None:
        reasons.append("Discharge barrier record does not exist.")
        return ConstraintResult(valid=False, reasons=reasons, checks_passed=checks)

    if barrier["status"] != "ready_for_review" or not bool(barrier["ready_to_clear"]):
        reasons.append(
            f"Discharge barrier {barrier['id']} is not ready for review (status={barrier['status']})."
        )
    else:
        checks.append("barrier_ready_for_review")

    if bed is None:
        reasons.append(f"Associated bed {barrier['bed_id']} does not exist.")
    elif bed["status"] != "occupied":
        reasons.append(f"Bed {bed['id']} is not occupied (status={bed['status']}).")
    else:
        checks.append("bed_currently_occupied")

    return ConstraintResult(valid=len(reasons) == 0, reasons=reasons, checks_passed=checks)
