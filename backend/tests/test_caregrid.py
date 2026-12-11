"""Automated tests for CareGrid seed counts, constraints, approvals, discharge, simulation, and reset."""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.constraints import validate_placement_constraints
from backend.db import get_connection
from backend.main import app
from backend.optimizer import solve_placements
from backend.seed import reset_demo_data


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    db_file = tmp_path / "test_caregrid.db"
    monkeypatch.setenv("CAREGRID_DB_PATH", str(db_file))
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("CAREGRID_FORCE_FALLBACK", "0")
    with get_connection(db_file) as conn:
        reset_demo_data(conn, actor="pytest-setup", event_type="system_seed")
    with TestClient(app) as tc:
        yield tc


def test_seed_counts_and_disclaimer(client: TestClient) -> None:
    res = client.get("/api/dashboard")
    assert res.status_code == 200
    data = res.json()

    assert "SYNTHETIC DEMO DATA ONLY" in data["disclaimer"]
    summary = data["summary"]
    assert summary["total_beds"] == 30
    assert summary["emergency_beds"] == 5
    assert summary["total_incoming_patients"] == 12
    assert summary["total_doctors"] == 8
    assert summary["total_nurses"] == 15
    assert summary["ready_discharge_barriers"] >= 1
    assert len(data["beds"]) == 30
    assert sum(1 for b in data["beds"] if b["unit_id"] == "ED") == 5
    assert len(data["patients"]) == 12
    assert sum(1 for s in data["staff"] if s["role"] == "doctor") == 8
    assert sum(1 for s in data["staff"] if s["role"] == "nurse") == 15


def test_hard_placement_constraints() -> None:
    unit_icu = {"id": "ICU", "compatible_acuity_min": 1, "compatible_acuity_max": 2}
    patient_icu = {"id": "PT-1", "synthetic_code": "SYN-1", "acuity_level": 1, "target_unit": "ICU", "status": "waiting"}
    avail_bed = {"id": "ICU-05", "unit_id": "ICU", "status": "available"}
    occupied_bed = {"id": "ICU-01", "unit_id": "ICU", "status": "occupied"}
    wrong_unit_bed = {"id": "MS-06", "unit_id": "MED_SURG", "status": "available"}
    active_doc = {"id": "D1", "synthetic_name": "Doc", "role": "doctor", "unit_id": "ICU", "active": True, "current_load": 1, "max_load": 4}
    inactive_doc = {"id": "D2", "synthetic_name": "Doc Off", "role": "doctor", "unit_id": "ICU", "active": False, "current_load": 0, "max_load": 3}
    wrong_unit_nurse = {"id": "N2", "synthetic_name": "RN ED", "role": "nurse", "unit_id": "ED", "active": True, "current_load": 1, "max_load": 4}
    active_nurse = {"id": "N1", "synthetic_name": "RN ICU", "role": "nurse", "unit_id": "ICU", "active": True, "current_load": 1, "max_load": 3}

    # Valid case
    ok = validate_placement_constraints(
        patient=patient_icu, bed=avail_bed, unit=unit_icu, doctor=active_doc, nurse=active_nurse
    )
    assert ok.valid

    # Unavailable bed rejected
    bad_bed = validate_placement_constraints(
        patient=patient_icu, bed=occupied_bed, unit=unit_icu, doctor=active_doc, nurse=active_nurse
    )
    assert not bad_bed.valid
    assert any("not available" in r for r in bad_bed.reasons)

    # Incompatible unit rejected
    bad_unit = validate_placement_constraints(
        patient=patient_icu, bed=wrong_unit_bed, unit={"id": "MED_SURG", "compatible_acuity_min": 3, "compatible_acuity_max": 5},
        doctor=active_doc, nurse=active_nurse,
    )
    assert not bad_unit.valid
    assert any("Incompatible unit" in r for r in bad_unit.reasons)

    # Inactive doctor rejected
    bad_doc = validate_placement_constraints(
        patient=patient_icu, bed=avail_bed, unit=unit_icu, doctor=inactive_doc, nurse=active_nurse
    )
    assert not bad_doc.valid
    assert any("inactive" in r.lower() for r in bad_doc.reasons)

    # Wrong-unit nurse rejected
    bad_nurse = validate_placement_constraints(
        patient=patient_icu, bed=avail_bed, unit=unit_icu, doctor=active_doc, nurse=wrong_unit_nurse
    )
    assert not bad_nurse.valid
    assert any("Wrong-unit staff" in r for r in bad_nurse.reasons)


