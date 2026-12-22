"""Automated tests for CareGrid seed counts, constraints, approvals, discharge, simulation, and reset."""

from __future__ import annotations

import json
import os
import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.auth import create_user, hash_password, verify_password
from backend.bootstrap import BootstrapAlreadyCompletedError, bootstrap_first_admin, main as bootstrap_main
from backend.config import SessionConfigurationError
from backend.constraints import validate_placement_constraints
from backend.db import append_audit_log, get_connection
from backend.demo_accounts import (
    disable_demo_accounts,
    get_demo_accounts_status,
    provision_demo_accounts,
)
from backend.db_backup import (
    create_verified_backup,
    file_sha256,
    restore_verified_backup,
    verify_sqlite_database,
)
from backend.main import app
from backend.migrations import (
    DEFAULT_DEMO_HOSPITAL_ID,
    is_phase_a_applied,
    rollback_phase_a,
    upgrade_phase_a,
)
from backend.optimizer import solve_placements
from backend.rotate_password import main as rotate_main, rotate_user_password
from backend.seed import reset_demo_data


TEST_USER_PASSWORD = "Test-PhaseA-Password!9"


def _login_headers(tc: TestClient, username: str, password: str = TEST_USER_PASSWORD) -> dict[str, str]:
    resp = tc.post("/api/auth/login", json={"username": username, "password": password})
    assert resp.status_code == 200, resp.text
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    db_file = tmp_path / "test_caregrid.db"
    monkeypatch.setenv("CAREGRID_DB_PATH", str(db_file))
    monkeypatch.setenv("CAREGRID_SESSION_SECRET", "pytest-session-secret-phase-a-0001")
    monkeypatch.setenv("CAREGRID_DEMO_MODE", "0")
    monkeypatch.setenv("CAREGRID_SESSION_TTL_MINUTES", "60")
    monkeypatch.setenv("CAREGRID_LOGIN_MAX_ATTEMPTS", "5")
    monkeypatch.setenv("CAREGRID_LOGIN_LOCKOUT_SECONDS", "300")
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("CAREGRID_FORCE_FALLBACK", "0")
    with get_connection(db_file) as conn:
        reset_demo_data(conn, actor="pytest-setup", event_type="system_seed")
        create_user(
            conn,
            username="admin_demo",
            display_name="Demo Hospital Admin",
            role="ADMIN",
            password=TEST_USER_PASSWORD,
            hospital_id=DEFAULT_DEMO_HOSPITAL_ID,
            user_id="USR-TEST-ADMIN",
        )
    with TestClient(app) as tc:
        tc.headers.update(_login_headers(tc, "admin_demo"))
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


def test_password_hashing_login_logout_and_session_revocation(client: TestClient) -> None:
    digest = hash_password("StrongPass!42")
    assert digest.startswith("pbkdf2_sha256$")
    assert verify_password("StrongPass!42", digest) is True
    assert verify_password("WrongPass!42", digest) is False
    assert verify_password("StrongPass!42", "malformed-hash") is False

    # Public login rejects invalid password and succeeds for valid credentials
    with TestClient(app) as anon:
        bad = anon.post("/api/auth/login", json={"username": "admin_demo", "password": "wrong"})
        assert bad.status_code == 401

        good = anon.post("/api/auth/login", json={"username": "admin_demo", "password": TEST_USER_PASSWORD})
        assert good.status_code == 200
        body = good.json()
        assert body["token_type"] == "bearer"
        assert body["user"]["username"] == "admin_demo"
        assert body["user"]["role"] == "ADMIN"
        token = body["access_token"]

        me = anon.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert me.status_code == 200
        assert me.json()["username"] == "admin_demo"

        out = anon.post("/api/auth/logout", headers={"Authorization": f"Bearer {token}"})
        assert out.status_code == 200

        # Revoked token and cleared cookie must both be rejected
        after_logout = anon.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert after_logout.status_code == 401

    # Inactive user cannot authenticate
    db_file = Path(os.environ["CAREGRID_DB_PATH"])
    with get_connection(db_file) as conn:
        create_user(
            conn,
            username="disabled_user",
            display_name="Disabled User",
            role="VIEWER",
            password=TEST_USER_PASSWORD,
            hospital_id=DEFAULT_DEMO_HOSPITAL_ID,
            user_id="USR-DISABLED",
        )
        conn.execute("UPDATE users SET is_active = 0 WHERE id = 'USR-DISABLED'")
        conn.commit()
    with TestClient(app) as anon:
        inactive_resp = anon.post(
            "/api/auth/login",
            json={"username": "disabled_user", "password": TEST_USER_PASSWORD},
        )
        assert inactive_resp.status_code == 401


def test_session_expiration_enforced(client: TestClient) -> None:
    with TestClient(app) as user_tc:
        login_res = user_tc.post(
            "/api/auth/login",
            json={"username": "admin_demo", "password": TEST_USER_PASSWORD},
        )
        assert login_res.status_code == 200
        token = login_res.json()["access_token"]

        db_file = Path(os.environ["CAREGRID_DB_PATH"])
        with get_connection(db_file) as conn:
            conn.execute("UPDATE sessions SET expires_at = '2000-01-01T00:00:00Z'")
            conn.commit()

        expired_res = user_tc.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert expired_res.status_code == 401


def test_unauthenticated_and_forged_actor_rejected(client: TestClient) -> None:
    with TestClient(app) as anon:
        assert anon.get("/api/dashboard").status_code == 401
        assert anon.post("/api/agents/analyze", json={"generate_proposals": False}).status_code == 401
        assert anon.post("/api/proposals/generate", json={"generate_proposals": True}).status_code == 401
        assert anon.post("/api/proposals/fake-id/approve", json={}).status_code == 401
        assert anon.post("/api/proposals/fake-id/reject", json={}).status_code == 401
        assert anon.post("/api/simulation/surge", json={"additional_patients": 2}).status_code == 401
        assert anon.post("/api/demo/reset", json={}).status_code == 401
        assert anon.get("/api/admin/users").status_code == 401

    # Client-supplied actor field must never override authenticated identity
    res = client.post(
        "/api/proposals/generate",
        json={"generate_proposals": True, "actor": "Spoofed Superuser"},
    )
    assert res.status_code == 200
    latest_audit = res.json()["audit_logs"][0]
    assert latest_audit["actor"] == "Demo Hospital Admin"
    assert latest_audit["actor"] != "Spoofed Superuser"
    assert latest_audit["user_id"] == "USR-TEST-ADMIN"
    assert latest_audit["hospital_id"] == DEFAULT_DEMO_HOSPITAL_ID


