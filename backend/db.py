"""SQLite persistence helpers and schema initialization for CareGrid."""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from backend.config import get_db_path
from backend.migrations import DEFAULT_DEMO_HOSPITAL_ID, upgrade_phase_a


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


@contextmanager
def get_connection(db_path: Path | None = None) -> Iterator[sqlite3.Connection]:
    path = db_path or get_db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), check_same_thread=False, timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    conn.execute("PRAGMA busy_timeout = 15000;")
    try:
        yield conn
    finally:
        conn.close()


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS units (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    total_beds INTEGER NOT NULL,
    compatible_acuity_min INTEGER NOT NULL,
    compatible_acuity_max INTEGER NOT NULL,
    is_emergency INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS beds (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    unit_id TEXT NOT NULL REFERENCES units(id),
    status TEXT NOT NULL CHECK(status IN ('available', 'occupied', 'cleaning', 'blocked')),
    patient_code TEXT,
    notes TEXT
);

CREATE TABLE IF NOT EXISTS staff (
    id TEXT PRIMARY KEY,
    synthetic_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('doctor', 'nurse')),
    unit_id TEXT NOT NULL REFERENCES units(id),
    active INTEGER NOT NULL DEFAULT 1,
    current_load INTEGER NOT NULL DEFAULT 0,
    max_load INTEGER NOT NULL DEFAULT 3,
    shift_label TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS patients (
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
);

CREATE TABLE IF NOT EXISTS discharge_barriers (
    id TEXT PRIMARY KEY,
    bed_id TEXT NOT NULL REFERENCES beds(id),
    unit_id TEXT NOT NULL REFERENCES units(id),
    patient_code TEXT NOT NULL,
    barrier_type TEXT NOT NULL,
    summary TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('active', 'ready_for_review', 'resolved')),
    ready_to_clear INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS proposals (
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
);

CREATE TABLE IF NOT EXISTS agent_runs (
    run_id TEXT PRIMARY KEY,
    timestamp TEXT NOT NULL,
    orchestration_mode TEXT NOT NULL,
    optimizer_mode TEXT NOT NULL,
    llm_mode TEXT NOT NULL,
    llm_summary TEXT,
    agents_json TEXT NOT NULL,
    alerts_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT NOT NULL,
    event_type TEXT NOT NULL,
    actor TEXT NOT NULL,
    summary TEXT NOT NULL,
    details_json TEXT NOT NULL
);
"""


def init_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA_SQL)
    upgrade_phase_a(conn)
    conn.commit()


def append_audit_log(
    conn: sqlite3.Connection,
    *,
    event_type: str,
    actor: str,
    summary: str,
    details: dict[str, Any] | None = None,
    hospital_id: str = DEFAULT_DEMO_HOSPITAL_ID,
    user_id: str | None = None,
    action: str | None = None,
    entity_type: str | None = None,
    entity_id: str | None = None,
    outcome: str = "SUCCESS",
    commit: bool = False,
) -> None:
    cols = {r[1] for r in conn.execute("PRAGMA table_info(audit_logs)").fetchall()}
    if {"hospital_id", "user_id", "action", "entity_type", "entity_id", "outcome"}.issubset(cols):
        conn.execute(
            """
            INSERT INTO audit_logs (
                timestamp, event_type, actor, summary, details_json,
                hospital_id, user_id, action, entity_type, entity_id, outcome
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                utc_now_iso(),
                event_type,
                actor,
                summary,
                json.dumps(details or {}),
                hospital_id,
                user_id,
                action or event_type,
                entity_type,
                entity_id,
                outcome,
            ),
        )
    else:
        conn.execute(
            """
            INSERT INTO audit_logs (timestamp, event_type, actor, summary, details_json)
            VALUES (?, ?, ?, ?, ?)
            """,
            (utc_now_iso(), event_type, actor, summary, json.dumps(details or {})),
        )
    if commit:
        conn.commit()
