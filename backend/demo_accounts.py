"""Explicit provisioning and deactivation utility for local synthetic hackathon demo accounts."""

from __future__ import annotations

import argparse
import json
import secrets
import sqlite3
import sys
from pathlib import Path

from backend.auth import (
    DEMO_LOGIN_ROLES,
    DEMO_USERNAMES,
    REAL_ADMIN_USERNAMES,
    create_user,
    hash_password,
    is_demo_account_username,
)
from backend.config import get_db_path, get_session_secret
from backend.db import append_audit_log, get_connection, utc_now_iso
from backend.migrations import DEFAULT_DEMO_HOSPITAL_ID, is_phase_a_applied

DEMO_DISPLAY_NAMES: dict[str, str] = {
    "ADMIN": "Demo Hospital Administrator (Demo)",
    "APPROVER": "Demo Operations Approver (Demo)",
    "COORDINATOR": "Demo Shift Coordinator (Demo)",
    "VIEWER": "Demo Operations Viewer (Demo)",
}


def provision_demo_accounts(
    conn: sqlite3.Connection,
    *,
    hospital_id: str = DEFAULT_DEMO_HOSPITAL_ID,
    actor: str = "demo_accounts_cli",
) -> list[dict[str, object]]:
    """Idempotently provision or re-enable synthetic demo accounts while never touching real admin accounts."""
    if not is_phase_a_applied(conn):
        raise RuntimeError("Phase A schema migration must be applied before provisioning demo accounts.")

    hosp = conn.execute(
        "SELECT id, data_source, is_active FROM hospitals WHERE id = ?",
        (hospital_id,),
    ).fetchone()
    if hosp is None or not bool(hosp["is_active"]) or hosp["data_source"] != "SYNTHETIC_DEMO":
        raise RuntimeError(
            f"Demo account provisioning requires active SYNTHETIC_DEMO hospital '{hospital_id}'."
        )

    results: list[dict[str, object]] = []
    for role in DEMO_LOGIN_ROLES:
        username = DEMO_USERNAMES[role]
        if username in REAL_ADMIN_USERNAMES or not is_demo_account_username(username):
            raise RuntimeError(f"Refusing to provision protected username '{username}'.")
        display_name = DEMO_DISPLAY_NAMES[role]
        existing = conn.execute(
            "SELECT id, role, hospital_id, is_active FROM users WHERE username = ?",
            (username,),
        ).fetchone()

        if existing is not None:
            if existing["role"] != role or existing["hospital_id"] != hospital_id:
                raise RuntimeError(
                    f"Refusing to modify conflicting user '{username}' (role={existing['role']}, hospital={existing['hospital_id']})."
                )
            if not bool(existing["is_active"]):
                rotated_hash = hash_password(secrets.token_urlsafe(32))
                with conn:
                    conn.execute(
                        "UPDATE users SET is_active = 1, password_hash = ? WHERE id = ?",
                        (rotated_hash, existing["id"]),
                    )
                    append_audit_log(
                        conn,
                        event_type="demo_account_enabled",
                        actor=actor,
                        hospital_id=hospital_id,
                        action="enable_demo_account",
                        entity_type="user",
                        entity_id=existing["id"],
                        outcome="SUCCESS",
                        summary=f"Re-enabled synthetic demo account {username} ({role}).",
                        details={"username": username, "role": role, "is_demo_account": True},
                    )
                results.append(
                    {
                        "id": existing["id"],
                        "username": username,
                        "role": role,
                        "status": "enabled",
                        "is_demo_account": True,
                    }
                )
            else:
                results.append(
                    {
                        "id": existing["id"],
                        "username": username,
                        "role": role,
                        "status": "existing",
                        "is_demo_account": True,
                    }
                )
            continue

        # Generate unrecoverable CSPRNG throwaway password in memory only (never stored or returned)
        created = create_user(
            conn,
            username=username,
            display_name=display_name,
            role=role,
            password=secrets.token_urlsafe(32),
            hospital_id=hospital_id,
        )
        append_audit_log(
            conn,
            event_type="demo_account_provisioned",
            actor=actor,
            hospital_id=hospital_id,
            action="provision_demo_account",
            entity_type="user",
            entity_id=created["id"],
            outcome="SUCCESS",
            summary=f"Provisioned local hackathon demo account {username} ({role}).",
            details={"username": username, "role": role, "is_demo_account": True},
            commit=True,
        )
        results.append(
            {
                "id": created["id"],
                "username": username,
                "role": role,
                "status": "created",
                "is_demo_account": True,
            }
        )

    return results