def test_rbac_permissions_matrix(client: TestClient) -> None:
    db_file = Path(os.environ["CAREGRID_DB_PATH"])
    with get_connection(db_file) as conn:
        create_user(conn, username="viewer_1", display_name="Viewer One", role="VIEWER", password=TEST_USER_PASSWORD)
        create_user(conn, username="coord_1", display_name="Coordinator One", role="COORDINATOR", password=TEST_USER_PASSWORD)
        create_user(conn, username="approver_1", display_name="Approver One", role="APPROVER", password=TEST_USER_PASSWORD)

    with TestClient(app) as viewer_tc, TestClient(app) as coord_tc, TestClient(app) as approver_tc:
        viewer_tc.headers.update(_login_headers(viewer_tc, "viewer_1"))
        coord_tc.headers.update(_login_headers(coord_tc, "coord_1"))
        approver_tc.headers.update(_login_headers(approver_tc, "approver_1"))

        # Generate proposals first as COORDINATOR -> creates pending proposal for APPROVER tests
        gen_coord = coord_tc.post("/api/proposals/generate", json={"generate_proposals": True})
        assert gen_coord.status_code == 200
        pending = [p for p in gen_coord.json()["proposals"] if p["status"] == "pending"]
        assert len(pending) >= 2
        prop_a, prop_b = pending[0]["id"], pending[1]["id"]

        # VIEWER: read-only
        assert viewer_tc.get("/api/dashboard").status_code == 200
        assert viewer_tc.post("/api/agents/analyze", json={"generate_proposals": False}).status_code == 403
        assert viewer_tc.post("/api/proposals/generate", json={"generate_proposals": True}).status_code == 403
        assert viewer_tc.post(f"/api/proposals/{prop_a}/approve", json={}).status_code == 403
        assert viewer_tc.post(f"/api/proposals/{prop_a}/reject", json={}).status_code == 403
        assert viewer_tc.post("/api/simulation/surge", json={"additional_patients": 3}).status_code == 403
        assert viewer_tc.post("/api/demo/reset", json={}).status_code == 403
        assert viewer_tc.get("/api/admin/users").status_code == 403

        # COORDINATOR: analyze, generate, simulate allowed; approve/reject/reset/admin denied
        assert coord_tc.get("/api/dashboard").status_code == 200
        assert coord_tc.post("/api/agents/analyze", json={"generate_proposals": False}).status_code == 200
        assert coord_tc.post("/api/simulation/surge", json={"additional_patients": 3}).status_code == 200
        assert coord_tc.post(f"/api/proposals/{prop_a}/approve", json={}).status_code == 403
        assert coord_tc.post(f"/api/proposals/{prop_a}/reject", json={}).status_code == 403
        assert coord_tc.post("/api/demo/reset", json={}).status_code == 403
        assert coord_tc.get("/api/admin/users").status_code == 403

        # APPROVER: approve/reject allowed; analyze/generate/simulate/reset/admin denied
        assert approver_tc.get("/api/dashboard").status_code == 200
        assert approver_tc.post(f"/api/proposals/{prop_a}/reject", json={"note": "RBAC check reject"}).status_code == 200
        assert approver_tc.post(f"/api/proposals/{prop_b}/approve", json={"note": "RBAC check approve"}).status_code == 200
        assert approver_tc.post("/api/agents/analyze", json={"generate_proposals": False}).status_code == 403
        assert approver_tc.post("/api/proposals/generate", json={"generate_proposals": True}).status_code == 403
        assert approver_tc.post("/api/simulation/surge", json={"additional_patients": 3}).status_code == 403
        assert approver_tc.post("/api/demo/reset", json={}).status_code == 403
        assert approver_tc.get("/api/admin/users").status_code == 403

        # ADMIN: admin endpoints + reset allowed, and rbac_denied events recorded
        users_resp = client.get("/api/admin/users")
        assert users_resp.status_code == 200
        assert any(u["username"] == "approver_1" for u in users_resp.json())
        dash_events = [a["event_type"] for a in client.get("/api/dashboard").json()["audit_logs"]]
        assert "rbac_denied" in dash_events


def test_cross_hospital_isolation(client: TestClient) -> None:
    # Seed proposal in HOSP-DEMO-01
    gen = client.post("/api/proposals/generate", json={"generate_proposals": True})
    assert gen.status_code == 200
    demo_proposal_id = next(p["id"] for p in gen.json()["proposals"] if p["status"] == "pending")

    # Create a second hospital and an ADMIN user scoped to HOSP-OTHER-02
    db_file = Path(os.environ["CAREGRID_DB_PATH"])
    with get_connection(db_file) as conn:
        conn.execute(
            "INSERT INTO hospitals (id, name, data_source, created_at) VALUES ('HOSP-OTHER-02', 'Other General Hospital', 'AUTHORIZED_HOSPITAL', '2026-01-01T00:00:00Z')"
        )
        create_user(
            conn,
            username="other_admin",
            display_name="Other Hospital Admin",
            role="ADMIN",
            password=TEST_USER_PASSWORD,
            hospital_id="HOSP-OTHER-02",
            user_id="USR-OTHER-ADMIN",
        )

    with TestClient(app) as other_tc:
        other_tc.headers.update(_login_headers(other_tc, "other_admin"))

        # Dashboard for HOSP-OTHER-02 must see 0 records from HOSP-DEMO-01
        other_dash = other_tc.get("/api/dashboard")
        assert other_dash.status_code == 200
        other_body = other_dash.json()
        assert other_body["summary"]["total_beds"] == 0
        assert len(other_body["beds"]) == 0
        assert len(other_body["patients"]) == 0
        assert len(other_body["proposals"]) == 0

        # Cannot approve or reject HOSP-DEMO-01 proposal from HOSP-OTHER-02
        cross_app = other_tc.post(f"/api/proposals/{demo_proposal_id}/approve", json={})
        assert cross_app.status_code == 403
        cross_rej = other_tc.post(f"/api/proposals/{demo_proposal_id}/reject", json={})
        assert cross_rej.status_code == 403

        # Cannot create user or revoke sessions in HOSP-DEMO-01
        cross_create = other_tc.post(
            "/api/admin/users",
            json={
                "username": "hijack",
                "display_name": "Hijack",
                "role": "VIEWER",
                "password": TEST_USER_PASSWORD,
                "hospital_id": DEFAULT_DEMO_HOSPITAL_ID,
            },
        )
        assert cross_create.status_code == 403
        cross_revoke = other_tc.post("/api/admin/users/USR-TEST-ADMIN/revoke-sessions")
        assert cross_revoke.status_code == 403

        # Verify cross_hospital_denied audit logs exist for HOSP-OTHER-02
        other_audits = other_tc.get("/api/dashboard").json()["audit_logs"]
        assert any(a["event_type"] == "cross_hospital_denied" for a in other_audits)


def test_synthetic_only_demo_reset_preserves_authorized_records(client: TestClient) -> None:
    db_file = Path(os.environ["CAREGRID_DB_PATH"])
    with get_connection(db_file) as conn:
        # Insert AUTHORIZED_HOSPITAL operational records in HOSP-DEMO-01
        conn.execute(
            """
            INSERT INTO units (id, name, total_beds, compatible_acuity_min, compatible_acuity_max, is_emergency, hospital_id, data_source)
            VALUES ('AUTH-UNIT', 'Authorized Wing', 1, 1, 5, 0, 'HOSP-DEMO-01', 'AUTHORIZED_HOSPITAL')
            """
        )
        conn.execute(
            """
            INSERT INTO beds (id, label, unit_id, status, patient_code, notes, hospital_id, data_source)
            VALUES ('AUTH-BED-01', 'AUTH-BED-01', 'AUTH-UNIT', 'available', NULL, NULL, 'HOSP-DEMO-01', 'AUTHORIZED_HOSPITAL')
            """
        )
        conn.execute(
            """
            INSERT INTO staff (id, synthetic_name, role, unit_id, active, current_load, max_load, shift_label, hospital_id, data_source)
            VALUES ('AUTH-STF-01', 'Auth Physician 1', 'doctor', 'AUTH-UNIT', 1, 0, 5, 'Day Shift', 'HOSP-DEMO-01', 'AUTHORIZED_HOSPITAL')
            """
        )
        conn.commit()

        # Append-only audit log protection triggers must block UPDATE and DELETE
        first_audit_id = conn.execute("SELECT id FROM audit_logs ORDER BY id LIMIT 1").fetchone()["id"]
        with pytest.raises(sqlite3.DatabaseError, match="append-only"):
            conn.execute("UPDATE audit_logs SET summary = 'tampered' WHERE id = ?", (first_audit_id,))
        with pytest.raises(sqlite3.DatabaseError, match="append-only"):
            conn.execute("DELETE FROM audit_logs WHERE id = ?", (first_audit_id,))

    # Reset demo as ADMIN -> resets SYNTHETIC_DEMO (30 beds + 1 AUTH bed = 31 total), preserves AUTH-*
    reset_resp = client.post("/api/demo/reset", json={})
    assert reset_resp.status_code == 200
    body = reset_resp.json()
    auth_bed = next((b for b in body["beds"] if b["id"] == "AUTH-BED-01"), None)
    assert auth_bed is not None
    assert auth_bed["data_source"] == "AUTHORIZED_HOSPITAL"
    assert any(s["id"] == "AUTH-STF-01" and s["data_source"] == "AUTHORIZED_HOSPITAL" for s in body["staff"])
    synth_beds = [b for b in body["beds"] if b["data_source"] == "SYNTHETIC_DEMO"]
    assert len(synth_beds) == 30


