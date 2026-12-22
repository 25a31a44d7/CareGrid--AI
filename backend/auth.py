"""Authentication, revocable sessions, and role-based access control for CareGrid."""

from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import sqlite3
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Callable

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from backend.config import (
    VALID_ROLES,
    get_login_lockout_seconds,
    get_login_max_attempts,
    get_session_secret,
    get_session_ttl_minutes,
    is_demo_mode_enabled,
)
from backend.db import append_audit_log, get_connection, utc_now_iso
from backend.migrations import DEFAULT_DEMO_HOSPITAL_ID, OPERATIONAL_TABLES
from backend.seed import ensure_seeded

SESSION_COOKIE_NAME = "caregrid_session"
PBKDF2_ITERATIONS = 210_000
DEMO_LOGIN_ROLES = ("ADMIN", "APPROVER", "COORDINATOR", "VIEWER")
DEMO_USERNAMES: dict[str, str] = {
    "ADMIN": "demo_admin",
    "APPROVER": "demo_approver",
    "COORDINATOR": "demo_coordinator",
    "VIEWER": "demo_viewer",
}
REAL_ADMIN_USERNAMES = frozenset({"caregrid_admin"})
_LOCALHOST_HOSTS = frozenset({"127.0.0.1", "localhost", "::1", "testserver"})
_LOCALHOST_CLIENTS = frozenset({"127.0.0.1", "::1", "localhost", "testclient"})

_bearer_scheme = HTTPBearer(auto_error=False)


def is_demo_account_username(username: str) -> bool:
    """Return True strictly for dedicated synthetic demo usernames (never caregrid_admin)."""
    return username.strip().lower() in DEMO_USERNAMES.values()


def is_demo_login_enabled() -> bool:
    """One-click demo login is permitted ONLY when local CAREGRID_DEMO_MODE is enabled."""
    return is_demo_mode_enabled()


def is_localhost_request(request: Request) -> bool:
    """Ensure local demo-login controls and endpoints only accept direct localhost requests."""
    forwarded_for = (request.headers.get("x-forwarded-for") or "").strip()
    if forwarded_for:
        hops = [part.strip().lower() for part in forwarded_for.split(",") if part.strip()]
        if not hops or any(hop not in {"127.0.0.1", "::1", "localhost"} for hop in hops):
            return False

    forwarded_host = (request.headers.get("x-forwarded-host") or "").strip()
    raw_host = forwarded_host or (request.headers.get("host") or "") or (request.url.hostname or "")
    host_only = raw_host.split(",")[0].strip()
    if host_only.startswith("["):
        host_only = host_only[1:].split("]")[0]
    elif ":" in host_only:
        host_only = host_only.split(":")[0]
    host_only = host_only.lower()

    client_host = (request.client.host if request.client else "").strip().lower()
    return host_only in _LOCALHOST_HOSTS and client_host in _LOCALHOST_CLIENTS


@dataclass(frozen=True)
class AuthenticatedUser:
    id: str
    username: str
    display_name: str
    role: str
    hospital_id: str
    session_id: str
    expires_at: str
    is_demo_session: bool = False


PUBLIC_DEMO_USER = AuthenticatedUser(
    id="PUBLIC-DEMO-VISITOR",
    username="public_demo",
    display_name="Public Demo Visitor",
    role="PUBLIC_DEMO",
    hospital_id=DEFAULT_DEMO_HOSPITAL_ID,
    session_id="PUBLIC-DEMO",
    expires_at="",
    is_demo_session=True,
)


def assert_demo_mode_safe(conn: sqlite3.Connection, hospital_id: str = DEFAULT_DEMO_HOSPITAL_ID) -> None:
    """Fail-closed guard ensuring unauthenticated DEMO_MODE never exposes non-synthetic hospital data."""
    hosp = conn.execute(
        "SELECT data_source FROM hospitals WHERE id = ?",
        (hospital_id,),
    ).fetchone()
    if hosp is not None and hosp["data_source"] != "SYNTHETIC_DEMO":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="DEMO_MODE blocked: non-synthetic hospital records detected.",
        )

    for tbl in OPERATIONAL_TABLES:
        row = conn.execute(
            f"SELECT COUNT(*) FROM {tbl} WHERE hospital_id = ? AND data_source != 'SYNTHETIC_DEMO'",
            (hospital_id,),
        ).fetchone()
        if row is not None and row[0] > 0:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="DEMO_MODE blocked: non-synthetic records detected.",
            )


