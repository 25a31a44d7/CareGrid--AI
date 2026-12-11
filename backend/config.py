"""Runtime configuration for CareGrid."""

from __future__ import annotations

import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

DEFAULT_CORS_ORIGINS = [
    "http://127.0.0.1:5173",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
    "https://care-grid-ai.vercel.app",
    "https://care-grid-ai-git-main-vision-x-3567.vercel.app",
]


def get_db_path() -> Path:
    raw = os.getenv("CAREGRID_DB_PATH", "data/caregrid.db")
    path = Path(raw)
    if not path.is_absolute():
        path = BASE_DIR / path
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def get_cors_origins() -> list[str]:
    raw = os.getenv("CAREGRID_CORS_ORIGINS", "").strip()
    if not raw:
        return list(DEFAULT_CORS_ORIGINS)
    origins = [item.strip().rstrip("/") for item in raw.split(",") if item.strip()]
    return origins or list(DEFAULT_CORS_ORIGINS)


def get_cors_origin_regex() -> str | None:
    raw = os.getenv("CAREGRID_CORS_ORIGIN_REGEX", "").strip()
    return raw or None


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
