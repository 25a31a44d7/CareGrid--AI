"""Additive, reversible SQLite migrations for CareGrid Phase A (Auth, RBAC, Provenance, Audit)."""

from __future__ import annotations

import sqlite3
from datetime import datetime, timezone

PHASE_A_VERSION = "001_phase_a_auth_provenance_audit"
DEFAULT_DEMO_HOSPITAL_ID = "HOSP-DEMO-01"
DEFAULT_DEMO_HOSPITAL_NAME = "CareGrid Synthetic Demo Hospital"

OPERATIONAL_TABLES = (
    "units",
    "beds",
    "staff",
    "patients",
    "discharge_barriers",
    "proposals",
    "agent_runs",
)


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _table_exists(conn: sqlite3.Connection, table_name: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?",
        (table_name,),
    ).fetchone()
    return row is not None


def _table_columns(conn: sqlite3.Connection, table_name: str) -> set[str]:
    return {r[1] for r in conn.execute(f"PRAGMA table_info({table_name})").fetchall()}


def is_phase_a_applied(conn: sqlite3.Connection) -> bool:
    if not _table_exists(conn, "schema_migrations"):
        return False
    row = conn.execute(
        "SELECT 1 FROM schema_migrations WHERE version = ?",
        (PHASE_A_VERSION,),
    ).fetchone()
    return row is not None


def upgrade_phase_a(conn: sqlite3.Connection) -> bool:
    """Apply Phase A additive schema migration idempotently. Returns True if newly applied."""
    if is_phase_a_applied(conn):
        return False
    now = _utc_now()
    with conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                applied_at TEXT NOT NULL
            )
            """
        )

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS hospitals (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                data_source TEXT NOT NULL CHECK(data_source IN ('SYNTHETIC_DEMO', 'AUTHORIZED_HOSPITAL', 'REAL_PUBLIC')),
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            )
            """
        )

        conn.execute(
            """
            INSERT OR IGNORE INTO hospitals (id, name, data_source, is_active, created_at)
            VALUES (?, ?, 'SYNTHETIC_DEMO', 1, ?)
            """,
            (DEFAULT_DEMO_HOSPITAL_ID, DEFAULT_DEMO_HOSPITAL_NAME, now),
        )

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                username TEXT NOT NULL UNIQUE,
                display_name TEXT NOT NULL,
                role TEXT NOT NULL CHECK(role IN ('ADMIN', 'COORDINATOR', 'APPROVER', 'VIEWER')),
                hospital_id TEXT NOT NULL REFERENCES hospitals(id),
                password_hash TEXT NOT NULL,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            )
            """
        )

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY,
                token_hash TEXT NOT NULL UNIQUE,
                user_id TEXT NOT NULL REFERENCES users(id),
                hospital_id TEXT NOT NULL REFERENCES hospitals(id),
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                revoked_at TEXT
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash)"
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS login_attempts (
                username TEXT PRIMARY KEY,
                failed_count INTEGER NOT NULL DEFAULT 0,
                first_failed_at TEXT,
                last_failed_at TEXT,
                locked_until TEXT
            )
            """
        )

        for tbl in OPERATIONAL_TABLES:
            if not _table_exists(conn, tbl):
                continue
            cols = _table_columns(conn, tbl)
            if "hospital_id" not in cols:
                conn.execute(
                    f"""
                    ALTER TABLE {tbl}
                    ADD COLUMN hospital_id TEXT NOT NULL DEFAULT '{DEFAULT_DEMO_HOSPITAL_ID}'
                    """
                )
            if "data_source" not in cols:
                conn.execute(
                    f"""
                    ALTER TABLE {tbl}
                    ADD COLUMN data_source TEXT NOT NULL DEFAULT 'SYNTHETIC_DEMO'
                    CHECK(data_source IN ('SYNTHETIC_DEMO', 'AUTHORIZED_HOSPITAL', 'REAL_PUBLIC'))
                    """
                )

        if _table_exists(conn, "audit_logs"):
            audit_cols = _table_columns(conn, "audit_logs")
            additions = [
                ("hospital_id", f"TEXT NOT NULL DEFAULT '{DEFAULT_DEMO_HOSPITAL_ID}'"),
                ("user_id", "TEXT"),
                ("action", "TEXT"),
                ("entity_type", "TEXT"),
                ("entity_id", "TEXT"),
                ("outcome", "TEXT NOT NULL DEFAULT 'SUCCESS'"),
            ]
            for col_name, col_def in additions:
                if col_name not in audit_cols:
                    conn.execute(f"ALTER TABLE audit_logs ADD COLUMN {col_name} {col_def}")

            if "action" not in audit_cols:
                conn.execute(
                    """
                    UPDATE audit_logs
                    SET action = COALESCE(action, event_type)
                    WHERE action IS NULL
                    """
                )

            # Protect audit logs against tampering (append-only)
            conn.execute(
                """
                CREATE TRIGGER IF NOT EXISTS audit_logs_prevent_update
                BEFORE UPDATE ON audit_logs
                BEGIN
                    SELECT RAISE(ABORT, 'audit_logs is append-only; updates are prohibited');
                END
                """
            )
            conn.execute(
                """
                CREATE TRIGGER IF NOT EXISTS audit_logs_prevent_delete
                BEFORE DELETE ON audit_logs
                BEGIN
                    SELECT RAISE(ABORT, 'audit_logs is append-only; deletions are prohibited');
                END
                """
            )

        already = is_phase_a_applied(conn)
        if not already:
            conn.execute(
                """
                INSERT INTO schema_migrations (version, name, applied_at)
                VALUES (?, ?, ?)
                """,
                (PHASE_A_VERSION, "Add hospitals, users, sessions, provenance tags, and append-only audit fields", now),
            )
        return not already