def hash_password(password: str) -> str:
    if len(password) < 8:
        raise ValueError("Password must be at least 8 characters long.")
    salt = os.urandom(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS)
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, iter_str, salt_hex, digest_hex = stored_hash.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(digest_hex)
    except Exception:
        return False

    actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return hmac.compare_digest(actual, expected)


def hash_session_token(raw_token: str) -> str:
    secret = get_session_secret().encode("utf-8")
    return hmac.new(secret, raw_token.encode("utf-8"), hashlib.sha256).hexdigest()


def create_user(
    conn: sqlite3.Connection,
    *,
    username: str,
    display_name: str,
    role: str,
    password: str,
    hospital_id: str = DEFAULT_DEMO_HOSPITAL_ID,
    user_id: str | None = None,
) -> dict[str, str]:
    clean_username = username.strip().lower()
    if not clean_username:
        raise ValueError("Username cannot be empty.")
    if role not in VALID_ROLES:
        raise ValueError(f"Unsupported role '{role}'. Must be one of {VALID_ROLES}.")
    hosp = conn.execute(
        "SELECT id, is_active FROM hospitals WHERE id = ?",
        (hospital_id,),
    ).fetchone()
    if hosp is None or not bool(hosp["is_active"]):
        raise ValueError(f"Hospital '{hospital_id}' does not exist or is inactive.")

    uid = user_id or f"USR-{uuid.uuid4().hex[:8].upper()}"
    pw_hash = hash_password(password)
    now = utc_now_iso()
    with conn:
        conn.execute(
            """
            INSERT INTO users (id, username, display_name, role, hospital_id, password_hash, is_active, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 1, ?)
            """,
            (uid, clean_username, display_name.strip(), role, hospital_id, pw_hash, now),
        )
    return {
        "id": uid,
        "username": clean_username,
        "display_name": display_name.strip(),
        "role": role,
        "hospital_id": hospital_id,
    }


def _create_user_session(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    *,
    ttl_minutes: int | None = None,
    event_type: str = "auth_login_success",
    audit_details_extra: dict[str, object] | None = None,
) -> tuple[str, AuthenticatedUser]:
    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.isoformat(timespec="seconds")
    ttl = get_session_ttl_minutes() if ttl_minutes is None else ttl_minutes
    expires_dt = now_dt + timedelta(minutes=ttl)
    expires_iso = expires_dt.isoformat(timespec="seconds")

    raw_token = secrets.token_urlsafe(32)
    token_hash = hash_session_token(raw_token)
    session_id = f"SES-{uuid.uuid4().hex[:10].upper()}"
    details: dict[str, object] = {
        "username": row["username"],
        "role": row["role"],
        "session_id": session_id,
    }
    if audit_details_extra:
        details.update(audit_details_extra)

    with conn:
        conn.execute(
            """
            INSERT INTO sessions (id, token_hash, user_id, hospital_id, created_at, expires_at, revoked_at)
            VALUES (?, ?, ?, ?, ?, ?, NULL)
            """,
            (session_id, token_hash, row["id"], row["hospital_id"], now_iso, expires_iso),
        )
        append_audit_log(
            conn,
            event_type=event_type,
            actor=row["display_name"],
            hospital_id=row["hospital_id"],
            user_id=row["id"],
            action="login",
            entity_type="session",
            entity_id=session_id,
            outcome="SUCCESS",
            summary=f"User {row['username']} ({row['role']}) authenticated for hospital {row['hospital_id']}.",
            details=details,
        )

    user = AuthenticatedUser(
        id=row["id"],
        username=row["username"],
        display_name=row["display_name"],
        role=row["role"],
        hospital_id=row["hospital_id"],
        session_id=session_id,
        expires_at=expires_iso,
    )
    return raw_token, user