def test_human_approval_and_rejection_flow(client: TestClient) -> None:
    gen_res = client.post("/api/proposals/generate", json={"generate_proposals": True, "actor": "Tester"})
    assert gen_res.status_code == 200
    data = gen_res.json()

    placement_props = [p for p in data["proposals"] if p["proposal_type"] == "placement" and p["status"] == "pending"]
    assert len(placement_props) >= 2

    prop_approve = placement_props[0]
    prop_reject = placement_props[1]

    # Approve first proposal
    app_res = client.post(f"/api/proposals/{prop_approve['id']}/approve", json={"actor": "Shift Lead"})
    assert app_res.status_code == 200
    after_app = app_res.json()

    bed_after = next(b for b in after_app["beds"] if b["id"] == prop_approve["bed_id"])
    assert bed_after["status"] == "occupied"
    assert bed_after["patient_code"] == prop_approve["patient_code"]

    pt_after = next(p for p in after_app["patients"] if p["id"] == prop_approve["patient_id"])
    assert pt_after["status"] == "admitted"
    assert pt_after["assigned_bed_id"] == prop_approve["bed_id"]

    # Reject second proposal and verify operational state is untouched for that bed/patient
    bed_before_reject = next(b for b in after_app["beds"] if b["id"] == prop_reject["bed_id"])
    pt_before_reject = next(p for p in after_app["patients"] if p["id"] == prop_reject["patient_id"])
    assert bed_before_reject["status"] == "available"
    assert pt_before_reject["status"] == "waiting"

    rej_res = client.post(f"/api/proposals/{prop_reject['id']}/reject", json={"actor": "Shift Lead"})
    assert rej_res.status_code == 200
    after_rej = rej_res.json()

    bed_after_reject = next(b for b in after_rej["beds"] if b["id"] == prop_reject["bed_id"])
    pt_after_reject = next(p for p in after_rej["patients"] if p["id"] == prop_reject["patient_id"])
    assert bed_after_reject["status"] == "available"
    assert pt_after_reject["status"] == "waiting"

    # Audit logs contain both approval and rejection
    event_types = [a["event_type"] for a in after_rej["audit_logs"]]
    assert "proposal_approved" in event_types
    assert "proposal_rejected" in event_types


def test_pre_apply_constraint_recheck_blocks_stale_proposal(client: TestClient, tmp_path: Path) -> None:
    gen_res = client.post("/api/proposals/generate", json={"generate_proposals": True, "actor": "Tester"})
    assert gen_res.status_code == 200
    prop = next(p for p in gen_res.json()["proposals"] if p["proposal_type"] == "placement")

    # Simulate bed becoming blocked before human clicks approve
    db_file = Path(os.environ["CAREGRID_DB_PATH"])
    with get_connection(db_file) as conn:
        with conn:
            conn.execute("UPDATE beds SET status = 'blocked' WHERE id = ?", (prop["bed_id"],))

    fail_res = client.post(f"/api/proposals/{prop['id']}/approve", json={"actor": "Shift Lead"})
    assert fail_res.status_code == 409
    assert "Constraint recheck failed" in fail_res.json()["detail"]

    dash = client.get("/api/dashboard").json()
    updated_prop = next(p for p in dash["proposals"] if p["id"] == prop["id"])
    assert updated_prop["status"] == "invalidated"


