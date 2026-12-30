"""Runtime configuration for KrishiSense (Option C: single private farm + SQLite)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def _parse_bool(value: str | None, default: bool) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    env: str
    secret_key: str
    sqlite_path: str
    backup_dir: str
    owner_email: str
    owner_password: str
    owner_name: str
    owner_timezone: str
    owner_language: str
    weather_provider_enabled: bool
    weather_timeout_seconds: float
    weather_refresh_hours: int
    weather_expiry_hours: int
    sensor_sample_interval_minutes: int
    sensor_overdue_intervals: int
    farm_sync_interval_minutes: int
    farm_link_lost_minutes: int
    settling_minutes: int
    today_refresh_seconds: int
    cookie_secure: bool
    demo_open_access: bool
    cors_origins: tuple[str, ...]
    session_ttl_days: int
    rule_version: str


def load_settings() -> Settings:
    default_sqlite = str((BASE_DIR / "krishisense.db").resolve())
    default_backups = str((BASE_DIR / "backups").resolve())
    raw_cors = os.getenv("CORS_ORIGINS", "http://localhost:8000,http://127.0.0.1:8000")
    origins = tuple(item.strip() for item in raw_cors.split(",") if item.strip())
    return Settings(
        env=os.getenv("KRISHISENSE_ENV", "development"),
        secret_key=os.getenv("KRISHISENSE_SECRET_KEY", "dev-local-only-secret-change-in-production"),
        sqlite_path=os.getenv("SQLITE_PATH", default_sqlite),
        backup_dir=os.getenv("BACKUP_DIR", default_backups),
        owner_email=os.getenv("OWNER_EMAIL", "").strip().lower(),
        owner_password=os.getenv("OWNER_PASSWORD", ""),
        owner_name=os.getenv("OWNER_NAME", "Farm Owner").strip() or "Farm Owner",
        owner_timezone=os.getenv("OWNER_TIMEZONE", "Asia/Kolkata").strip() or "Asia/Kolkata",
        owner_language=os.getenv("OWNER_LANGUAGE", "en").strip() or "en",
        weather_provider_enabled=_parse_bool(os.getenv("WEATHER_PROVIDER_ENABLED"), True),
        weather_timeout_seconds=float(os.getenv("WEATHER_TIMEOUT_SECONDS", "10")),
        weather_refresh_hours=int(os.getenv("WEATHER_REFRESH_HOURS", "3")),
        weather_expiry_hours=int(os.getenv("WEATHER_EXPIRY_HOURS", "6")),
        sensor_sample_interval_minutes=int(os.getenv("SENSOR_SAMPLE_INTERVAL_MINUTES", "15")),
        sensor_overdue_intervals=int(os.getenv("SENSOR_OVERDUE_INTERVALS", "2")),
        farm_sync_interval_minutes=int(os.getenv("FARM_SYNC_INTERVAL_MINUTES", "5")),
        farm_link_lost_minutes=int(os.getenv("FARM_LINK_LOST_MINUTES", "20")),
        settling_minutes=int(os.getenv("IRRIGATION_SETTLING_MINUTES", "180")),
        today_refresh_seconds=int(os.getenv("TODAY_REFRESH_SECONDS", "60")),
        cookie_secure=_parse_bool(os.getenv("COOKIE_SECURE"), False),
        demo_open_access=_parse_bool(os.getenv("DEMO_OPEN_ACCESS"), False),
        cors_origins=origins,
        session_ttl_days=int(os.getenv("SESSION_TTL_DAYS", "30")),
        rule_version="ks-rules-1.0.0",
    )


settings = load_settings()