def authenticate_user(
    conn: sqlite3.Connection,
    *,
    username: str,
    password: str,
    ttl_minutes: int | None = None,
) -> tuple[str, AuthenticatedUser]:
    clean_username = username.strip().lower()
    attempt_key = clean_username or "__empty__"
    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.isoformat(timespec="seconds")
    max_attempts = get_login_max_attempts()
    lockout_seconds = get_login_lockout_seconds()

    row = conn.execute(
        "SELECT * FROM users WHERE username = ?",
        (clean_username,),
    ).fetchone()
    audit_hospital = row["hospital_id"] if row is not None else DEFAULT_DEMO_HOSPITAL_ID
    audit_user_id = row["id"] if row is not None else None

    attempt_row = conn.execute(
        "SELECT failed_count, first_failed_at, locked_until FROM login_attempts WHERE username = ?",
        (attempt_key,),
    ).fetchone()
    if attempt_row is not None and attempt_row["locked_until"]:
        locked_dt = datetime.fromisoformat(attempt_row["locked_until"])
        if locked_dt.tzinfo is None:
            locked_dt = locked_dt.replace(tzinfo=timezone.utc)
        if now_dt < locked_dt:
            retry_after = max(1, int((locked_dt - now_dt).total_seconds()))
            append_audit_log(
                conn,
                event_type="auth_login_locked",
                actor=clean_username or "unknown",
                hospital_id=audit_hospital,
                user_id=audit_user_id,
                action="login",
                entity_type="user",
                entity_id=clean_username or None,
                outcome="DENIED",
                summary=f"Blocked login attempt while temporary lockout active ({retry_after}s remaining).",
                details={"retry_after_seconds": retry_after},
                commit=True,
            )
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many failed login attempts. Account temporarily locked; try again later.",
                headers={"Retry-After": str(retry_after)},
            )

    if row is None or not bool(row["is_active"]) or not verify_password(password, row["password_hash"]):
        prev_count = 0
        first_failed_at = now_iso
        if attempt_row is not None and not attempt_row["locked_until"]:
            prev_count = int(attempt_row["failed_count"])
            first_failed_at = attempt_row["first_failed_at"] or now_iso
        new_count = prev_count + 1

        locked_until: str | None = None
        if new_count >= max_attempts:
            locked_until = (now_dt + timedelta(seconds=lockout_seconds)).isoformat(timespec="seconds")

        with conn:
            conn.execute(
                """
                INSERT INTO login_attempts (username, failed_count, first_failed_at, last_failed_at, locked_until)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(username) DO UPDATE SET
                    failed_count = excluded.failed_count,
                    first_failed_at = excluded.first_failed_at,
                    last_failed_at = excluded.last_failed_at,
                    locked_until = excluded.locked_until
                """,
                (attempt_key, new_count, first_failed_at, now_iso, locked_until),
            )
            append_audit_log(
                conn,
                event_type="auth_login_locked" if locked_until else "auth_login_failed",
                actor=clean_username or "unknown",
                hospital_id=audit_hospital,
                user_id=audit_user_id,
                action="login",
                entity_type="user",
                entity_id=clean_username or None,
                outcome="DENIED",
                summary=(
                    f"Temporary login lockout triggered after {new_count} failed attempt(s)."
                    if locked_until
                    else f"Failed login attempt ({new_count}/{max_attempts})."
                ),
                details={"failed_count": new_count, "locked": bool(locked_until)},
            )

        if locked_until:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many failed login attempts. Account temporarily locked; try again later.",
                headers={"Retry-After": str(lockout_seconds)},
            )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password.",
        )

    with conn:
        conn.execute("DELETE FROM login_attempts WHERE username = ?", (attempt_key,))
    return _create_user_session(conn, row, ttl_minutes=ttl_minutes)


def issue_demo_role_session(
    conn: sqlite3.Connection,
    *,
    role: str,
    ttl_minutes: int | None = None,
) -> tuple[str, AuthenticatedUser]:
    """Authenticate an active pre-provisioned synthetic demo account (including demo_admin) via server session."""
    if not is_demo_login_enabled():
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="One-click demo login is disabled.",
        )

    clean_role = role.strip().upper()
    if clean_role not in DEMO_LOGIN_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Unsupported demo role requested.",
        )

    assert_demo_mode_safe(conn, DEFAULT_DEMO_HOSPITAL_ID)
    demo_username = DEMO_USERNAMES[clean_role]
    if demo_username in REAL_ADMIN_USERNAMES or not is_demo_account_username(demo_username):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Protected real administrator accounts cannot be used for one-click demo login.",
        )

    row = conn.execute(
        "SELECT * FROM users WHERE username = ? AND hospital_id = ?",
        (demo_username, DEFAULT_DEMO_HOSPITAL_ID),
    ).fetchone()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=(
                f"Demo account '{demo_username}' ({clean_role}) is not provisioned. "
                "Run python -m backend.demo_accounts provision on the local demo database."
            ),
        )
    if not bool(row["is_active"]):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Demo account '{demo_username}' is disabled.",
        )
    if row["role"] != clean_role:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Demo account '{demo_username}' does not match expected role {clean_role}.",
        )

    return _create_user_session(
        conn,
        row,
        ttl_minutes=ttl_minutes,
        event_type="auth_demo_login_success",
        audit_details_extra={"auth_method": "local_demo_login", "is_demo_account": True},
    )


