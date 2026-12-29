"""Consistent SQLite snapshot backup job (Option C Section 11 & 12).

Usage:
    python -m api.jobs.backup
"""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from api.config import settings
from api.db import db


def run_backup() -> str:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%SZ")
    target = Path(settings.backup_dir) / f"krishisense-{stamp}.db"
    return db.backup_to(target)


if __name__ == "__main__":
    path = run_backup()
    print(f"Backup created: {path}")
