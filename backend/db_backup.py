"""SQLite online backup and verified restoration utilities for CareGrid."""

from __future__ import annotations

import hashlib
import sqlite3
from pathlib import Path
from typing import Any


def file_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verify_sqlite_database(db_path: Path) -> dict[str, Any]:
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        conn.execute("PRAGMA foreign_keys = ON;")
        integrity = [r[0] for r in conn.execute("PRAGMA integrity_check").fetchall()]
        fk_issues = [tuple(r) for r in conn.execute("PRAGMA foreign_key_check").fetchall()]
        tables = [
            r[0]
            for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
            ).fetchall()
        ]
        counts = {t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in tables}
        return {
            "ok": integrity == ["ok"] and len(fk_issues) == 0,
            "integrity": integrity,
            "fk_issues": fk_issues,
            "counts": counts,
        }
    finally:
        conn.close()


def create_verified_backup(src_path: Path, backup_path: Path) -> dict[str, Any]:
    if not src_path.exists():
        raise FileNotFoundError(f"Source database not found: {src_path}")
    backup_path.parent.mkdir(parents=True, exist_ok=True)
    src_conn = sqlite3.connect(f"file:{src_path}?mode=ro", uri=True)
    dst_conn = sqlite3.connect(str(backup_path))
    try:
        with dst_conn:
            src_conn.backup(dst_conn)
    finally:
        src_conn.close()
        dst_conn.close()

    report = verify_sqlite_database(backup_path)
    if not report["ok"]:
        raise RuntimeError(f"Backup verification failed: {report}")
    report["backup_path"] = str(backup_path)
    report["backup_sha256"] = file_sha256(backup_path)
    return report


def restore_verified_backup(backup_path: Path, target_path: Path) -> dict[str, Any]:
    if not backup_path.exists():
        raise FileNotFoundError(f"Backup database not found: {backup_path}")
    backup_check = verify_sqlite_database(backup_path)
    if not backup_check["ok"]:
        raise RuntimeError(f"Refusing to restore invalid backup: {backup_check}")

    target_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_restore = target_path.with_suffix(".restoring")
    src_conn = sqlite3.connect(f"file:{backup_path}?mode=ro", uri=True)
    dst_conn = sqlite3.connect(str(tmp_restore))
    try:
        with dst_conn:
            src_conn.backup(dst_conn)
    finally:
        src_conn.close()
        dst_conn.close()

    # Remove stale WAL/SHM sidecars if replacing target
    for suffix in ("-wal", "-shm", "-journal"):
        sidecar = Path(f"{target_path}{suffix}")
        if sidecar.exists():
            sidecar.unlink()
    tmp_restore.replace(target_path)

    restored_check = verify_sqlite_database(target_path)
    if not restored_check["ok"]:
        raise RuntimeError(f"Restored database failed integrity check: {restored_check}")
    restored_check["restored_path"] = str(target_path)
    restored_check["restored_sha256"] = file_sha256(target_path)
    return restored_check