def test_discharge_barrier_approval_flow(client: TestClient) -> None:
    gen_res = client.post("/api/proposals/generate", json={"generate_proposals": True, "actor": "Tester"})
    assert gen_res.status_code == 200
    data = gen_res.json()

    discharge_props = [
        p for p in data["proposals"] if p["proposal_type"] == "discharge_clearance" and p["status"] == "pending"
    ]
    assert len(discharge_props) >= 1
    target = discharge_props[0]

    # Before approval, bed is occupied
    bed_before = next(b for b in data["beds"] if b["id"] == target["bed_id"])
    assert bed_before["status"] == "occupied"

    # Approve discharge clearance
    res = client.post(f"/api/proposals/{target['id']}/approve", json={"actor": "Bed Coordinator"})
    assert res.status_code == 200
    after = res.json()

    bed_after = next(b for b in after["beds"] if b["id"] == target["bed_id"])
    assert bed_after["status"] == "available"
    assert bed_after["patient_code"] is None

    barrier_after = next(b for b in after["discharge_barriers"] if b["id"] == target["barrier_id"])
    assert barrier_after["status"] == "resolved"


def test_surge_simulation_dry_run_isolation(client: TestClient) -> None:
    before = client.get("/api/dashboard").json()

    sim_res = client.post(
        "/api/simulation/surge",
        json={
            "additional_patients": 8,
            "target_unit": "MIXED",
            "acuity_tier": "MIXED",
            "include_ready_discharges": False,
            "actor": "Surge Tester",
        },
    )
    assert sim_res.status_code == 200
    sim = sim_res.json()
    assert sim["dry_run"] is True
    assert sim["total_waiting_considered"] == 12 + 8
    assert sim["projected_placements_count"] >= 1
    assert sim["unmet_demand_count"] >= 1

    after = client.get("/api/dashboard").json()
    # Live operational state must remain identical
    assert after["beds"] == before["beds"]
    assert after["patients"] == before["patients"]
    assert after["staff"] == before["staff"]
    assert after["discharge_barriers"] == before["discharge_barriers"]
    assert after["proposals"] == before["proposals"]
    assert any(log["event_type"] == "simulation_run" for log in after["audit_logs"])


def test_demo_reset_restores_initial_counts(client: TestClient) -> None:
    client.post("/api/proposals/generate", json={"generate_proposals": True, "actor": "Tester"})
    dash = client.get("/api/dashboard").json()
    prop = next(p for p in dash["proposals"] if p["proposal_type"] == "placement")
    client.post(f"/api/proposals/{prop['id']}/approve", json={"actor": "Tester"})

    reset_res = client.post("/api/demo/reset", json={"actor": "Tester"})
    assert reset_res.status_code == 200
    reset_data = reset_res.json()

    assert reset_data["summary"]["total_beds"] == 30
    assert reset_data["summary"]["emergency_beds"] == 5
    assert reset_data["summary"]["waiting_patients"] == 12
    assert reset_data["summary"]["pending_proposals"] == 0
    assert any(log["event_type"] == "demo_reset" for log in reset_data["audit_logs"])


