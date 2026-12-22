"""One-time secure CLI bootstrap for the initial CareGrid ADMIN account."""

from __future__ import annotations

import argparse
import getpass
import os
import sqlite3
import sys
import uuid
from pathlib import Path

from backend.auth import hash_password
from backend.config import get_db_path
from backend.db import append_audit_log, get_connection, utc_now_iso
from backend.migrations import DEFAULT_DEMO_HOSPITAL_ID, is_phase_a_applied

MIN_BOOTSTRAP_PASSWORD_LENGTH = 12


class BootstrapAlreadyCompletedError(RuntimeError):
    """Raised when an initial administrator already exists and bootstrap is locked."""


def bootstrap_first_admin(
    conn: sqlite3.Connection,
    *,
    username: str,
    display_name: str,
    password: str,
    hospital_id: str = DEFAULT_DEMO_HOSPITAL_ID,
) -> dict[str, str]:
    """Provision the very first ADMIN user on a migrated database. Refuses once any ADMIN exists."""
    if not is_phase_a_applied(conn):
        raise RuntimeError(
            "Phase A schema migration must be applied before bootstrapping the initial administrator."
        )

    clean_username = username.strip().lower()
    clean_display = display_name.strip()
    if len(clean_username) < 2:
        raise ValueError("Username must be at least 2 characters.")
    if len(clean_display) < 2:
        raise ValueError("Display name must be at least 2 characters.")
    if len(password) < MIN_BOOTSTRAP_PASSWORD_LENGTH:
        raise ValueError(
            f"Initial ADMIN password must be at least {MIN_BOOTSTRAP_PASSWORD_LENGTH} characters long."
        )

    now = utc_now_iso()
    conn.execute("BEGIN IMMEDIATE")
    try:
        existing_admins = conn.execute(
            "SELECT COUNT(*) FROM users WHERE role = 'ADMIN'"
        ).fetchone()[0]
        if existing_admins > 0:
            append_audit_log(
                conn,
                event_type="admin_bootstrap_blocked",
                actor="bootstrap_cli",
                hospital_id=hospital_id,
                action="bootstrap_first_admin",
                entity_type="hospital",
                entity_id=hospital_id,
                outcome="DENIED",
                summary="Rejected admin bootstrap attempt because an ADMIN account already exists.",
            )
            conn.commit()
            raise BootstrapAlreadyCompletedError(
                "Initial administrator already exists; bootstrap is disabled to prevent unauthorized admins."
            )

        hosp = conn.execute(
            "SELECT id, is_active FROM hospitals WHERE id = ?",
            (hospital_id,),
        ).fetchone()
        if hosp is None or not bool(hosp["is_active"]):
            conn.rollback()
            raise ValueError(f"Hospital '{hospital_id}' does not exist or is inactive.")

        uid = f"USR-{uuid.uuid4().hex[:8].upper()}"
        pw_hash = hash_password(password)
        conn.execute(
            """
            INSERT INTO users (id, username, display_name, role, hospital_id, password_hash, is_active, created_at)
            VALUES (?, ?, ?, 'ADMIN', ?, ?, 1, ?)
            """,
            (uid, clean_username, clean_display, hospital_id, pw_hash, now),
        )
        append_audit_log(
            conn,
            event_type="admin_bootstrapped",
            actor=clean_display,
            user_id=uid,
            hospital_id=hospital_id,
            action="bootstrap_first_admin",
            entity_type="user",
            entity_id=uid,
            outcome="SUCCESS",
            summary=f"Initial hospital ADMIN user provisioned for {hospital_id}.",
            details={"hospital_id": hospital_id, "role": "ADMIN"},
        )
        conn.commit()
    except Exception:
        if conn.in_transaction:
            conn.rollback()
        raise

    return {
        "id": uid,
        "username": clean_username,
        "display_name": clean_display,
        "role": "ADMIN",
        "hospital_id": hospital_id,
    }


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Provision the initial CareGrid ADMIN account (one-time use)."
    )
    parser.add_argument(
        "--db-path",
        type=Path,
        default=None,
        help="Path to the migrated SQLite database (defaults to CAREGRID_DB_PATH).",
    )
    parser.add_argument(
        "--hospital-id",
        default=DEFAULT_DEMO_HOSPITAL_ID,
        help=f"Target hospital ID (default: {DEFAULT_DEMO_HOSPITAL_ID}).",
    )
    parser.add_argument(
        "--from-env",
        action="store_true",
        help=(
            "Read CAREGRID_BOOTSTRAP_USERNAME, CAREGRID_BOOTSTRAP_DISPLAY_NAME, "
            "and CAREGRID_BOOTSTRAP_PASSWORD from environment variables."
        ),
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _build_parser().parse_args(argv)
    db_path = args.db_path or get_db_path()
    if not db_path.exists():
        print(f"Error: database file not found at {db_path}", file=sys.stderr)
        return 1

    if args.from_env:
        username = os.getenv("CAREGRID_BOOTSTRAP_USERNAME", "")
        display_name = os.getenv("CAREGRID_BOOTSTRAP_DISPLAY_NAME", "")
        password = os.getenv("CAREGRID_BOOTSTRAP_PASSWORD", "")
    else:
        username = input("Initial ADMIN username: ")
        display_name = input("Initial ADMIN display name: ")
        password = getpass.getpass(
            f"Initial ADMIN password (min {MIN_BOOTSTRAP_PASSWORD_LENGTH} chars): "
        )
        confirm = getpass.getpass("Confirm password: ")
        if password != confirm:
            print("Error: passwords do not match.", file=sys.stderr)
            return 1

    with get_connection(db_path) as conn:
        try:
            created = bootstrap_first_admin(
                conn,
                username=username,
                display_name=display_name,
                password=password,
                hospital_id=args.hospital_id,
            )
        except Exception as exc:
            print(f"Bootstrap failed: {exc}", file=sys.stderr)
            return 1

    print(
        f"Provisioned initial ADMIN user_id={created['id']} hospital_id={created['hospital_id']}."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
