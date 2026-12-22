"""Seeded synthetic demo scenario for CareGrid (strictly non-identifying operational records)."""

from __future__ import annotations

import sqlite3

from backend.db import append_audit_log, init_schema, utc_now_iso
from backend.migrations import DEFAULT_DEMO_HOSPITAL_ID, DEFAULT_DEMO_HOSPITAL_NAME

UNITS_SEED = [
    ("ED", "Emergency Department", 5, 1, 5, 1),
    ("ICU", "Intensive Care Unit", 6, 1, 2, 0),
    ("STEP_DOWN", "Step-Down Unit", 5, 2, 3, 0),
    ("TELEMETRY", "Telemetry Unit", 6, 2, 4, 0),
    ("MED_SURG", "Medical-Surgical Unit", 8, 3, 5, 0),
]

# 30 beds total: 5 ED, 6 ICU, 5 STEP_DOWN, 6 TELEMETRY, 8 MED_SURG
BEDS_SEED = [
    # ED (5 beds: 3 occupied, 2 available)
    ("ED-01", "ED Bay 01", "ED", "occupied", "OCC-101", "Synthetic ED hold awaiting transfer"),
    ("ED-02", "ED Bay 02", "ED", "occupied", "OCC-102", "Synthetic ED observation"),
    ("ED-03", "ED Bay 03", "ED", "occupied", "OCC-103", "Synthetic ED intake"),
    ("ED-04", "ED Bay 04", "ED", "available", None, "Ready for placement"),
    ("ED-05", "ED Bay 05", "ED", "available", None, "Ready for placement"),
    # ICU (6 beds: 4 occupied, 1 available, 1 cleaning)
    ("ICU-01", "ICU Bed 01", "ICU", "occupied", "OCC-201", "Synthetic occupied — discharge barrier ready for review"),
    ("ICU-02", "ICU Bed 02", "ICU", "occupied", "OCC-202", "Synthetic occupied ICU bay"),
    ("ICU-03", "ICU Bed 03", "ICU", "occupied", "OCC-203", "Synthetic occupied ICU bay"),
    ("ICU-04", "ICU Bed 04", "ICU", "occupied", "OCC-204", "Synthetic occupied ICU bay"),
    ("ICU-05", "ICU Bed 05", "ICU", "available", None, "Ready for critical tier placement"),
    ("ICU-06", "ICU Bed 06", "ICU", "cleaning", None, "Environmental turnover in progress"),
    # STEP_DOWN (5 beds: 3 occupied, 2 available)
    ("SD-01", "Step-Down 01", "STEP_DOWN", "occupied", "OCC-301", "Synthetic occupied — rehab coordination active"),
    ("SD-02", "Step-Down 02", "STEP_DOWN", "occupied", "OCC-302", "Synthetic occupied bay"),
    ("SD-03", "Step-Down 03", "STEP_DOWN", "occupied", "OCC-303", "Synthetic occupied bay"),
    ("SD-04", "Step-Down 04", "STEP_DOWN", "available", None, "Ready for placement"),
    ("SD-05", "Step-Down 05", "STEP_DOWN", "available", None, "Ready for placement"),
    # TELEMETRY (6 beds: 4 occupied, 2 available)
    ("TEL-01", "Telemetry 01", "TELEMETRY", "occupied", "OCC-401", "Synthetic occupied bay"),
    ("TEL-02", "Telemetry 02", "TELEMETRY", "occupied", "OCC-402", "Synthetic occupied — equipment barrier active"),
    ("TEL-03", "Telemetry 03", "TELEMETRY", "occupied", "OCC-403", "Synthetic occupied bay"),
    ("TEL-04", "Telemetry 04", "TELEMETRY", "occupied", "OCC-404", "Synthetic occupied bay"),
    ("TEL-05", "Telemetry 05", "TELEMETRY", "available", None, "Ready for placement"),
    ("TEL-06", "Telemetry 06", "TELEMETRY", "available", None, "Ready for placement"),
    # MED_SURG (8 beds: 5 occupied, 2 available, 1 blocked)
    ("MS-01", "Med-Surg 01", "MED_SURG", "occupied", "OCC-501", "Synthetic occupied bay"),
    ("MS-02", "Med-Surg 02", "MED_SURG", "occupied", "OCC-502", "Synthetic occupied — transport ready for review"),
    ("MS-03", "Med-Surg 03", "MED_SURG", "occupied", "OCC-503", "Synthetic occupied bay"),
    ("MS-04", "Med-Surg 04", "MED_SURG", "occupied", "OCC-504", "Synthetic occupied bay"),
    ("MS-05", "Med-Surg 05", "MED_SURG", "occupied", "OCC-505", "Synthetic occupied bay"),
    ("MS-06", "Med-Surg 06", "MED_SURG", "available", None, "Ready for placement"),
    ("MS-07", "Med-Surg 07", "MED_SURG", "available", None, "Ready for placement"),
    ("MS-08", "Med-Surg 08", "MED_SURG", "blocked", None, "Facilities maintenance hold"),
]