def test_deterministic_fallback_mode(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CAREGRID_FORCE_FALLBACK", "1")
    res = client.post("/api/proposals/generate", json={"generate_proposals": True, "actor": "Fallback Tester"})
    assert res.status_code == 200
    data = res.json()
    assert data["runtime_modes"]["orchestration"] == "deterministic_fallback"
    assert data["runtime_modes"]["optimizer"] == "deterministic_fallback"
    assert data["latest_agent_run"]["orchestration_mode"] == "deterministic_fallback"
    assert data["latest_agent_run"]["optimizer_mode"] == "deterministic_fallback"

    # Also verify solver helper directly in fallback mode respects constraints
    res_opt = solve_placements(
        patients=[{"id": "P1", "synthetic_code": "S1", "acuity_level": 1, "wait_minutes": 10, "target_unit": "ICU", "status": "waiting"}],
        beds=[{"id": "B1", "unit_id": "ICU", "status": "available"}],
        staff=[
            {"id": "D1", "synthetic_name": "Dr Off", "role": "doctor", "unit_id": "ICU", "active": False, "current_load": 0, "max_load": 3},
            {"id": "N1", "synthetic_name": "RN On", "role": "nurse", "unit_id": "ICU", "active": True, "current_load": 0, "max_load": 3},
        ],
        units=[{"id": "ICU", "compatible_acuity_min": 1, "compatible_acuity_max": 2}],
        force_fallback=True,
    )
    assert res_opt.mode == "deterministic_fallback"
    assert len(res_opt.placements) == 0
    assert len(res_opt.unmet) == 1


def test_langgraph_and_ortools_active_modes(client: TestClient) -> None:
    from backend.agents import HAS_LANGGRAPH
    from backend.optimizer import HAS_ORTOOLS

    res = client.post("/api/proposals/generate", json={"generate_proposals": True, "actor": "Mode Verifier"})
    assert res.status_code == 200
    data = res.json()
    expected_orch = "langgraph" if HAS_LANGGRAPH else "deterministic_fallback"
    expected_opt = "ortools" if HAS_ORTOOLS else "deterministic_fallback"
    assert data["runtime_modes"]["orchestration"] == expected_orch
    assert data["runtime_modes"]["optimizer"] == expected_opt
    assert data["latest_agent_run"]["orchestration_mode"] == expected_orch
    assert data["latest_agent_run"]["optimizer_mode"] == expected_opt
    assert len(data["latest_agent_run"]["agents"]) == 5


def test_generate_proposals_after_discharge_with_pending_proposals(client: TestClient) -> None:
    # Step 1: Generate initial proposals (ICU has 1 free bed ICU-05 for SYN-PT-104; SYN-PT-105 waits)
    first = client.post("/api/proposals/generate", json={"generate_proposals": True, "actor": "Auditor"}).json()
    icu_discharge = next(
        p for p in first["proposals"] if p["proposal_type"] == "discharge_clearance" and p["bed_id"] == "ICU-01"
    )
    assert any(p["patient_code"] == "SYN-PT-104" and p["bed_id"] == "ICU-05" for p in first["proposals"])
    assert not any(p["patient_code"] == "SYN-PT-105" for p in first["proposals"])

    # Step 2: Approve ICU-01 discharge while SYN-PT-104 -> ICU-05 remains pending
    after_discharge = client.post(
        f"/api/proposals/{icu_discharge['id']}/approve",
        json={"actor": "Auditor", "note": "Clear ICU-01"},
    ).json()
    icu_01 = next(b for b in after_discharge["beds"] if b["id"] == "ICU-01")
    assert icu_01["status"] == "available"

    # Step 3: Generate proposals again -> SYN-PT-105 must now be proposed for ICU-01 without colliding with pending ICU-05
    second = client.post("/api/proposals/generate", json={"generate_proposals": True, "actor": "Auditor"}).json()
    pending_icu = [
        p for p in second["proposals"]
        if p["status"] == "pending" and p["proposal_type"] == "placement" and p["target_unit"] == "ICU"
    ]
    assert {p["patient_code"] for p in pending_icu} == {"SYN-PT-104", "SYN-PT-105"}
    assert {p["bed_id"] for p in pending_icu} == {"ICU-05", "ICU-01"}


def test_health_endpoint_and_cors_config(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    from backend.config import get_cors_origins

    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["db_status"] == "connected"

    monkeypatch.setenv("CAREGRID_CORS_ORIGINS", "https://caregrid.vercel.app/, https://custom.example.com")
    assert get_cors_origins() == ["https://caregrid.vercel.app", "https://custom.example.com"]