def disable_demo_accounts(
    conn: sqlite3.Connection,
    *,
    hospital_id: str = DEFAULT_DEMO_HOSPITAL_ID,
    actor: str = "demo_accounts_cli",
) -> dict[str, int]:
    """Disable synthetic demo accounts (never real caregrid_admin) and revoke their active sessions."""
    now = utc_now_iso()
    target_usernames = tuple(DEMO_USERNAMES[r] for r in DEMO_LOGIN_ROLES)
    placeholders = ", ".join("?" for _ in target_usernames)
    protected = tuple(REAL_ADMIN_USERNAMES)
    protected_placeholders = ", ".join("?" for _ in protected)
    rows = conn.execute(
        f"""
        SELECT id, username, role
        FROM users
        WHERE hospital_id = ?
          AND username IN ({placeholders})
          AND username NOT IN ({protected_placeholders})
        """,
        (hospital_id, *target_usernames, *protected),
    ).fetchall()
    if not rows:
        return {"disabled_users": 0, "revoked_sessions": 0}

    user_ids = [r["id"] for r in rows]
    uid_placeholders = ", ".join("?" for _ in user_ids)
    with conn:
        u_cur = conn.execute(
            f"UPDATE users SET is_active = 0 WHERE id IN ({uid_placeholders}) AND is_active = 1",
            user_ids,
        )
        s_cur = conn.execute(
            f"UPDATE sessions SET revoked_at = ? WHERE user_id IN ({uid_placeholders}) AND revoked_at IS NULL",
            (now, *user_ids),
        )
        append_audit_log(
            conn,
            event_type="demo_accounts_disabled",
            actor=actor,
            hospital_id=hospital_id,
            action="disable_demo_accounts",
            entity_type="hospital",
            entity_id=hospital_id,
            outcome="SUCCESS",
            summary=f"Disabled {u_cur.rowcount} synthetic demo account(s) and revoked {s_cur.rowcount} session(s).",
            details={"disabled_users": u_cur.rowcount, "revoked_sessions": s_cur.rowcount},
        )
    return {"disabled_users": u_cur.rowcount, "revoked_sessions": s_cur.rowcount}


def get_demo_accounts_status(
    conn: sqlite3.Connection,
    *,
    hospital_id: str = DEFAULT_DEMO_HOSPITAL_ID,
) -> list[dict[str, object]]:
    """Report status of expected demo accounts without exposing credentials or touching real accounts."""
    target_usernames = tuple(DEMO_USERNAMES[r] for r in DEMO_LOGIN_ROLES)
    placeholders = ", ".join("?" for _ in target_usernames)
    rows = conn.execute(
        f"""
        SELECT id, username, display_name, role, is_active
        FROM users
        WHERE hospital_id = ? AND username IN ({placeholders})
        """,
        (hospital_id, *target_usernames),
    ).fetchall()
    by_role = {r["role"]: r for r in rows}
    status_list: list[dict[str, object]] = []
    for role in DEMO_LOGIN_ROLES:
        username = DEMO_USERNAMES[role]
        row = by_role.get(role)
        status_list.append(
            {
                "role": role,
                "username": username,
                "display_name": row["display_name"] if row else DEMO_DISPLAY_NAMES[role],
                "provisioned": row is not None,
                "is_active": bool(row["is_active"]) if row else False,
                "is_demo_account": True,
                "id": row["id"] if row else None,
            }
        )
    return status_list


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Manage CareGrid local synthetic hackathon demo accounts.")
    parser.add_argument(
        "command",
        choices=("provision", "disable", "status"),
        help="Action to run against the configured SQLite database.",
    )
    parser.add_argument("--db", default=None, help="Optional SQLite database path override.")
    args = parser.parse_args(argv)

    get_session_secret()
    db_path = Path(args.db) if args.db else get_db_path()
    with get_connection(db_path) as conn:
        if args.command == "provision":
            out = provision_demo_accounts(conn)
            print(json.dumps({"action": "provision", "accounts": out}, indent=2))
        elif args.command == "disable":
            out = disable_demo_accounts(conn)
            print(json.dumps({"action": "disable", **out}, indent=2))
        else:
            out = get_demo_accounts_status(conn)
            print(json.dumps({"action": "status", "accounts": out}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
