"""Single private SQLite database helper for KrishiSense (Option C).

Always uses a single persistent SQLite file. Creates exactly one owner_settings
row on initialization and zero fake farms, plots, weather, or sensor readings.
"""

from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from api.config import BASE_DIR, settings

_SCHEMA_FILE = BASE_DIR / "db" / "migrations" / "sqlite_schema.sql"
_lock = threading.RLock()


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def new_id(prefix: str = "") -> str:
    raw = uuid.uuid4().hex
    return f"{prefix}_{raw[:16]}" if prefix else raw


class Database:
    """Thread-safe parameterized SQLite wrapper."""

    def __init__(self, sqlite_path: str | None = None) -> None:
        self.sqlite_path = sqlite_path or settings.sqlite_path
        self._memory_conn: sqlite3.Connection | None = None
        if self.sqlite_path == ":memory:":
            self._memory_conn = sqlite3.connect(":memory:", check_same_thread=False)
            self._memory_conn.row_factory = sqlite3.Row
            self._memory_conn.execute("PRAGMA foreign_keys = ON;")

    def _connect_raw(self) -> sqlite3.Connection:
        if self._memory_conn is not None:
            return self._memory_conn
        Path(self.sqlite_path).parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(self.sqlite_path, timeout=15.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
        return conn

    @contextmanager
    def connection(self) -> Iterator[sqlite3.Connection]:
        with _lock:
            conn = self._connect_raw()
            close_after = conn is not self._memory_conn
            try:
                yield conn
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            finally:
                if close_after:
                    conn.close()

    def init_schema(self) -> None:
        sql_text = _SCHEMA_FILE.read_text(encoding="utf-8")
        now = utc_now_iso()
        with self.connection() as conn:
            conn.executescript(sql_text)
            # Safe additive migration for existing SQLite databases (live weather columns)
            existing_cols = {
                r["name"] for r in conn.execute("PRAGMA table_info(weather_runs)").fetchall()
            }
            for col_def in (
                ("current_temp_c", "REAL"),
                ("current_rh_pct", "REAL"),
                ("current_precip_mm", "REAL"),
                ("current_wind_kmh", "REAL"),
                ("current_time", "TEXT"),
            ):
                if col_def[0] not in existing_cols:
                    conn.execute(f"ALTER TABLE weather_runs ADD COLUMN {col_def[0]} {col_def[1]}")
            row = conn.execute("SELECT id, password_hash FROM owner_settings WHERE id = 1").fetchone()
            if row is None:
                pw_hash = None
                if settings.owner_password:
                    from argon2 import PasswordHasher

                    pw_hash = PasswordHasher().hash(settings.owner_password)
                conn.execute(
                    """
                    INSERT INTO owner_settings (
                        id, owner_email, owner_name, password_hash, timezone, language, updated_at
                    ) VALUES (1, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        settings.owner_email or None,
                        settings.owner_name,
                        pw_hash,
                        settings.owner_timezone,
                        settings.owner_language if settings.owner_language in ("en", "mr", "hi") else "en",
                        now,
                    ),
                )
            elif settings.owner_email and settings.owner_password and not row["password_hash"]:
                from argon2 import PasswordHasher

                conn.execute(
                    "UPDATE owner_settings SET owner_email = ?, password_hash = ?, updated_at = ? WHERE id = 1",
                    (settings.owner_email, PasswordHasher().hash(settings.owner_password), now),
                )

    def fetch_one(self, sql: str, params: tuple[Any, ...] | list[Any] = ()) -> dict[str, Any] | None:
        with self.connection() as conn:
            cur = conn.execute(sql, params)
            row = cur.fetchone()
            return dict(row) if row is not None else None

    def fetch_all(self, sql: str, params: tuple[Any, ...] | list[Any] = ()) -> list[dict[str, Any]]:
        with self.connection() as conn:
            cur = conn.execute(sql, params)
            return [dict(r) for r in cur.fetchall()]

    def execute(self, sql: str, params: tuple[Any, ...] | list[Any] = ()) -> int:
        with self.connection() as conn:
            cur = conn.execute(sql, params)
            return int(cur.rowcount or 0)

    def backup_to(self, target_path: str | Path) -> str:
        """Create a consistent SQLite snapshot using the online backup API."""
        target = Path(target_path)
        target.parent.mkdir(parents=True, exist_ok=True)
        with _lock:
            src = self._connect_raw()
            close_src = src is not self._memory_conn
            dst = sqlite3.connect(str(target))
            try:
                src.backup(dst)
            finally:
                dst.close()
                if close_src:
                    src.close()
        return str(target)

    def record_audit_and_sync(
        self,
        *,
        zone_id: str | None,
        action: str,
        entity_type: str,
        entity_id: str,
        operation: str = "create",
        reason: str | None = None,
        old_value: Any = None,
        new_value: Any = None,
        payload: dict[str, Any] | None = None,
        client_mutation_id: str | None = None,
        queue_for_controller: bool = True,
    ) -> int:
        now = utc_now_iso()
        with self.connection() as conn:
            conn.execute(
                """
                INSERT INTO audit_events (
                    id, action, entity_type, entity_id, reason,
                    old_value_json, new_value_json, client_mutation_id, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    new_id("aud"),
                    action,
                    entity_type,
                    entity_id,
                    reason,
                    json.dumps(old_value) if old_value is not None else None,
                    json.dumps(new_value) if new_value is not None else None,
                    client_mutation_id,
                    now,
                ),
            )
            cur = conn.execute(
                """
                INSERT INTO sync_changes (
                    zone_id, entity_type, entity_id, operation, payload_json,
                    delivered_to_controller, applied_by_controller, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    zone_id,
                    entity_type,
                    entity_id,
                    operation,
                    json.dumps(payload) if payload is not None else None,
                    0 if queue_for_controller else 1,
                    0 if queue_for_controller else 1,
                    now,
                ),
            )
            return int(cur.lastrowid or 0)


db = Database()
