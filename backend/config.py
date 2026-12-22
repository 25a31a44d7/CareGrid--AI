"""Runtime configuration for CareGrid."""

from __future__ import annotations

import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

DEFAULT_CORS_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
]

VALID_DATA_SOURCES = ("SYNTHETIC_DEMO", "AUTHORIZED_HOSPITAL", "REAL_PUBLIC")
VALID_ROLES = ("ADMIN", "COORDINATOR", "APPROVER", "VIEWER")
MIN_SESSION_SECRET_LENGTH = 32


class SessionConfigurationError(RuntimeError):
    """Raised when persistent session signing configuration is missing or weak."""


def get_db_path() -> Path:
    raw = os.getenv("CAREGRID_DB_PATH", "data/caregrid.db")
    path = Path(raw)
    if not path.is_absolute():
        path = BASE_DIR / path
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def get_session_secret() -> str:
    raw = os.getenv("CAREGRID_SESSION_SECRET", "").strip()
    if len(raw) < MIN_SESSION_SECRET_LENGTH:
        raise SessionConfigurationError(
            "CAREGRID_SESSION_SECRET must be set to a persistent secret of at least "
            f"{MIN_SESSION_SECRET_LENGTH} characters before starting CareGrid."
        )
    return raw


def get_login_max_attempts() -> int:
    raw = os.getenv("CAREGRID_LOGIN_MAX_ATTEMPTS", "5").strip()
    try:
        return max(1, min(int(raw), 50))
    except ValueError:
        return 5


def get_login_lockout_seconds() -> int:
    raw = os.getenv("CAREGRID_LOGIN_LOCKOUT_SECONDS", "300").strip()
    try:
        return max(5, min(int(raw), 86400))
    except ValueError:
        return 300


def get_session_ttl_minutes() -> int:
    raw = os.getenv("CAREGRID_SESSION_TTL_MINUTES", "480").strip()
    try:
        val = int(raw)
        return max(1, min(val, 60 * 24 * 30))
    except ValueError:
        return 480


def get_cors_origins() -> list[str]:
    raw = os.getenv("CAREGRID_CORS_ORIGINS", "").strip()
    if not raw:
        return list(DEFAULT_CORS_ORIGINS)
    origins = [item.strip().rstrip("/") for item in raw.split(",") if item.strip()]
    return origins or list(DEFAULT_CORS_ORIGINS)


def get_cors_origin_regex() -> str | None:
    raw = os.getenv("CAREGRID_CORS_ORIGIN_REGEX", "").strip()
    return raw or None


def is_demo_mode_enabled() -> bool:
    return os.getenv("CAREGRID_DEMO_MODE", "0").strip().lower() in {"1", "true", "yes"}


def is_fallback_forced() -> bool:
    return os.getenv("CAREGRID_FORCE_FALLBACK", "0").strip().lower() in {"1", "true", "yes"}


def get_gemini_api_key() -> str:
    return os.getenv("GEMINI_API_KEY", "").strip()


def get_gemini_model() -> str:
    return os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"


DISCLAIMER_TEXT = (
    "SYNTHETIC DEMO DATA ONLY — Operational coordination decision-support tool. "
    "Does not diagnose, recommend treatment, automate clinical care, or claim clinical validation. "
    "Every placement, staff assignment, and discharge action requires explicit human approval."
)