def resolve_session_token(conn: sqlite3.Connection, raw_token: str) -> AuthenticatedUser:
    token_hash = hash_session_token(raw_token)
    row = conn.execute(
        """
        SELECT
            s.id AS session_id,
            s.expires_at AS expires_at,
            s.revoked_at AS revoked_at,
            s.hospital_id AS session_hospital_id,
            u.id AS user_id,
            u.username AS username,
            u.display_name AS display_name,
            u.role AS role,
            u.hospital_id AS user_hospital_id,
            u.is_active AS user_active
        FROM sessions s
        JOIN users u ON s.user_id = u.id
        WHERE s.token_hash = ?
        """,
        (token_hash,),
    ).fetchone()

    if row is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or unrecognized session token.",
        )
    if row["revoked_at"] is not None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session has been revoked.",
        )
    if not bool(row["user_active"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account is disabled.",
        )
    if row["session_hospital_id"] != row["user_hospital_id"]:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session hospital context mismatch.",
        )

    expires_dt = datetime.fromisoformat(row["expires_at"])
    if expires_dt.tzinfo is None:
        expires_dt = expires_dt.replace(tzinfo=timezone.utc)
    if datetime.now(timezone.utc) >= expires_dt:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session has expired.",
        )

    return AuthenticatedUser(
        id=row["user_id"],
        username=row["username"],
        display_name=row["display_name"],
        role=row["role"],
        hospital_id=row["user_hospital_id"],
        session_id=row["session_id"],
        expires_at=row["expires_at"],
    )


def revoke_session(conn: sqlite3.Connection, user: AuthenticatedUser) -> None:
    now = utc_now_iso()
    with conn:
        conn.execute(
            "UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
            (now, user.session_id),
        )
        append_audit_log(
            conn,
            event_type="auth_logout",
            actor=user.display_name,
            hospital_id=user.hospital_id,
            user_id=user.id,
            action="logout",
            entity_type="session",
            entity_id=user.session_id,
            outcome="SUCCESS",
            summary=f"User {user.username} logged out; session {user.session_id} revoked.",
            details={"session_id": user.session_id},
        )


def _extract_token(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None,
) -> str | None:
    if credentials is not None and credentials.scheme.lower() == "bearer" and credentials.credentials:
        return credentials.credentials.strip()
    cookie_val = request.cookies.get(SESSION_COOKIE_NAME)
    if cookie_val:
        return cookie_val.strip()
    return None


def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
) -> AuthenticatedUser:
    raw_token = _extract_token(request, credentials)
    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )
    with get_connection() as conn:
        return resolve_session_token(conn, raw_token)


def require_roles(*allowed_roles: str, allow_public_demo: bool = False) -> Callable[..., AuthenticatedUser]:
    allowed = set(allowed_roles)

    def _dependency(
        request: Request,
        credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    ) -> AuthenticatedUser:
        raw_token = _extract_token(request, credentials)
        if raw_token:
            with get_connection() as conn:
                user = resolve_session_token(conn, raw_token)
            if user.role not in allowed:
                with get_connection() as conn:
                    append_audit_log(
                        conn,
                        event_type="rbac_denied",
                        actor=user.display_name,
                        hospital_id=user.hospital_id,
                        user_id=user.id,
                        action=f"access:{request.url.path}",
                        entity_type="endpoint",
                        entity_id=request.url.path,
                        outcome="DENIED",
                        summary=f"Role {user.role} denied access to {request.method} {request.url.path}.",
                        details={"required_roles": sorted(allowed), "actual_role": user.role},
                        commit=True,
                    )
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"Permission denied: role '{user.role}' cannot perform this action.",
                )
            return user

        if allow_public_demo and is_demo_mode_enabled():
            with get_connection() as conn:
                has_units = conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name='units'"
                ).fetchone()
                if not has_units or conn.execute("SELECT COUNT(*) FROM units").fetchone()[0] == 0:
                    ensure_seeded(conn)
                assert_demo_mode_safe(conn, DEFAULT_DEMO_HOSPITAL_ID)
            return PUBLIC_DEMO_USER

        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )

    return _dependency