# 8 doctors + 15 nurses across units
STAFF_SEED = [
    # 8 Doctors
    ("DOC-ED-1", "Dr. ED-Alpha (Demo)", "doctor", "ED", 1, 2, 4, "Day Shift A"),
    ("DOC-ED-2", "Dr. ED-Beta (Demo)", "doctor", "ED", 1, 1, 4, "Day Shift A"),
    ("DOC-ICU-1", "Dr. ICU-Alpha (Demo)", "doctor", "ICU", 1, 2, 4, "Day Shift A"),
    ("DOC-ICU-2", "Dr. ICU-Beta (Demo)", "doctor", "ICU", 0, 0, 3, "Off-Shift"),
    ("DOC-SD-1", "Dr. SD-Alpha (Demo)", "doctor", "STEP_DOWN", 1, 2, 4, "Day Shift A"),
    ("DOC-TEL-1", "Dr. TEL-Alpha (Demo)", "doctor", "TELEMETRY", 1, 2, 4, "Day Shift A"),
    ("DOC-MS-1", "Dr. MS-Alpha (Demo)", "doctor", "MED_SURG", 1, 3, 5, "Day Shift A"),
    ("DOC-MS-2", "Dr. MS-Beta (Demo)", "doctor", "MED_SURG", 1, 2, 5, "Day Shift A"),
    # 15 Nurses
    ("RN-ED-1", "RN ED-01 (Demo)", "nurse", "ED", 1, 2, 4, "Day Shift A"),
    ("RN-ED-2", "RN ED-02 (Demo)", "nurse", "ED", 1, 2, 4, "Day Shift A"),
    ("RN-ED-3", "RN ED-03 (Demo)", "nurse", "ED", 1, 1, 4, "Day Shift A"),
    ("RN-ICU-1", "RN ICU-01 (Demo)", "nurse", "ICU", 1, 1, 3, "Day Shift A"),
    ("RN-ICU-2", "RN ICU-02 (Demo)", "nurse", "ICU", 1, 1, 3, "Day Shift A"),
    ("RN-ICU-3", "RN ICU-03 (Demo)", "nurse", "ICU", 0, 0, 2, "Off-Shift"),
    ("RN-SD-1", "RN SD-01 (Demo)", "nurse", "STEP_DOWN", 1, 1, 3, "Day Shift A"),
    ("RN-SD-2", "RN SD-02 (Demo)", "nurse", "STEP_DOWN", 1, 2, 3, "Day Shift A"),
    ("RN-SD-3", "RN SD-03 (Demo)", "nurse", "STEP_DOWN", 1, 1, 3, "Day Shift A"),
    ("RN-TEL-1", "RN TEL-01 (Demo)", "nurse", "TELEMETRY", 1, 2, 3, "Day Shift A"),
    ("RN-TEL-2", "RN TEL-02 (Demo)", "nurse", "TELEMETRY", 1, 1, 3, "Day Shift A"),
    ("RN-TEL-3", "RN TEL-03 (Demo)", "nurse", "TELEMETRY", 1, 1, 3, "Day Shift A"),
    ("RN-MS-1", "RN MS-01 (Demo)", "nurse", "MED_SURG", 1, 2, 4, "Day Shift A"),
    ("RN-MS-2", "RN MS-02 (Demo)", "nurse", "MED_SURG", 1, 2, 4, "Day Shift A"),
    ("RN-MS-3", "RN MS-03 (Demo)", "nurse", "MED_SURG", 1, 1, 4, "Day Shift A"),
]