def test_isolated_migration_upgrade_rollback_and_backup_restoration(tmp_path: Path) -> None:
    backup_src = Path("data/backups/caregrid_pre_phase_a.db")
    if not backup_src.exists():
        pytest.skip("Pre-Phase-A backup snapshot not present in repository.")

    # Verify verified backup integrity before testing clone migration
    src_health = verify_sqlite_database(backup_src)
    assert src_health["ok"] is True
    assert src_health["integrity"] == ["ok"]
    assert src_health["fk_issues"] == []

    clone_db = tmp_path / "isolated_clone.db"
    restore_verified_backup(backup_src, clone_db)

    # Confirm pre-migration snapshot state
    with get_connection(clone_db) as conn:
        assert is_phase_a_applied(conn) is False
        pre_counts = {
            t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
            for t in ("units", "beds", "patients", "staff", "discharge_barriers", "proposals", "audit_logs", "agent_runs")
        }
        assert pre_counts["beds"] == 30
        assert pre_counts["patients"] == 12
        assert pre_counts["staff"] == 23

        # Apply additive Phase A migration on isolated clone
        applied = upgrade_phase_a(conn)
        assert applied is True
        assert is_phase_a_applied(conn) is True

        # Idempotent re-run must be a no-op returning False
        assert upgrade_phase_a(conn) is False

        # Verify integrity, foreign keys, provenance tagging, and preserved counts
        assert [r[0] for r in conn.execute("PRAGMA integrity_check").fetchall()] == ["ok"]
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
        for table, expected in pre_counts.items():
            assert conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == expected
        non_synth_beds = conn.execute("SELECT COUNT(*) FROM beds WHERE data_source != 'SYNTHETIC_DEMO'").fetchone()[0]
        assert non_synth_beds == 0

        # Test rollback on the isolated clone
        rollback_phase_a(conn)
        assert is_phase_a_applied(conn) is False
        assert [r[0] for r in conn.execute("PRAGMA integrity_check").fetchall()] == ["ok"]
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
        for table, expected in pre_counts.items():
            assert conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == expected
        remaining_tables = {
            r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        assert "users" not in remaining_tables
        assert "sessions" not in remaining_tables
        assert "hospitals" not in remaining_tables
        assert "login_attempts" not in remaining_tables

    # Test backup + restoration workflow after simulated mutation
    clone_backup = tmp_path / "clone_backup.db"
    meta = create_verified_backup(clone_db, clone_backup)
    assert meta["ok"] is True
    assert meta["integrity"] == ["ok"]

    with get_connection(clone_db) as conn:
        conn.execute("DELETE FROM proposals")
        conn.commit()
        assert conn.execute("SELECT COUNT(*) FROM proposals").fetchone()[0] == 0

    restore_info = restore_verified_backup(clone_backup, clone_db)
    assert restore_info["restored_sha256"] == meta["backup_sha256"]
    restored_health = verify_sqlite_database(clone_db)
    assert restored_health["ok"] is True
    assert restored_health["integrity"] == ["ok"]
    assert restored_health["fk_issues"] == []
    assert restored_health["counts"]["proposals"] == pre_counts["proposals"]
    assert restored_health["counts"]["beds"] == 30


def test_startup_fails_safely_without_valid_session_secret(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "no_secret.db"
    monkeypatch.setenv("CAREGRID_DB_PATH", str(db_file))

    monkeypatch.delenv("CAREGRID_SESSION_SECRET", raising=False)
    with pytest.raises(SessionConfigurationError, match="CAREGRID_SESSION_SECRET"):
        with TestClient(app):
            pass

    monkeypatch.setenv("CAREGRID_SESSION_SECRET", "too-short-secret")
    with pytest.raises(SessionConfigurationError, match="CAREGRID_SESSION_SECRET"):
        with TestClient(app):
            pass


def test_first_admin_bootstrap_and_one_time_lock(tmp_path: Path) -> None:
    backup_src = Path("data/backups/caregrid_pre_phase_a.db")
    if not backup_src.exists():
        pytest.skip("Pre-Phase-A backup snapshot not present in repository.")

    clone_db = tmp_path / "bootstrap_clone.db"
    restore_verified_backup(backup_src, clone_db)

    secret_pw = "Unique-Bootstrap-Secret-9942!"
    with get_connection(clone_db) as conn:
        # Must fail if migration has not been applied yet
        with pytest.raises(RuntimeError, match="migration"):
            bootstrap_first_admin(
                conn,
                username="ops_root",
                display_name="Initial Ops Admin",
                password=secret_pw,
            )

        assert upgrade_phase_a(conn) is True

        # Must reject weak bootstrap passwords (< 12 chars)
        with pytest.raises(ValueError, match="12 characters"):
            bootstrap_first_admin(
                conn,
                username="ops_root",
                display_name="Initial Ops Admin",
                password="short-pw",
            )

        # First bootstrap succeeds when no ADMIN exists
        created = bootstrap_first_admin(
            conn,
            username="ops_root",
            display_name="Initial Ops Admin",
            password=secret_pw,
        )
        assert created["role"] == "ADMIN"
        assert created["username"] == "ops_root"
        assert created["hospital_id"] == DEFAULT_DEMO_HOSPITAL_ID

        # Second bootstrap attempt MUST be blocked even for a different hospital or username
        conn.execute(
            "INSERT INTO hospitals (id, name, data_source, created_at) VALUES ('HOSP-SECOND', 'Second Clinic', 'AUTHORIZED_HOSPITAL', '2026-01-01T00:00:00Z')"
        )
        conn.commit()
        with pytest.raises(BootstrapAlreadyCompletedError):
            bootstrap_first_admin(
                conn,
                username="rogue_admin",
                display_name="Rogue Admin",
                password="Another-Strong-Password!99",
                hospital_id="HOSP-SECOND",
            )

        # Ensure audit records exist and never expose the plaintext password
        audits = conn.execute("SELECT event_type, outcome, summary, details_json FROM audit_logs").fetchall()
        events = {(r["event_type"], r["outcome"]) for r in audits}
        assert ("admin_bootstrapped", "SUCCESS") in events
        assert ("admin_bootstrap_blocked", "DENIED") in events
        for row in audits:
            assert secret_pw not in row["summary"]
            assert secret_pw not in row["details_json"]


def test_first_admin_bootstrap_cli_from_env_blocks_second_run(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    backup_src = Path("data/backups/caregrid_pre_phase_a.db")
    if not backup_src.exists():
        pytest.skip("Pre-Phase-A backup snapshot not present in repository.")

    clone_db = tmp_path / "cli_bootstrap_clone.db"
    restore_verified_backup(backup_src, clone_db)
    with get_connection(clone_db) as conn:
        upgrade_phase_a(conn)

    cli_secret = "Cli-Bootstrap-Secret-7788!"
    monkeypatch.setenv("CAREGRID_BOOTSTRAP_USERNAME", "cli_ops_admin")
    monkeypatch.setenv("CAREGRID_BOOTSTRAP_DISPLAY_NAME", "CLI Ops Admin")
    monkeypatch.setenv("CAREGRID_BOOTSTRAP_PASSWORD", cli_secret)

    exit_ok = bootstrap_main(["--db-path", str(clone_db), "--from-env"])
    assert exit_ok == 0
    out_ok = capsys.readouterr().out
    assert "Provisioned initial ADMIN" in out_ok
    assert cli_secret not in out_ok

    exit_dup = bootstrap_main(["--db-path", str(clone_db), "--from-env"])
    assert exit_dup == 1
    err_dup = capsys.readouterr().err
    assert "already exists" in err_dup
    assert cli_secret not in err_dup


def test_login_rate_limiting_and_lockout(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CAREGRID_LOGIN_MAX_ATTEMPTS", "3")
    monkeypatch.setenv("CAREGRID_LOGIN_LOCKOUT_SECONDS", "120")

    with TestClient(app) as anon:
        # First 2 wrong attempts -> 401
        for _ in range(2):
            r = anon.post("/api/auth/login", json={"username": "admin_demo", "password": "BadPassword!1"})
            assert r.status_code == 401

        # 3rd failed attempt triggers lockout -> 429 with Retry-After
        locked = anon.post("/api/auth/login", json={"username": "admin_demo", "password": "BadPassword!2"})
        assert locked.status_code == 429
        assert int(locked.headers["Retry-After"]) > 0

        # Valid password MUST also be blocked while lockout is active
        still_locked = anon.post(
            "/api/auth/login",
            json={"username": "admin_demo", "password": TEST_USER_PASSWORD},
        )
        assert still_locked.status_code == 429

        # Once lockout expires, valid password succeeds and clears failure counter
        db_file = Path(os.environ["CAREGRID_DB_PATH"])
        with get_connection(db_file) as conn:
            conn.execute("UPDATE login_attempts SET locked_until = '2000-01-01T00:00:00Z' WHERE username = 'admin_demo'")
            conn.commit()

        recovered = anon.post(
            "/api/auth/login",
            json={"username": "admin_demo", "password": TEST_USER_PASSWORD},
        )
        assert recovered.status_code == 200
        with get_connection(db_file) as conn:
            assert conn.execute("SELECT COUNT(*) FROM login_attempts WHERE username = 'admin_demo'").fetchone()[0] == 0

    audits = client.get("/api/dashboard").json()["audit_logs"]
    assert any(a["event_type"] == "auth_login_locked" and a["outcome"] == "DENIED" for a in audits)
    for entry in audits:
        assert "BadPassword!1" not in entry["summary"]
        assert TEST_USER_PASSWORD not in entry["summary"]


def test_session_persistence_and_cors_compatibility(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Verify CORS preflight compatibility for React frontend Bearer auth (localhost:5173)
    with TestClient(app) as cors_tc:
        preflight = cors_tc.options(
            "/api/auth/login",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "Content-Type, Authorization",
            },
        )
        assert preflight.status_code == 200
        assert preflight.headers.get("access-control-allow-origin") == "http://localhost:5173"
        assert "authorization" in preflight.headers.get("access-control-allow-headers", "").lower()

    # Issue session in app lifecycle #1
    with TestClient(app) as server_one:
        login_res = server_one.post(
            "/api/auth/login",
            json={"username": "admin_demo", "password": TEST_USER_PASSWORD},
        )
        assert login_res.status_code == 200
        token = login_res.json()["access_token"]

    # Simulate server restart via brand-new TestClient lifecycle #2 using persistent DB + secret
    with TestClient(app) as server_two:
        me_after_restart = server_two.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert me_after_restart.status_code == 200
        assert me_after_restart.json()["username"] == "admin_demo"

        dash_after_restart = server_two.get("/api/dashboard", headers={"Authorization": f"Bearer {token}"})
        assert dash_after_restart.status_code == 200

        # Admin revokes all sessions; restart #3 must still reject the revoked token
        revoke_res = server_two.post(
            "/api/admin/users/USR-TEST-ADMIN/revoke-sessions",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert revoke_res.status_code == 200

    with TestClient(app) as server_three:
        revoked_check = server_three.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert revoked_check.status_code == 401

        # Fresh login succeeds; rotating CAREGRID_SESSION_SECRET across restart invalidates old tokens
        relogin = server_three.post(
            "/api/auth/login",
            json={"username": "admin_demo", "password": TEST_USER_PASSWORD},
        )
        assert relogin.status_code == 200
        fresh_token = relogin.json()["access_token"]

    monkeypatch.setenv("CAREGRID_SESSION_SECRET", "rotated-session-secret-phase-a-9999")
    with TestClient(app) as server_four:
        rotated_check = server_four.get("/api/auth/me", headers={"Authorization": f"Bearer {fresh_token}"})
        assert rotated_check.status_code == 401


def test_admin_password_rotation_cli_and_session_revocation(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    import getpass

    db_file = Path(os.environ["CAREGRID_DB_PATH"])
    # Existing admin has an active session from `client` fixture
    assert client.get("/api/auth/me").status_code == 200

    # Refuses unknown account (does not create a new admin) and short passwords
    with get_connection(db_file) as conn:
        with pytest.raises(ValueError, match="never creates new accounts"):
            rotate_user_password(conn, username="nonexistent_admin", new_password="Valid-Strong-Password!1")
        with pytest.raises(ValueError, match="12 characters"):
            rotate_user_password(conn, username="admin_demo", new_password="too-short")
        admin_count_before = conn.execute("SELECT COUNT(*) FROM users WHERE role = 'ADMIN'").fetchone()[0]
        assert admin_count_before == 1

    # Mismatched interactive prompt fails cleanly with exit 1
    mismatch_answers = iter(["First-Attempt-Strong!9", "Different-Attempt!9"])
    monkeypatch.setattr(getpass, "getpass", lambda _prompt="": next(mismatch_answers))
    assert rotate_main(["--db-path", str(db_file), "--username", "admin_demo"]) == 1
    assert "do not match" in capsys.readouterr().err

    # Valid interactive prompt rotates password, revokes prior sessions, and never exposes password
    new_pw = "Rotated-Operator-Secret!942"
    good_answers = iter([new_pw, new_pw])
    monkeypatch.setattr(getpass, "getpass", lambda _prompt="": next(good_answers))
    assert rotate_main(["--db-path", str(db_file), "--username", "admin_demo"]) == 0
    out = capsys.readouterr().out
    assert "Rotated password for user_id=USR-TEST-ADMIN" in out
    assert new_pw not in out

    # Prior session token MUST be revoked immediately
    assert client.get("/api/auth/me").status_code == 401

    # Verify DB: still only 1 ADMIN account, audit entry present, password never logged
    with get_connection(db_file) as conn:
        assert conn.execute("SELECT COUNT(*) FROM users WHERE role = 'ADMIN'").fetchone()[0] == 1
        audits = conn.execute("SELECT event_type, outcome, summary, details_json FROM audit_logs").fetchall()
        assert any(a["event_type"] == "admin_password_rotated" and a["outcome"] == "SUCCESS" for a in audits)
        for row in audits:
            assert new_pw not in row["summary"]
            assert new_pw not in row["details_json"]

    # Verify full auth cycle with old vs new password: login -> /api/auth/me -> /api/dashboard -> logout -> 401
    with TestClient(app) as tc:
        assert tc.post("/api/auth/login", json={"username": "admin_demo", "password": TEST_USER_PASSWORD}).status_code == 401
        login_res = tc.post("/api/auth/login", json={"username": "admin_demo", "password": new_pw})
        assert login_res.status_code == 200
        tok = login_res.json()["access_token"]
        hdr = {"Authorization": f"Bearer {tok}"}

        me_res = tc.get("/api/auth/me", headers=hdr)
        assert me_res.status_code == 200
        assert me_res.json()["username"] == "admin_demo"

        dash_res = tc.get("/api/dashboard", headers=hdr)
        assert dash_res.status_code == 200
        assert dash_res.json()["summary"]["total_beds"] == 30

        assert tc.post("/api/auth/logout", headers=hdr).status_code == 200
        assert tc.get("/api/auth/me", headers=hdr).status_code == 401


def test_demo_mode_synthetic_access_and_security_boundaries(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Create roles via seeded admin client to verify public isolation vs authenticated RBAC
    db_file = Path(os.environ["CAREGRID_DB_PATH"])
    with get_connection(db_file) as conn:
        create_user(conn, username="pub_viewer", display_name="Viewer", role="VIEWER", password=TEST_USER_PASSWORD)
        create_user(conn, username="pub_coord", display_name="Coordinator", role="COORDINATOR", password=TEST_USER_PASSWORD)
        create_user(conn, username="pub_approver", display_name="Approver", role="APPROVER", password=TEST_USER_PASSWORD)

    # Generate one pending proposal using authenticated ADMIN so approval/rejection endpoints have a valid target
    seeded_gen = client.post("/api/proposals/generate", json={"generate_proposals": True})
    assert seeded_gen.status_code == 200
    pending_id = next(p["id"] for p in seeded_gen.json()["proposals"] if p["status"] == "pending")

    # Default fail-closed: CAREGRID_DEMO_MODE=0 keeps /api/dashboard and simulation returning 401 without login
    with TestClient(app) as anon_closed:
        assert anon_closed.get("/api/health").json()["demo_mode"] is False
        assert anon_closed.get("/api/dashboard").status_code == 401
        assert anon_closed.post("/api/simulation/surge", json={"additional_patients": 4}).status_code == 401
        assert anon_closed.get("/api/admin/users").status_code == 401

    # Enable Public Read-Only DEMO_MODE explicitly
    monkeypatch.setenv("CAREGRID_DEMO_MODE", "1")
    with TestClient(app) as demo_tc:
        health = demo_tc.get("/api/health")
        assert health.status_code == 200
        assert health.json()["demo_mode"] is True
        assert health.json()["access_model"] == "public_readonly_demo"
        assert "db_path" not in health.json()

        # 1. Public visitor reads synthetic dashboard without login, with audit_logs strictly withheld
        dash = demo_tc.get("/api/dashboard")
        assert dash.status_code == 200
        dash_body = dash.json()
        assert dash_body["demo_mode"] is True
        assert dash_body["access_mode"] == "public_readonly_demo"
        assert dash_body["audit_logs_restricted"] is True
        assert dash_body["audit_logs"] == []
        assert dash_body["data_sources_present"] == ["SYNTHETIC_DEMO"]
        assert dash_body["summary"]["total_beds"] == 30
        assert dash_body["summary"]["emergency_beds"] == 5

        # Also approve one proposal via admin first later and verify public demo redacts operator identity
        # 2. All mutating operational, reset, identity, and admin routes reject public visitors (401)
        assert demo_tc.post("/api/agents/analyze", json={"generate_proposals": False}).status_code == 401
        assert demo_tc.post("/api/proposals/generate", json={"generate_proposals": True}).status_code == 401
        assert demo_tc.post(f"/api/proposals/{pending_id}/approve", json={}).status_code == 401
        assert demo_tc.post(f"/api/proposals/{pending_id}/reject", json={}).status_code == 401
        assert demo_tc.post("/api/demo/reset", json={}).status_code == 401
        assert demo_tc.get("/api/auth/me").status_code == 401
        assert demo_tc.post("/api/auth/logout").status_code == 401
        assert demo_tc.get("/api/admin/users").status_code == 401
        assert (
            demo_tc.post(
                "/api/admin/users",
                json={
                    "username": "sneaky",
                    "display_name": "Sneaky",
                    "role": "ADMIN",
                    "password": TEST_USER_PASSWORD,
                },
            ).status_code
            == 401
        )

        # 3. Option 2: Public stateless surge simulation runs in memory with ZERO SQLite or audit_logs writes
        with get_connection(db_file) as conn:
            before_counts = {
                t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
                for t in ("audit_logs", "proposals", "beds", "patients", "staff", "discharge_barriers")
            }

        sim = demo_tc.post(
            "/api/simulation/surge",
            json={"additional_patients": 6, "target_unit": "MIXED", "acuity_tier": "MIXED"},
        )
        assert sim.status_code == 200
        sim_body = sim.json()
        assert sim_body["dry_run"] is True
        assert sim_body["stateless_public_preview"] is True

        # Validation limits for public simulation
        assert demo_tc.post("/api/simulation/surge", json={"additional_patients": 21}).status_code == 422
        assert demo_tc.post("/api/simulation/surge", json={"additional_patients": 4, "target_unit": "INVALID_UNIT"}).status_code == 422

        with get_connection(db_file) as conn:
            after_counts = {
                t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
                for t in ("audit_logs", "proposals", "beds", "patients", "staff", "discharge_barriers")
            }
        assert after_counts == before_counts

        # 4. Invalid Bearer token never degrades silently to PUBLIC_DEMO
        assert (
            demo_tc.get("/api/dashboard", headers={"Authorization": "Bearer invalid-token"}).status_code
            == 401
        )

        # 5. Authenticated RBAC matrix still strictly enforced when DEMO_MODE=1
        with TestClient(app) as v_tc, TestClient(app) as c_tc, TestClient(app) as a_tc:
            v_tc.headers.update(_login_headers(v_tc, "pub_viewer"))
            c_tc.headers.update(_login_headers(c_tc, "pub_coord"))
            a_tc.headers.update(_login_headers(a_tc, "pub_approver"))

            # VIEWER cannot run simulation, generate, or read audit_logs
            v_dash = v_tc.get("/api/dashboard")
            assert v_dash.status_code == 200
            assert v_dash.json()["audit_logs_restricted"] is True
            assert v_dash.json()["audit_logs"] == []
            assert v_tc.post("/api/simulation/surge", json={"additional_patients": 4}).status_code == 403
            assert v_tc.post("/api/proposals/generate", json={}).status_code == 403
            assert v_tc.post("/api/demo/reset", json={}).status_code == 403

            # COORDINATOR can run simulation (writes audit) and generate, cannot approve, reset, or read audit_logs
            c_dash = c_tc.get("/api/dashboard")
            assert c_dash.status_code == 200
            assert c_dash.json()["audit_logs_restricted"] is True
            assert c_dash.json()["audit_logs"] == []
            coord_sim = c_tc.post("/api/simulation/surge", json={"additional_patients": 4})
            assert coord_sim.status_code == 200
            assert coord_sim.json()["stateless_public_preview"] is False
            coord_gen = c_tc.post("/api/proposals/generate", json={})
            assert coord_gen.status_code == 200
            assert coord_gen.json()["audit_logs_restricted"] is True
            assert coord_gen.json()["audit_logs"] == []
            assert c_tc.post(f"/api/proposals/{pending_id}/approve", json={}).status_code == 403
            assert c_tc.post("/api/demo/reset", json={}).status_code == 403

            # APPROVER CAN read audit_logs and approve/reject, cannot generate, simulate, or reset
            a_dash = a_tc.get("/api/dashboard")
            assert a_dash.status_code == 200
            assert a_dash.json()["audit_logs_restricted"] is False
            assert len(a_dash.json()["audit_logs"]) > 0
            assert a_tc.post(f"/api/proposals/{pending_id}/reject", json={"note": "Approver test"}).status_code == 200
            assert a_tc.post("/api/proposals/generate", json={}).status_code == 403
            assert a_tc.post("/api/simulation/surge", json={"additional_patients": 4}).status_code == 403
            assert a_tc.post("/api/demo/reset", json={}).status_code == 403

        # Unauthenticated public demo still never sees real decided_by operator names or audit logs
        public_after = demo_tc.get("/api/dashboard")
        assert public_after.status_code == 200
        assert public_after.json()["audit_logs"] == []
        rejected_prop = next(p for p in public_after.json()["proposals"] if p["id"] == pending_id)
        assert rejected_prop["decided_by"] == "Authorized Operator"

        # Authenticated ADMIN can reset synthetic demo and inspect users
        assert client.get("/api/admin/users").status_code == 200
        assert client.post("/api/demo/reset", json={}).status_code == 200

    # 6. Fail-safe guard: adding any non-synthetic row blocks unauthenticated public dashboard & simulation
    with get_connection(db_file) as conn:
        conn.execute(
            """
            INSERT INTO units (id, name, total_beds, compatible_acuity_min, compatible_acuity_max, is_emergency, hospital_id, data_source)
            VALUES ('AUTH-GUARD', 'Real Unit', 1, 1, 5, 0, 'HOSP-DEMO-01', 'AUTHORIZED_HOSPITAL')
            """
        )
        conn.commit()

    with TestClient(app) as guarded_tc:
        blocked_dash = guarded_tc.get("/api/dashboard")
        assert blocked_dash.status_code == 403
        assert "non-synthetic" in blocked_dash.json()["detail"].lower()
        blocked_sim = guarded_tc.post("/api/simulation/surge", json={"additional_patients": 4})
        assert blocked_sim.status_code == 403


def test_zero_proposal_generation_reasons_and_role_error_details(client: TestClient) -> None:
    """Verify saturated state produces 0 new proposals with honest summary counts and clear role error details."""
    db_file = Path(os.environ["CAREGRID_DB_PATH"])
    with get_connection(db_file) as conn:
        create_user(conn, username="task2_coord", display_name="Coord", role="COORDINATOR", password=TEST_USER_PASSWORD)
        create_user(conn, username="task2_approver", display_name="Approver", role="APPROVER", password=TEST_USER_PASSWORD)
        # Occupy all available beds and resolve ready discharge barriers in isolated test DB
        conn.execute("UPDATE beds SET status = 'occupied', patient_code = 'OCC-SAT' WHERE status = 'available'")
        conn.execute("UPDATE discharge_barriers SET status = 'resolved', ready_to_clear = 0 WHERE ready_to_clear = 1")
        conn.commit()

    with TestClient(app) as coord_tc, TestClient(app) as app_tc:
        coord_tc.headers.update(_login_headers(coord_tc, "task2_coord"))
        app_tc.headers.update(_login_headers(app_tc, "task2_approver"))

        # Approver is blocked with explicit 403 Permission denied detail
        denied_analyze = app_tc.post("/api/agents/analyze", json={"generate_proposals": False})
        assert denied_analyze.status_code == 403
        assert "permission denied" in denied_analyze.json()["detail"].lower()

        denied_gen = app_tc.post("/api/proposals/generate", json={"generate_proposals": True})
        assert denied_gen.status_code == 403
        assert "permission denied" in denied_gen.json()["detail"].lower()

        # Coordinator runs generate on saturated state -> 200 OK with 0 pending proposals & 0 available / 0 ready
        gen_resp = coord_tc.post("/api/proposals/generate", json={"generate_proposals": True})
        assert gen_resp.status_code == 200
        body = gen_resp.json()
        assert body["summary"]["available_beds"] == 0
        assert body["summary"]["ready_discharge_barriers"] == 0
        assert body["summary"]["pending_proposals"] == 0
        assert [p for p in body["proposals"] if p["status"] == "pending"] == []
        assert body["audit_logs_restricted"] is True
        assert body["audit_logs"] == []

        # ADMIN still receives audit_logs and sees the logged proposals_generated entry
        admin_dash = client.get("/api/dashboard").json()
        assert admin_dash["audit_logs_restricted"] is False
        latest_audit = admin_dash["audit_logs"][0]
        assert latest_audit["event_type"] == "proposals_generated"
        assert latest_audit["details"]["new_proposals"] == 0


def test_dashboard_audit_logs_restricted_by_role_and_no_payload_leak(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify ADMIN and APPROVER receive audit_logs, while COORDINATOR, VIEWER, and anonymous do not leak audit data."""
    db_file = Path(os.environ["CAREGRID_DB_PATH"])
    with get_connection(db_file) as conn:
        create_user(conn, username="role_viewer", display_name="Role Viewer", role="VIEWER", password=TEST_USER_PASSWORD)
        create_user(conn, username="role_coord", display_name="Role Coord", role="COORDINATOR", password=TEST_USER_PASSWORD)
        create_user(conn, username="role_approver", display_name="Role Approver", role="APPROVER", password=TEST_USER_PASSWORD)
        # Seed a recognizable governance-only audit marker to ensure no other dashboard field echoes it
        append_audit_log(
            conn,
            event_type="auth_login_failed",
            actor="AUDIT-LEAK-CANARY",
            hospital_id=DEFAULT_DEMO_HOSPITAL_ID,
            action="login",
            entity_type="session",
            entity_id="CANARY-SESSION",
            outcome="DENIED",
            summary="AUDIT_CANARY_SECRET_MARKER failed login attempt",
            details={"canary": "AUDIT_CANARY_DETAIL_JSON"},
            commit=True,
        )

    # ADMIN & APPROVER receive audit logs + canary entry
    admin_dash = client.get("/api/dashboard").json()
    assert admin_dash["audit_logs_restricted"] is False
    assert any(a.get("summary", "").startswith("AUDIT_CANARY_SECRET_MARKER") for a in admin_dash["audit_logs"])

    with TestClient(app) as app_tc, TestClient(app) as coord_tc, TestClient(app) as view_tc:
        app_tc.headers.update(_login_headers(app_tc, "role_approver"))
        coord_tc.headers.update(_login_headers(coord_tc, "role_coord"))
        view_tc.headers.update(_login_headers(view_tc, "role_viewer"))

        app_dash = app_tc.get("/api/dashboard").json()
        assert app_dash["audit_logs_restricted"] is False
        assert any("AUDIT_CANARY_SECRET_MARKER" in a["summary"] for a in app_dash["audit_logs"])

        for restricted_tc in (coord_tc, view_tc):
            body = restricted_tc.get("/api/dashboard").json()
            assert body["audit_logs_restricted"] is True
            assert body["audit_logs"] == []
            raw_json = json.dumps(body)
            assert "AUDIT_CANARY_SECRET_MARKER" not in raw_json
            assert "AUDIT_CANARY_DETAIL_JSON" not in raw_json

    monkeypatch.setenv("CAREGRID_DEMO_MODE", "1")
    with TestClient(app) as anon_tc:
        anon_body = anon_tc.get("/api/dashboard").json()
        assert anon_body["audit_logs_restricted"] is True
        assert anon_body["audit_logs"] == []
        anon_raw = json.dumps(anon_body)
        assert "AUDIT_CANARY_SECRET_MARKER" not in anon_raw
        assert "AUDIT_CANARY_DETAIL_JSON" not in anon_raw


def test_local_demo_login_security_rbac_cookies_and_lifecycle(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db_file = Path(os.environ["CAREGRID_DB_PATH"])

    # 1. Fail closed when CAREGRID_DEMO_MODE=0
    monkeypatch.setenv("CAREGRID_DEMO_MODE", "0")
    health_off = client.get("/api/health")
    assert health_off.status_code == 200
    assert health_off.json()["demo_login_enabled"] is False
    admin_dash_off = client.get("/api/dashboard").json()
    assert admin_dash_off["demo_login_enabled"] is False

    with TestClient(app) as anon_off:
        for role in ("ADMIN", "APPROVER", "COORDINATOR", "VIEWER"):
            r = anon_off.post("/api/auth/demo-login", json={"role": role})
            assert r.status_code == 403
        assert anon_off.post("/api/auth/demo-login", json={"role": "SUPERADMIN"}).status_code == 422

    # 2. Localhost-only guard rejects forwarded/public hosts even when CAREGRID_DEMO_MODE=1
    monkeypatch.setenv("CAREGRID_DEMO_MODE", "1")
    with TestClient(app) as remote_tc:
        assert remote_tc.get("/api/health", headers={"Host": "caregrid-backend.onrender.com"}).json()["demo_login_enabled"] is False
        assert remote_tc.get("/api/dashboard", headers={"Host": "caregrid-backend.onrender.com"}).json()["demo_login_enabled"] is False
        assert remote_tc.post(
            "/api/auth/demo-login",
            json={"role": "ADMIN"},
            headers={"Host": "caregrid-backend.onrender.com"},
        ).status_code == 403
        assert remote_tc.post(
            "/api/auth/demo-login",
            json={"role": "VIEWER"},
            headers={"X-Forwarded-For": "203.0.113.9"},
        ).status_code == 403

    # 3. Missing unprovisioned accounts return 404 without auto-creating
    with TestClient(app) as anon_unprov:
        assert anon_unprov.get("/api/health").json()["demo_login_enabled"] is True
        assert anon_unprov.get("/api/dashboard").json()["demo_login_enabled"] is True
        missing = anon_unprov.post("/api/auth/demo-login", json={"role": "VIEWER"})
        assert missing.status_code == 404
        missing_admin = anon_unprov.post("/api/auth/demo-login", json={"role": "ADMIN"})
        assert missing_admin.status_code == 404

    # 4. Provision all 4 synthetic demo accounts explicitly via backend.demo_accounts
    with get_connection(db_file) as conn:
        provisioned = provision_demo_accounts(conn)
        assert {item["role"]: item["status"] for item in provisioned} == {
            "ADMIN": "created",
            "APPROVER": "created",
            "COORDINATOR": "created",
            "VIEWER": "created",
        }
        # Idempotent second run leaves accounts intact
        second = provision_demo_accounts(conn)
        assert all(item["status"] == "existing" for item in second)
        statuses = get_demo_accounts_status(conn)
        assert len(statuses) == 4
        assert {s["username"] for s in statuses} == {
            "demo_admin",
            "demo_approver",
            "demo_coordinator",
            "demo_viewer",
        }
        assert all(s["provisioned"] and s["is_active"] for s in statuses)

    # Generate one pending proposal with ADMIN first so APPROVER has a target
    gen_admin = client.post("/api/proposals/generate", json={"generate_proposals": True})
    assert gen_admin.status_code == 200
    pending = [p for p in gen_admin.json()["proposals"] if p["status"] == "pending"]
    assert pending
    pending_id = pending[0]["id"]

    # 5. Cookie-based one-click demo login works for all 4 roles without returning raw tokens
    with TestClient(app) as d_admin_tc, TestClient(app) as v_tc, TestClient(app) as c_tc, TestClient(app) as a_tc:
        adm_res = d_admin_tc.post("/api/auth/demo-login", json={"role": "ADMIN"})
        assert adm_res.status_code == 200
        adm_body = adm_res.json()
        assert "access_token" not in adm_body
        assert adm_body["token_type"] == "httponly_cookie"
        assert adm_body["user"]["username"] == "demo_admin"
        assert adm_body["user"]["role"] == "ADMIN"
        assert d_admin_tc.get("/api/admin/users").status_code == 200
        assert d_admin_tc.get("/api/dashboard").json()["audit_logs_restricted"] is False

        v_res = v_tc.post("/api/auth/demo-login", json={"role": "VIEWER"})
        assert v_res.status_code == 200
        v_body = v_res.json()
        assert "access_token" not in v_body
        assert "password_hash" not in json.dumps(v_body)
        assert v_body["token_type"] == "httponly_cookie"
        assert v_body["user"]["role"] == "VIEWER"
        assert "caregrid_session=" in v_res.headers.get("set-cookie", "")
        assert "httponly" in v_res.headers.get("set-cookie", "").lower()
        assert v_tc.get("/api/auth/me").json()["role"] == "VIEWER"
        v_dash = v_tc.get("/api/dashboard").json()
        assert v_dash["audit_logs_restricted"] is True
        assert v_dash["audit_logs"] == []
        assert v_tc.post("/api/proposals/generate", json={}).status_code == 403
        assert v_tc.post("/api/simulation/surge", json={"additional_patients": 3}).status_code == 403

        c_res = c_tc.post("/api/auth/demo-login", json={"role": "COORDINATOR"})
        assert c_res.status_code == 200
        assert "access_token" not in c_res.json()
        assert c_res.json()["user"]["role"] == "COORDINATOR"
        c_dash = c_tc.get("/api/dashboard").json()
        assert c_dash["audit_logs_restricted"] is True
        assert c_dash["audit_logs"] == []
        assert c_tc.post("/api/agents/analyze", json={"generate_proposals": False}).status_code == 200
        assert c_tc.post(f"/api/proposals/{pending_id}/approve", json={}).status_code == 403
        assert c_tc.get("/api/admin/users").status_code == 403

        a_res = a_tc.post("/api/auth/demo-login", json={"role": "APPROVER"})
        assert a_res.status_code == 200
        assert "access_token" not in a_res.json()
        assert a_res.json()["user"]["role"] == "APPROVER"
        a_dash = a_tc.get("/api/dashboard").json()
        assert a_dash["audit_logs_restricted"] is False
        assert len(a_dash["audit_logs"]) > 0
        assert a_tc.post(f"/api/proposals/{pending_id}/reject", json={"note": "Demo approver test"}).status_code == 200
        assert a_tc.post("/api/agents/analyze", json={"generate_proposals": False}).status_code == 403
        assert a_tc.get("/api/admin/users").status_code == 403

        # Logout revokes cookie session
        assert v_tc.post("/api/auth/logout").status_code == 200
        assert v_tc.get("/api/auth/me").status_code == 401

        # 6. Disabling demo accounts revokes all 4 demo_ sessions and blocks future demo logins (leaving admin_demo active)
        with get_connection(db_file) as conn:
            disabled = disable_demo_accounts(conn)
            assert disabled["disabled_users"] == 4
            assert disabled["revoked_sessions"] >= 3

        assert d_admin_tc.get("/api/auth/me").status_code == 401
        assert c_tc.get("/api/auth/me").status_code == 401
        assert a_tc.get("/api/auth/me").status_code == 401
        with TestClient(app) as blocked_tc:
            assert blocked_tc.post("/api/auth/demo-login", json={"role": "ADMIN"}).status_code == 403
            assert blocked_tc.post("/api/auth/demo-login", json={"role": "COORDINATOR"}).status_code == 403

    # 7. Non-synthetic record blocks demo_admin / demo login via assert_demo_mode_safe
    with get_connection(db_file) as conn:
        provision_demo_accounts(conn)
        conn.execute(
            "INSERT INTO units (id, name, total_beds, compatible_acuity_min, compatible_acuity_max, is_emergency, hospital_id, data_source) "
            "VALUES ('REAL-U', 'Real Unit', 2, 1, 5, 0, ?, 'AUTHORIZED_HOSPITAL')",
            (DEFAULT_DEMO_HOSPITAL_ID,),
        )
        conn.commit()
    with TestClient(app) as unsafe_tc:
        assert unsafe_tc.post("/api/auth/demo-login", json={"role": "ADMIN"}).status_code == 403

    # 8. Normal password-based ADMIN login still works untouched
    with TestClient(app) as pwd_tc:
        ok_login = pwd_tc.post(
            "/api/auth/login",
            json={"username": "admin_demo", "password": TEST_USER_PASSWORD},
        )
        assert ok_login.status_code == 200
        assert ok_login.json()["user"]["role"] == "ADMIN"


def test_queue_ready_discharges_endpoint_and_rbac(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db_file = Path(os.environ["CAREGRID_DB_PATH"])
    with get_connection(db_file) as conn:
        create_user(conn, username="q_viewer", display_name="Queue Viewer", role="VIEWER", password=TEST_USER_PASSWORD)
        create_user(conn, username="q_coord", display_name="Queue Coord", role="COORDINATOR", password=TEST_USER_PASSWORD)
        create_user(conn, username="q_approver", display_name="Queue Approver", role="APPROVER", password=TEST_USER_PASSWORD)

    monkeypatch.setenv("CAREGRID_DEMO_MODE", "1")
    with TestClient(app) as anon_tc, TestClient(app) as view_tc, TestClient(app) as coord_tc, TestClient(app) as app_tc:
        assert anon_tc.post("/api/discharges/queue-ready").status_code == 401
        view_tc.headers.update(_login_headers(view_tc, "q_viewer"))
        coord_tc.headers.update(_login_headers(coord_tc, "q_coord"))
        app_tc.headers.update(_login_headers(app_tc, "q_approver"))

        assert view_tc.post("/api/discharges/queue-ready").status_code == 403
        assert app_tc.post("/api/discharges/queue-ready").status_code == 403

        first = coord_tc.post("/api/discharges/queue-ready")
        assert first.status_code == 200
        first_body = first.json()
        assert len(first_body["queued"]) >= 1
        assert len(first_body["skipped"]) >= 1
        assert len(first_body["unresolved_barrier"]) >= 1
        assert first_body["already_queued"] == []
        assert first_body["failed"] == []
        queued_barrier_ids = {item["barrier_id"] for item in first_body["queued"]}
        assert all(item["proposal_id"] and item["category"] == "queued" for item in first_body["queued"])
        assert all(item["outcome"] == "skipped" and item["reason"] for item in first_body["skipped"])

        # Barriers stay ready_for_review until approved by APPROVER/ADMIN (no auto-discharge)
        for b in first_body["dashboard"]["discharge_barriers"]:
            if b["id"] in queued_barrier_ids:
                assert b["status"] == "ready_for_review"

        # Second click prevents duplicate queue entries and categorizes them as already_queued
        second = coord_tc.post("/api/discharges/queue-ready")
        assert second.status_code == 200
        second_body = second.json()
        assert second_body["queued"] == []
        assert {item["barrier_id"] for item in second_body["already_queued"]} == queued_barrier_ids
        for item in second_body["skipped"]:
            if item["barrier_id"] in queued_barrier_ids:
                assert item["category"] == "already_queued"
                assert "already queued" in item["reason"].lower()

        # Audit log records discharges_queued
        admin_logs = client.get("/api/dashboard").json()["audit_logs"]
        assert any(log["event_type"] == "discharges_queued" for log in admin_logs)


def test_decided_proposal_exposes_reviewer_role_and_audit_only_to_authorized_roles(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db_file = Path(os.environ["CAREGRID_DB_PATH"])
    with get_connection(db_file) as conn:
        create_user(conn, username="rev_approver", display_name="Reviewer One", role="APPROVER", password=TEST_USER_PASSWORD)
        create_user(conn, username="rev_coord", display_name="Coord One", role="COORDINATOR", password=TEST_USER_PASSWORD)

    gen = client.post("/api/proposals/generate", json={"generate_proposals": True}).json()
    pending_prop = next(p for p in gen["proposals"] if p["status"] == "pending")

    with TestClient(app) as app_tc, TestClient(app) as coord_tc:
        app_tc.headers.update(_login_headers(app_tc, "rev_approver"))
        coord_tc.headers.update(_login_headers(coord_tc, "rev_coord"))

        decided = app_tc.post(f"/api/proposals/{pending_prop['id']}/reject", json={"note": "Hold for surge"}).json()
        app_prop = next(p for p in decided["proposals"] if p["id"] == pending_prop["id"])
        assert app_prop["status"] == "rejected"
        assert app_prop["reviewer_role"] == "APPROVER"
        assert app_prop["audit_event_id"] is not None
        assert "Rejected" in (app_prop["audit_summary"] or "")

        # Coordinator cannot receive audit record details
        coord_dash = coord_tc.get("/api/dashboard").json()
        coord_prop = next(p for p in coord_dash["proposals"] if p["id"] == pending_prop["id"])
        assert coord_prop["audit_event_id"] is None
        assert coord_prop["audit_summary"] is None

    # Public anonymous visitor sees masked operator label and zero audit/role details
    monkeypatch.setenv("CAREGRID_DEMO_MODE", "1")
    with TestClient(app) as anon_tc:
        anon_res = anon_tc.get("/api/dashboard")
        assert anon_res.status_code == 200
        anon_dash = anon_res.json()
        anon_prop = next(p for p in anon_dash["proposals"] if p["id"] == pending_prop["id"])
        assert anon_prop["decided_by"] == "Authorized Operator"
        assert anon_prop["reviewer_role"] is None
        assert anon_prop["audit_event_id"] is None
        assert anon_prop["audit_summary"] is None


def test_agent_workflow_failure_is_persisted_and_never_marked_successful(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import backend.agents as agents_mod

    def _boom(_state: dict) -> dict:
        raise RuntimeError("Simulated bed_manager failure")

    monkeypatch.setattr(agents_mod, "_bed_manager_node", _boom)

    res = client.post("/api/proposals/generate", json={"generate_proposals": True, "actor": "Tester"})
    assert res.status_code == 500
    assert "bed_manager" in res.json()["detail"]
    assert "Simulated bed_manager failure" in res.json()["detail"]

    dash = client.get("/api/dashboard").json()
    assert dash["proposals"] == []
    run = dash["latest_agent_run"]
    assert run["status"] == "failed"
    assert run["failed_agent"] == "bed_manager"
    assert "Simulated bed_manager failure" in run["failure_reason"]
    by_name = {a["agent_name"]: a for a in run["agents"]}
    assert by_name["triage_support"]["status"] == "completed"
    assert by_name["bed_manager"]["status"] == "failed"
    assert by_name["staff_allocation"]["status"] == "skipped"
    assert by_name["discharge_coordinator"]["status"] == "skipped"
    assert by_name["surge_monitor"]["status"] == "skipped"
    assert any(log["event_type"] == "agent_analysis_failed" and log["outcome"] == "FAILED" for log in dash["audit_logs"])


def test_session_cookie_secure_flag_follows_https_headers(client: TestClient) -> None:
    with TestClient(app) as tc:
        http_login = tc.post(
            "/api/auth/login",
            json={"username": "admin_demo", "password": TEST_USER_PASSWORD},
        )
        assert http_login.status_code == 200
        http_cookie = http_login.headers.get("set-cookie", "")
        assert "caregrid_session=" in http_cookie
        assert "httponly" in http_cookie.lower()
        assert "secure" not in http_cookie.lower()

        https_login = tc.post(
            "/api/auth/login",
            json={"username": "admin_demo", "password": TEST_USER_PASSWORD},
            headers={"X-Forwarded-Proto": "https"},
        )
        assert https_login.status_code == 200
        https_cookie = https_login.headers.get("set-cookie", "")
        assert "caregrid_session=" in https_cookie
        assert "httponly" in https_cookie.lower()
        assert "secure" in https_cookie.lower()

        https_logout = tc.post(
            "/api/auth/logout",
            headers={
                "Authorization": f"Bearer {https_login.json()['access_token']}",
                "X-Forwarded-Proto": "https",
            },
        )
        assert https_logout.status_code == 200
        assert "secure" in https_logout.headers.get("set-cookie", "").lower()