def rollback_phase_a(conn: sqlite3.Connection) -> None:
    """Safely roll back Phase A schema additions on a database while preserving original operational rows."""
    conn.execute("PRAGMA foreign_keys = OFF;")
    try:
        with conn:
            conn.execute("DROP TRIGGER IF EXISTS audit_logs_prevent_update")
            conn.execute("DROP TRIGGER IF EXISTS audit_logs_prevent_delete")

            # Rebuild tables cleanly to original pre-Phase-A schema while preserving all data rows
            rebuild_specs = [
                (
                    "units",
                    """
                    CREATE TABLE units__rollback (
                        id TEXT PRIMARY KEY,
                        name TEXT NOT NULL,
                        total_beds INTEGER NOT NULL,
                        compatible_acuity_min INTEGER NOT NULL,
                        compatible_acuity_max INTEGER NOT NULL,
                        is_emergency INTEGER NOT NULL DEFAULT 0
                    )
                    """,
                    "id, name, total_beds, compatible_acuity_min, compatible_acuity_max, is_emergency",
                ),
                (
                    "beds",
                    """
                    CREATE TABLE beds__rollback (
                        id TEXT PRIMARY KEY,
                        label TEXT NOT NULL,
                        unit_id TEXT NOT NULL REFERENCES units(id),
                        status TEXT NOT NULL CHECK(status IN ('available', 'occupied', 'cleaning', 'blocked')),
                        patient_code TEXT,
                        notes TEXT
                    )
                    """,
                    "id, label, unit_id, status, patient_code, notes",
                ),
                (
                    "staff",
                    """
                    CREATE TABLE staff__rollback (
                        id TEXT PRIMARY KEY,
                        synthetic_name TEXT NOT NULL,
                        role TEXT NOT NULL CHECK(role IN ('doctor', 'nurse')),
                        unit_id TEXT NOT NULL REFERENCES units(id),
                        active INTEGER NOT NULL DEFAULT 1,
                        current_load INTEGER NOT NULL DEFAULT 0,
                        max_load INTEGER NOT NULL DEFAULT 3,
                        shift_label TEXT NOT NULL
                    )
                    """,
                    "id, synthetic_name, role, unit_id, active, current_load, max_load, shift_label",
                ),
                (
                    "patients",
                    """
                    CREATE TABLE patients__rollback (
                        id TEXT PRIMARY KEY,
                        synthetic_code TEXT NOT NULL UNIQUE,
                        acuity_level INTEGER NOT NULL CHECK(acuity_level BETWEEN 1 AND 5),
                        wait_minutes INTEGER NOT NULL,
                        target_unit TEXT NOT NULL REFERENCES units(id),
                        arrival_type TEXT NOT NULL,
                        status TEXT NOT NULL CHECK(status IN ('waiting', 'assigned', 'admitted')),
                        assigned_bed_id TEXT REFERENCES beds(id),
                        assigned_doctor_id TEXT REFERENCES staff(id),
                        assigned_nurse_id TEXT REFERENCES staff(id),
                        operational_note TEXT NOT NULL
                    )
                    """,
                    "id, synthetic_code, acuity_level, wait_minutes, target_unit, arrival_type, status, assigned_bed_id, assigned_doctor_id, assigned_nurse_id, operational_note",
                ),
                (
                    "discharge_barriers",
                    """
                    CREATE TABLE discharge_barriers__rollback (
                        id TEXT PRIMARY KEY,
                        bed_id TEXT NOT NULL REFERENCES beds(id),
                        unit_id TEXT NOT NULL REFERENCES units(id),
                        patient_code TEXT NOT NULL,
                        barrier_type TEXT NOT NULL,
                        summary TEXT NOT NULL,
                        status TEXT NOT NULL CHECK(status IN ('active', 'ready_for_review', 'resolved')),
                        ready_to_clear INTEGER NOT NULL DEFAULT 0,
                        updated_at TEXT NOT NULL
                    )
                    """,
                    "id, bed_id, unit_id, patient_code, barrier_type, summary, status, ready_to_clear, updated_at",
                ),
                (
                    "proposals",
                    """
                    CREATE TABLE proposals__rollback (
                        id TEXT PRIMARY KEY,
                        proposal_type TEXT NOT NULL CHECK(proposal_type IN ('placement', 'discharge_clearance')),
                        status TEXT NOT NULL CHECK(status IN ('pending', 'approved', 'rejected', 'invalidated')),
                        patient_id TEXT REFERENCES patients(id),
                        patient_code TEXT,
                        bed_id TEXT REFERENCES beds(id),
                        doctor_id TEXT REFERENCES staff(id),
                        doctor_name TEXT,
                        nurse_id TEXT REFERENCES staff(id),
                        nurse_name TEXT,
                        barrier_id TEXT REFERENCES discharge_barriers(id),
                        target_unit TEXT NOT NULL,
                        priority_score REAL NOT NULL DEFAULT 0,
                        rationale TEXT NOT NULL,
                        agent_source TEXT NOT NULL,
                        constraints_checked_json TEXT NOT NULL,
                        created_at TEXT NOT NULL,
                        decided_at TEXT,
                        decided_by TEXT,
                        decision_note TEXT
                    )
                    """,
                    "id, proposal_type, status, patient_id, patient_code, bed_id, doctor_id, doctor_name, nurse_id, nurse_name, barrier_id, target_unit, priority_score, rationale, agent_source, constraints_checked_json, created_at, decided_at, decided_by, decision_note",
                ),
                (
                    "agent_runs",
                    """
                    CREATE TABLE agent_runs__rollback (
                        run_id TEXT PRIMARY KEY,
                        timestamp TEXT NOT NULL,
                        orchestration_mode TEXT NOT NULL,
                        optimizer_mode TEXT NOT NULL,
                        llm_mode TEXT NOT NULL,
                        llm_summary TEXT,
                        agents_json TEXT NOT NULL,
                        alerts_json TEXT NOT NULL
                    )
                    """,
                    "run_id, timestamp, orchestration_mode, optimizer_mode, llm_mode, llm_summary, agents_json, alerts_json",
                ),
                (
                    "audit_logs",
                    """
                    CREATE TABLE audit_logs__rollback (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        timestamp TEXT NOT NULL,
                        event_type TEXT NOT NULL,
                        actor TEXT NOT NULL,
                        summary TEXT NOT NULL,
                        details_json TEXT NOT NULL
                    )
                    """,
                    "id, timestamp, event_type, actor, summary, details_json",
                ),
            ]

            for tbl_name, create_sql, cols_csv in rebuild_specs:
                if not _table_exists(conn, tbl_name):
                    continue
                conn.execute(f"DROP TABLE IF EXISTS {tbl_name}__rollback")
                conn.execute(create_sql)
                conn.execute(f"INSERT INTO {tbl_name}__rollback ({cols_csv}) SELECT {cols_csv} FROM {tbl_name}")
                conn.execute(f"DROP TABLE {tbl_name}")
                conn.execute(f"ALTER TABLE {tbl_name}__rollback RENAME TO {tbl_name}")

            conn.execute("DROP TABLE IF EXISTS login_attempts")
            conn.execute("DROP TABLE IF EXISTS sessions")
            conn.execute("DROP TABLE IF EXISTS users")
            conn.execute("DROP TABLE IF EXISTS hospitals")
            conn.execute("DELETE FROM schema_migrations WHERE version = ?", (PHASE_A_VERSION,))
            if _table_exists(conn, "schema_migrations"):
                remaining = conn.execute("SELECT COUNT(*) FROM schema_migrations").fetchone()[0]
                if remaining == 0:
                    conn.execute("DROP TABLE schema_migrations")
    finally:
        conn.execute("PRAGMA foreign_keys = ON;")