# 12 incoming patients with varied synthetic acuity and wait times
PATIENTS_SEED = [
    ("PT-101", "SYN-PT-101", 1, 28, "ED", "EMS Arrival", "waiting", None, None, None, "Synthetic Priority Tier 1 intake — ED bay needed"),
    ("PT-102", "SYN-PT-102", 2, 44, "ED", "Walk-In", "waiting", None, None, None, "Synthetic Priority Tier 2 intake — ED bay needed"),
    ("PT-103", "SYN-PT-103", 4, 71, "ED", "Walk-In", "waiting", None, None, None, "Synthetic Priority Tier 4 intake — ED bay queue"),
    ("PT-104", "SYN-PT-104", 1, 36, "ICU", "ED Transfer", "waiting", None, None, None, "Synthetic Priority Tier 1 ICU capacity request"),
    ("PT-105", "SYN-PT-105", 2, 58, "ICU", "Inter-Facility Transfer", "waiting", None, None, None, "Synthetic Priority Tier 2 ICU transfer queue"),
    ("PT-106", "SYN-PT-106", 2, 49, "STEP_DOWN", "ED Transfer", "waiting", None, None, None, "Synthetic Priority Tier 2 step-down placement"),
    ("PT-107", "SYN-PT-107", 3, 82, "STEP_DOWN", "Post-Op Transfer", "waiting", None, None, None, "Synthetic Priority Tier 3 step-down placement"),
    ("PT-108", "SYN-PT-108", 3, 39, "TELEMETRY", "ED Transfer", "waiting", None, None, None, "Synthetic Priority Tier 3 telemetry placement"),
    ("PT-109", "SYN-PT-109", 3, 94, "TELEMETRY", "Direct Admit", "waiting", None, None, None, "Synthetic Priority Tier 3 telemetry queue"),
    ("PT-110", "SYN-PT-110", 3, 52, "MED_SURG", "ED Transfer", "waiting", None, None, None, "Synthetic Priority Tier 3 med-surg bed request"),
    ("PT-111", "SYN-PT-111", 4, 105, "MED_SURG", "Post-Op Transfer", "waiting", None, None, None, "Synthetic Priority Tier 4 med-surg queue"),
    ("PT-112", "SYN-PT-112", 5, 118, "MED_SURG", "Direct Admit", "waiting", None, None, None, "Synthetic Priority Tier 5 med-surg queue"),
]

# Synthetic discharge barriers (2 ready_for_review, 2 active)
BARRIERS_SEED = [
    (
        "DB-01",
        "ICU-01",
        "ICU",
        "OCC-201",
        "Step-Down Transfer Readiness",
        "Synthetic bed-turnover workflow complete; receiving unit paperwork confirmed. Ready for operator review to clear ICU-01.",
        "ready_for_review",
        1,
    ),
    (
        "DB-02",
        "MS-02",
        "MED_SURG",
        "OCC-502",
        "Non-Emergency Transport Window",
        "Synthetic discharge transport pickup confirmed for current shift. Ready for operator review to clear MS-02.",
        "ready_for_review",
        1,
    ),
    (
        "DB-03",
        "TEL-02",
        "TELEMETRY",
        "OCC-402",
        "Home Equipment Logistics",
        "Awaiting synthetic durable equipment delivery confirmation window before review.",
        "active",
        0,
    ),
    (
        "DB-04",
        "SD-01",
        "STEP_DOWN",
        "OCC-301",
        "Post-Acute Facility Slot",
        "Awaiting synthetic receiving facility intake slot confirmation.",
        "active",
        0,
    ),
]


