"""Open-Meteo real-time + 7-day weather retrieval for KrishiSense (Option C)."""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

from api.config import settings
from api.db import db, new_id

OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"
ATTRIBUTION = "Weather data by Open-Meteo.com (CC BY 4.0)"


def fetch_and_store_forecast(*, zone_id: str | None, latitude: float, longitude: float, timezone_name: str) -> dict[str, Any]:
    now = datetime.now(timezone.utc).replace(microsecond=0)
    fetched_at = now.isoformat().replace("+00:00", "Z")
    expires_at = (now + timedelta(hours=settings.weather_expiry_hours)).isoformat().replace("+00:00", "Z")

    if not settings.weather_provider_enabled:
        run_id = new_id("wx")
        db.execute(
            """
            INSERT INTO weather_runs (
                id, zone_id, provider, attribution, latitude, longitude, timezone,
                fetched_at, expires_at, status, error_reason
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'failed', ?)
            """,
            (run_id, zone_id, "open-meteo", ATTRIBUTION, latitude, longitude, timezone_name, fetched_at, fetched_at, "provider_disabled"),
        )
        return {"status": "failed", "reason": "provider_disabled", "run_id": run_id}

    params = {
        "latitude": latitude,
        "longitude": longitude,
        "timezone": timezone_name,
        "forecast_days": 7,
        "current": "temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m",
        "daily": ",".join(
            [
                "temperature_2m_min",
                "temperature_2m_max",
                "precipitation_probability_max",
                "precipitation_sum",
                "et0_fao_evapotranspiration",
            ]
        ),
    }

    try:
        with httpx.Client(timeout=settings.weather_timeout_seconds) as client:
            resp = client.get(OPEN_METEO_URL, params=params)
            resp.raise_for_status()
            payload = resp.json()
    except Exception as exc:
        run_id = new_id("wx")
        db.execute(
            """
            INSERT INTO weather_runs (
                id, zone_id, provider, attribution, latitude, longitude, timezone,
                fetched_at, expires_at, status, error_reason
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'failed', ?)
            """,
            (run_id, zone_id, "open-meteo", ATTRIBUTION, latitude, longitude, timezone_name, fetched_at, fetched_at, str(exc)[:200]),
        )
        return {"status": "failed", "reason": "weather_fetch_failed", "error": str(exc)[:200], "run_id": run_id}

    current = payload.get("current") or {}
    daily = payload.get("daily") or {}
    dates = daily.get("time") or []
    t_min = daily.get("temperature_2m_min") or []
    t_max = daily.get("temperature_2m_max") or []
    p_prob = daily.get("precipitation_probability_max") or []
    p_sum = daily.get("precipitation_sum") or []
    et0 = daily.get("et0_fao_evapotranspiration") or []
    units = payload.get("daily_units") or {}

    if not dates or not all(len(arr) == len(dates) for arr in (t_min, t_max, p_prob, p_sum, et0)):
        run_id = new_id("wx")
        db.execute(
            """
            INSERT INTO weather_runs (
                id, zone_id, provider, attribution, latitude, longitude, timezone,
                fetched_at, expires_at, status, error_reason
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'failed', ?)
            """,
            (run_id, zone_id, "open-meteo", ATTRIBUTION, latitude, longitude, timezone_name, fetched_at, fetched_at, "incomplete_provider_response"),
        )
        return {"status": "failed", "reason": "incomplete_provider_response", "run_id": run_id}

    run_id = new_id("wx")
    db.execute(
        """
        INSERT INTO weather_runs (
            id, zone_id, provider, attribution, latitude, longitude, timezone,
            fetched_at, expires_at, status, error_reason,
            current_temp_c, current_rh_pct, current_precip_mm, current_wind_kmh, current_time
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ok', NULL, ?, ?, ?, ?, ?)
        """,
        (
            run_id,
            zone_id,
            "open-meteo",
            ATTRIBUTION,
            latitude,
            longitude,
            timezone_name,
            fetched_at,
            expires_at,
            current.get("temperature_2m"),
            current.get("relative_humidity_2m"),
            current.get("precipitation"),
            current.get("wind_speed_10m"),
            current.get("time"),
        ),
    )

    for idx, d in enumerate(dates):
        db.execute(
            """
            INSERT INTO forecast_days (
                id, weather_run_id, valid_date, temp_min_c, temp_max_c,
                precip_probability_max_pct, precip_sum_mm, et0_mm, units_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (new_id("fxd"), run_id, str(d), t_min[idx], t_max[idx], p_prob[idx], p_sum[idx], et0[idx], json.dumps(units)),
        )

    return {"status": "ok", "run_id": run_id, "fetched_at": fetched_at, "expires_at": expires_at, "days": len(dates)}


def get_latest_forecast(zone_id: str) -> dict[str, Any]:
    run = db.fetch_one(
        """
        SELECT * FROM weather_runs
        WHERE (zone_id = ? OR zone_id IS NULL) AND status = 'ok'
        ORDER BY fetched_at DESC LIMIT 1
        """,
        (zone_id,),
    )
    if not run:
        return {
            "status": "unavailable",
            "provider": None,
            "attribution": None,
            "latitude": None,
            "longitude": None,
            "fetched_at": None,
            "expires_at": None,
            "current": None,
            "days": [],
            "reason": "no_forecast_available",
        }
    expires_at = datetime.fromisoformat(str(run["expires_at"]).replace("Z", "+00:00"))
    is_fresh = expires_at > datetime.now(timezone.utc)
    days = db.fetch_all(
        "SELECT valid_date, temp_min_c, temp_max_c, precip_probability_max_pct, precip_sum_mm, et0_mm FROM forecast_days WHERE weather_run_id = ? ORDER BY valid_date ASC",
        (run["id"],),
    )
    current = None
    if run.get("current_temp_c") is not None or run.get("current_rh_pct") is not None:
        current = {
            "temp_c": run.get("current_temp_c"),
            "rh_pct": run.get("current_rh_pct"),
            "precip_mm": run.get("current_precip_mm"),
            "wind_kmh": run.get("current_wind_kmh"),
            "time": run.get("current_time"),
        }
    return {
        "status": "fresh" if is_fresh else "expired",
        "provider": run["provider"],
        "attribution": run["attribution"],
        "latitude": run.get("latitude"),
        "longitude": run.get("longitude"),
        "fetched_at": run["fetched_at"],
        "expires_at": run["expires_at"],
        "current": current,
        "days": days,
        "reason": None if is_fresh else "forecast_expired",
    }
