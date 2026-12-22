"""Interactive administrator password-rotation procedure for CareGrid."""

from __future__ import annotations

import argparse
import getpass
import sqlite3
import sys
from pathlib import Path
from typing import Any

import httpx

from backend.auth import hash_password
from backend.config import get_db_path
from backend.db import append_audit_log, get_connection, utc_now_iso
from backend.migrations import is_phase_a_applied

MIN_ROTATED_PASSWORD_LENGTH = 12


def rotate_user_password(
    conn: sqlite3.Connection,
    *,
    username: str,
    new_password: str,
) -> dict[str, Any]:
    """Rotate password for an existing active user without creating new accounts or logging secrets."""
    if not is_phase_a_applied(conn):
        raise RuntimeError(
            "Phase A migration must be applied before rotating account passwords."
        )

    clean_username = username.strip().lower()
    if not clean_username:
        raise ValueError("Username is required.")
    if len(new_password) < MIN_ROTATED_PASSWORD_LENGTH:
        raise ValueError(
            f"New password must be at least {MIN_ROTATED_PASSWORD_LENGTH} characters long."
        )

    now = utc_now_iso()
    conn.execute("BEGIN IMMEDIATE")
    try:
        user = conn.execute(
            "SELECT id, username, display_name, role, hospital_id, is_active FROM users WHERE username = ?",
            (clean_username,),
        ).fetchone()
        if user is None:
            conn.rollback()
            raise ValueError(
                f"Account '{clean_username}' not found. Password rotation never creates new accounts."
            )
        if not bool(user["is_active"]):
            conn.rollback()
            raise ValueError(f"Account '{clean_username}' is disabled.")

        pw_hash = hash_password(new_password)
        conn.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            (pw_hash, user["id"]),
        )
        session_cur = conn.execute(
            "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
            (now, user["id"]),
        )
        conn.execute(
            "DELETE FROM login_attempts WHERE username = ?",
            (clean_username,),
        )
        append_audit_log(
            conn,
            event_type="admin_password_rotated" if user["role"] == "ADMIN" else "user_password_rotated",
            actor=user["display_name"],
            user_id=user["id"],
            hospital_id=user["hospital_id"],
            action="rotate_password",
            entity_type="user",
            entity_id=user["id"],
            outcome="SUCCESS",
            summary=(
                f"Password rotated for {user['role']} account {user['id']}; "
                f"revoked {session_cur.rowcount} active session(s)."
            ),
            details={
                "user_id": user["id"],
                "role": user["role"],
                "revoked_sessions": session_cur.rowcount,
            },
        )
        conn.commit()
    except Exception:
        if conn.in_transaction:
            conn.rollback()
        raise

    return {
        "id": user["id"],
        "username": user["username"],
        "display_name": user["display_name"],
        "role": user["role"],
        "hospital_id": user["hospital_id"],
        "revoked_sessions": session_cur.rowcount,
    }


def verify_live_auth_cycle(
    base_url: str,
    *,
    username: str,
    password: str,
    transport: httpx.BaseTransport | None = None,
) -> dict[str, Any]:
    """Verify login, /api/auth/me, /api/dashboard, logout, and post-logout 401 without logging secrets."""
    clean_url = base_url.rstrip("/")
    client_kwargs: dict[str, Any] = {"base_url": clean_url, "timeout": 10.0}
    if transport is not None:
        client_kwargs["transport"] = transport

    with httpx.Client(**client_kwargs) as client:
        login_res = client.post(
            "/api/auth/login",
            json={"username": username, "password": password},
        )
        if login_res.status_code != 200:
            raise RuntimeError(f"Login verification failed (HTTP {login_res.status_code}).")
        token = login_res.json().get("access_token", "")
        if not token:
            raise RuntimeError("Login succeeded without returning an access_token.")

        headers = {"Authorization": f"Bearer {token}"}
        me_res = client.get("/api/auth/me", headers=headers)
        if me_res.status_code != 200:
            raise RuntimeError(f"/api/auth/me verification failed (HTTP {me_res.status_code}).")
        me_body = me_res.json()

        dash_res = client.get("/api/dashboard", headers=headers)
        if dash_res.status_code != 200:
            raise RuntimeError(f"/api/dashboard verification failed (HTTP {dash_res.status_code}).")
        summary = dash_res.json().get("summary", {})

        logout_res = client.post("/api/auth/logout", headers=headers)
        if logout_res.status_code != 200:
            raise RuntimeError(f"/api/auth/logout verification failed (HTTP {logout_res.status_code}).")

        after_res = client.get("/api/auth/me", headers=headers)
        if after_res.status_code != 401:
            raise RuntimeError(
                f"Expected 401 on /api/auth/me after logout, got HTTP {after_res.status_code}."
            )

    return {
        "login_status": login_res.status_code,
        "me_status": me_res.status_code,
        "me_username": me_body.get("username"),
        "me_role": me_body.get("role"),
        "dashboard_status": dash_res.status_code,
        "total_beds": summary.get("total_beds"),
        "logout_status": logout_res.status_code,
        "post_logout_me_status": after_res.status_code,
    }


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Interactively rotate password for an existing CareGrid account."
    )
    parser.add_argument(
        "--db-path",
        type=Path,
        default=None,
        help="Path to the migrated SQLite database (defaults to CAREGRID_DB_PATH).",
    )
    parser.add_argument(
        "--username",
        default="caregrid_admin",
        help="Existing username whose password will be rotated (default: caregrid_admin).",
    )
    parser.add_argument(
        "--verify-url",
        default=None,
        help="Optional running CareGrid API base URL (e.g. http://127.0.0.1:8000) to verify login/me/dashboard/logout.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _build_parser().parse_args(argv)
    db_path = args.db_path or get_db_path()
    if not db_path.exists():
        print(f"Error: database file not found at {db_path}", file=sys.stderr)
        return 1

    new_password = getpass.getpass(
        f"Enter new password for '{args.username}' (min {MIN_ROTATED_PASSWORD_LENGTH} chars): "
    )
    confirm = getpass.getpass("Confirm new password: ")
    if new_password != confirm:
        print("Error: passwords do not match.", file=sys.stderr)
        return 1

    with get_connection(db_path) as conn:
        try:
            rotated = rotate_user_password(
                conn,
                username=args.username,
                new_password=new_password,
            )
        except Exception as exc:
            print(f"Password rotation failed: {exc}", file=sys.stderr)
            return 1

    print(
        f"Rotated password for user_id={rotated['id']} ({rotated['username']}, role={rotated['role']}); "
        f"revoked_sessions={rotated['revoked_sessions']}."
    )

    if args.verify_url:
        try:
            summary = verify_live_auth_cycle(
                args.verify_url,
                username=rotated["username"],
                password=new_password,
            )
        except Exception as exc:
            print(f"Live auth verification failed: {exc}", file=sys.stderr)
            return 1
        print(
            "Verified auth cycle: "
            f"login={summary['login_status']}, "
            f"me={summary['me_status']} ({summary['me_username']}/{summary['me_role']}), "
            f"dashboard={summary['dashboard_status']} (beds={summary['total_beds']}), "
            f"logout={summary['logout_status']}, "
            f"post_logout_me={summary['post_logout_me_status']}."
        )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