def ensure_seeded(conn: sqlite3.Connection) -> None:
    has_units = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='units'"
    ).fetchone()
    if has_units is None:
        init_schema(conn)
        reset_demo_data(conn, actor="System Bootstrap", log_event=True, event_type="system_seed")
        return
    count = conn.execute("SELECT COUNT(*) FROM units").fetchone()[0]
    if count == 0:
        init_schema(conn)
        reset_demo_data(conn, actor="System Bootstrap", log_event=True, event_type="system_seed")


def reset_demo_data(
    conn: sqlite3.Connection,
    *,
    actor: str = "Shift Operations Lead",
    user_id: str | None = None,
    hospital_id: str = DEFAULT_DEMO_HOSPITAL_ID,
    log_event: bool = True,
    event_type: str = "demo_reset",
    demo_mode: bool = False,
) -> None:
    init_schema(conn)
    now = utc_now_iso()
    with conn:
        conn.execute(
            """
            INSERT OR IGNORE INTO hospitals (id, name, data_source, is_active, created_at)
            VALUES (?, ?, 'SYNTHETIC_DEMO', 1, ?)
            """,
            (hospital_id, DEFAULT_DEMO_HOSPITAL_NAME, now),
        )

        # Delete ONLY eligible synthetic demonstration records for this hospital; preserve AUTHORIZED_HOSPITAL & REAL_PUBLIC
        for tbl in (
            "proposals",
            "discharge_barriers",
            "patients",
            "staff",
            "beds",
            "units",
            "agent_runs",
        ):
            conn.execute(
                f"DELETE FROM {tbl} WHERE hospital_id = ? AND data_source = 'SYNTHETIC_DEMO'",
                (hospital_id,),
            )

        conn.executemany(
            """
            INSERT INTO units (
                id, name, total_beds, compatible_acuity_min, compatible_acuity_max, is_emergency,
                hospital_id, data_source
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, 'SYNTHETIC_DEMO')
            """,
            [(*row, hospital_id) for row in UNITS_SEED],
        )
        conn.executemany(
            """
            INSERT INTO beds (
                id, label, unit_id, status, patient_code, notes, hospital_id, data_source
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, 'SYNTHETIC_DEMO')
            """,
            [(*row, hospital_id) for row in BEDS_SEED],
        )
        conn.executemany(
            """
            INSERT INTO staff (
                id, synthetic_name, role, unit_id, active, current_load, max_load, shift_label,
                hospital_id, data_source
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNTHETIC_DEMO')
            """,
            [(*row, hospital_id) for row in STAFF_SEED],
        )
        conn.executemany(
            """
            INSERT INTO patients (
                id, synthetic_code, acuity_level, wait_minutes, target_unit, arrival_type,
                status, assigned_bed_id, assigned_doctor_id, assigned_nurse_id, operational_note,
                hospital_id, data_source
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNTHETIC_DEMO')
            """,
            [(*row, hospital_id) for row in PATIENTS_SEED],
        )
        conn.executemany(
            """
            INSERT INTO discharge_barriers (
                id, bed_id, unit_id, patient_code, barrier_type, summary, status, ready_to_clear, updated_at,
                hospital_id, data_source
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNTHETIC_DEMO')
            """,
            [(*row, now, hospital_id) for row in BARRIERS_SEED],
        )

        if log_event:
            append_audit_log(
                conn,
                event_type=event_type,
                actor=actor,
                user_id=user_id,
                hospital_id=hospital_id,
                action=event_type,
                entity_type="hospital",
                entity_id=hospital_id,
                outcome="SUCCESS",
                summary="Initialized CareGrid synthetic demo scenario (30 beds / 5 ED, 12 arrivals, 8 doctors, 15 nurses).",
                details={
                    "beds": 30,
                    "emergency_beds": 5,
                    "incoming_patients": 12,
                    "doctors": 8,
                    "nurses": 15,
                    "discharge_barriers": len(BARRIERS_SEED),
                    "preserved_non_synthetic": True,
                    **({"demo_mode": True} if demo_mode else {}),
                },
            )
