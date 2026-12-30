"""Single-farm zone summary, controller decision mirror, readiness, and link-health evaluator (Option C)."""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from api.auth import get_owner_settings
from api.config import settings
from api.db import db, new_id, utc_now_iso
from api.domain.crop_stage import CropProfileParams, compute_crop_stage
from api.domain.units import sqm_to_acres
from api.jobs.weather import get_latest_forecast


def local_today_for_tz(tz_name: str | None) -> str:
    try:
        tz = ZoneInfo(tz_name or "Asia/Kolkata")
    except Exception:
        tz = ZoneInfo("UTC")
    return datetime.now(tz).date().isoformat()


def _upsert_alert(zone_id: str, alert_type: str, priority: int, dedup_key: str, condition_text: str, detail: dict[str, Any]) -> None:
    existing = db.fetch_one("SELECT id, status FROM alerts WHERE zone_id = ? AND dedup_key = ?", (zone_id, dedup_key))
    now = utc_now_iso()
    if existing:
        if existing["status"] == "resolved":
            db.execute(
                "UPDATE alerts SET status = 'open', condition_text = ?, detail_json = ?, resolved_at = NULL, first_seen_at = ? WHERE id = ?",
                (condition_text, json.dumps(detail), now, existing["id"]),
            )
        else:
            db.execute("UPDATE alerts SET condition_text = ?, detail_json = ? WHERE id = ?", (condition_text, json.dumps(detail), existing["id"]))
    else:
        db.execute(
            """
            INSERT INTO alerts (id, zone_id, alert_type, priority, condition_text, detail_json, dedup_key, status, first_seen_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)
            """,
            (new_id("alt"), zone_id, alert_type, priority, condition_text, json.dumps(detail), dedup_key, now),
        )


def _resolve_alert(zone_id: str, dedup_key: str) -> None:
    db.execute(
        "UPDATE alerts SET status = 'resolved', resolved_at = ? WHERE zone_id = ? AND dedup_key = ? AND status != 'resolved'",
        (utc_now_iso(), zone_id, dedup_key),
    )


def compute_zone_summary(zone: dict[str, Any], *, persist_mirror_if_empty: bool = False) -> dict[str, Any]:
    zone_id = zone["id"]
    owner = get_owner_settings()
    tz_name = owner.get("timezone") or "Asia/Kolkata"
    local_today = local_today_for_tz(tz_name)
    now_utc = datetime.now(timezone.utc)

    season = db.fetch_one(
        """
        SELECT * FROM seasons WHERE zone_id = ?
        ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END, created_at DESC
        LIMIT 1
        """,
        (zone_id,),
    )

    soil_profile = db.fetch_one("SELECT * FROM soil_profiles WHERE id = ?", (zone["soil_profile_id"],)) if zone.get("soil_profile_id") else None
    crop_profile_row = None
    crop_params: CropProfileParams | None = None
    if season and season.get("crop_profile_id"):
        crop_profile_row = db.fetch_one("SELECT * FROM crop_profiles WHERE id = ?", (season["crop_profile_id"],))
        if crop_profile_row:
            crop_params = CropProfileParams(
                crop_code=crop_profile_row["crop_code"],
                stage_lengths=json.loads(crop_profile_row["stage_lengths_json"]),
                kc_values=json.loads(crop_profile_row["kc_values_json"]),
                root_depth_min_m=float(crop_profile_row["root_depth_min_m"]),
                root_depth_max_m=float(crop_profile_row["root_depth_max_m"]),
                depletion_fraction=crop_profile_row["depletion_fraction"],
                rain_deferral_coverage_ratio=crop_profile_row["rain_deferral_coverage_ratio"],
                approved=bool(crop_profile_row["approved"]),
                version=crop_profile_row["version"],
            )

    obs_stage_row = (
        db.fetch_one(
            "SELECT * FROM stage_observations WHERE season_id = ? ORDER BY observed_date DESC, created_at DESC LIMIT 1",
            (season["id"],),
        )
        if season
        else None
    )
    stage_info = (
        compute_crop_stage(
            sowing_date_str=season["sowing_date"],
            target_date_str=local_today,
            profile=crop_params,
            observed_stage=obs_stage_row["observed_stage"] if obs_stage_row else None,
        )
        if season
        else None
    )

    # Pump & flow
    pump = db.fetch_one("SELECT * FROM pumps WHERE id = ?", (zone["pump_id"],)) if zone.get("pump_id") else None
    latest_flow = (
        db.fetch_one("SELECT * FROM flow_tests WHERE pump_id = ? ORDER BY measured_on DESC, created_at DESC LIMIT 1", (pump["id"],))
        if pump
        else None
    )
    power_window_count = (
        int((db.fetch_one("SELECT COUNT(*) AS c FROM power_windows WHERE pump_id = ?", (pump["id"],)) or {}).get("c") or 0)
        if pump
        else 0
    )

    # Active paired controller
    assignment = db.fetch_one(
        """
        SELECT a.*, d.device_uid, d.label AS device_label, d.status AS device_status,
               d.last_seen_at, d.firmware_version, d.last_clock_status, d.last_applied_cursor,
               d.queue_depth, d.queue_capacity, d.lost_intervals, d.signal_rssi_dbm,
               d.battery_voltage, d.sample_interval_minutes, d.sync_interval_minutes
        FROM assignments a
        JOIN devices d ON d.id = a.device_id
        WHERE a.zone_id = ? AND a.effective_to IS NULL
        ORDER BY a.effective_from DESC LIMIT 1
        """,
        (zone_id,),
    )

    # Count remote changes waiting to be applied by the ESP32 controller
    pending_remote_row = db.fetch_one(
        "SELECT COUNT(*) AS c FROM sync_changes WHERE (zone_id = ? OR zone_id IS NULL) AND applied_by_controller = 0",
        (zone_id,),
    )
    pending_controller_count = int((pending_remote_row or {}).get("c") or 0)

    # Separate reading staleness vs farm link health (Option C Section 3)
    device_stale = False
    farm_link_lost = False
    farm_link_status = "no_controller"
    if assignment:
        if not assignment.get("last_seen_at"):
            device_stale = True
            farm_link_lost = True
            farm_link_status = "awaiting_first_sync"
        else:
            last_seen = datetime.fromisoformat(str(assignment["last_seen_at"]).replace("Z", "+00:00"))
            age = now_utc - last_seen
            sample_max_delay = timedelta(
                minutes=int(assignment["sample_interval_minutes"] or settings.sensor_sample_interval_minutes)
                * settings.sensor_overdue_intervals
            )
            link_max_delay = timedelta(minutes=settings.farm_link_lost_minutes)
            if age > sample_max_delay:
                device_stale = True
            if age > link_max_delay:
                farm_link_lost = True
                farm_link_status = "farm_connection_lost"
            elif (assignment.get("queue_depth") or 0) > 0:
                farm_link_status = "catching_up"
            elif pending_controller_count > 0:
                farm_link_status = "waiting_for_controller"
            else:
                farm_link_status = "synced"
    elif pending_controller_count > 0:
        farm_link_status = "no_controller"

    # Latest readings & contact checks
    latest_readings = db.fetch_all(
        """
        SELECT r.* FROM readings r
        INNER JOIN (
            SELECT channel, MAX(observed_at) AS max_obs
            FROM readings WHERE zone_id = ?
            GROUP BY channel
        ) latest ON r.channel = latest.channel AND r.observed_at = latest.max_obs
        WHERE r.zone_id = ?
        ORDER BY r.depth_cm ASC, r.channel ASC
        """,
        (zone_id, zone_id),
    )
    contact_tests = db.fetch_all(
        """
        SELECT ct.* FROM contact_tests ct
        INNER JOIN (
            SELECT channel, MAX(tested_at) AS max_t
            FROM contact_tests WHERE zone_id = ?
            GROUP BY channel
        ) latest ON ct.channel = latest.channel AND ct.tested_at = latest.max_t
        WHERE ct.zone_id = ?
        """,
        (zone_id, zone_id),
    )
    failed_contacts = [c for c in contact_tests if c["verdict"] in ("suspected_gap", "fault")]

    # Weather
    forecast = get_latest_forecast(zone_id)

    # Check for recent settling irrigation
    recent_irrigations = (
        db.fetch_all(
            "SELECT * FROM irrigation_events WHERE zone_id = ? AND season_id = ? ORDER BY local_date DESC, created_at DESC LIMIT 5",
            (zone_id, season["id"]),
        )
        if season
        else []
    )
    has_settling = False
    for irr in recent_irrigations:
        ts_str = irr.get("ended_at") or irr.get("created_at")
        if ts_str and irr["confirmation_status"] in ("confirmed", "settling"):
            ts = datetime.fromisoformat(str(ts_str).replace("Z", "+00:00"))
            if now_utc - ts <= timedelta(minutes=settings.settling_minutes):
                has_settling = True

    # Authoritative decision rule (Option C Section 3):
    # Mirror the ESP32 controller's published decision. Never invent a conflicting instruction server-side.
    controller_decision = db.fetch_one(
        """
        SELECT * FROM decisions
        WHERE zone_id = ? AND source = 'esp32_controller' AND is_active = 1
        ORDER BY generated_at DESC LIMIT 1
        """,
        (zone_id,),
    )

    now_iso = utc_now_iso()
    if controller_decision:
        decision_code = controller_decision["decision_code"]
        reason_codes = json.loads(controller_decision["reason_codes_json"] or "[]")
        decision_source = "esp32_controller"
        generated_at = controller_decision["generated_at"]
        valid_until = controller_decision["valid_until"]
        next_check_at = controller_decision["next_check_at"]
        rule_version = controller_decision["rule_version"]
        water_summary = {
            "water_remaining_mm": controller_decision["water_remaining_mm"],
            "water_remaining_pct": controller_decision["water_remaining_pct"],
            "shortage_mm": controller_decision["shortage_mm"],
            "net_refill_mm": controller_decision["net_refill_mm"],
            "gross_applied_mm": controller_decision["gross_applied_mm"],
            "litres_required": controller_decision["litres_required"],
            "cubic_metres_per_acre": controller_decision["cubic_metres_per_acre"],
            "pump_hours": controller_decision["pump_hours"],
        }
        # Flag expired forecast or overdue device visibly without rewriting the controller's decision
        if forecast["status"] == "expired" and "forecast_expired" not in reason_codes:
            reason_codes.append("forecast_expired")
        if device_stale and "device_readings_overdue" not in reason_codes:
            reason_codes.append("device_readings_overdue")
    else:
        decision_source = "server_status_only"
        generated_at = now_iso
        valid_until = (now_utc + timedelta(hours=1)).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        next_check_at = (now_utc + timedelta(minutes=settings.sensor_sample_interval_minutes)).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        rule_version = settings.rule_version
        water_summary = {
            "water_remaining_mm": None,
            "water_remaining_pct": None,
            "shortage_mm": None,
            "net_refill_mm": None,
            "gross_applied_mm": None,
            "litres_required": None,
            "cubic_metres_per_acre": None,
            "pump_hours": None,
        }
        if not season:
            decision_code = "setup_required"
            reason_codes = ["no_active_season"]
        elif season["status"] == "planned":
            decision_code = "upcoming_sowing"
            reason_codes = ["season_not_yet_sown"]
        elif season["status"] == "closed":
            decision_code = "season_closed"
            reason_codes = ["season_closed"]
        elif has_settling:
            decision_code = "irrigation_recorded"
            reason_codes = ["awaiting_settling_interval"]
        else:
            decision_code = "check_the_field"
            reason_codes = []
            if not assignment:
                reason_codes.append("controller_not_paired")
            elif farm_link_lost:
                reason_codes.append("farm_connection_lost")
            else:
                reason_codes.append("awaiting_controller_decision")
            if not (soil_profile and soil_profile.get("approved")):
                reason_codes.append("soil_profile_unapproved")
            if zone.get("starting_deficit_mm") is None:
                reason_codes.append("starting_balance_unknown")

        if persist_mirror_if_empty:
            db.execute("UPDATE decisions SET is_active = 0 WHERE zone_id = ? AND source = 'server_status_only' AND is_active = 1", (zone_id,))
            db.execute(
                """
                INSERT INTO decisions (
                    id, zone_id, season_id, decision_code, reason_codes_json, evidence_summary_json,
                    forecast_status, source, rule_version, is_active, generated_at, valid_until, next_check_at
                ) VALUES (?, ?, ?, ?, ?, '{}', ?, 'server_status_only', ?, 1, ?, ?, ?)
                """,
                (new_id("dec"), zone_id, season["id"] if season else None, decision_code, json.dumps(reason_codes), forecast["status"], rule_version, generated_at, valid_until, next_check_at),
            )

    # Alert management
    if assignment and farm_link_lost:
        _upsert_alert(
            zone_id,
            "farm_connection_lost",
            92,
            f"link_lost:{assignment['device_id']}",
            "Farm connection lost. KrishiSense hardware continues logging locally; remote entries wait until it reconnects.",
            {"device_uid": assignment["device_uid"], "last_seen_at": assignment.get("last_seen_at")},
        )
    elif assignment:
        _resolve_alert(zone_id, f"link_lost:{assignment['device_id']}")

    if assignment and device_stale and not farm_link_lost:
        _upsert_alert(
            zone_id,
            "device_overdue",
            88,
            f"device_overdue:{assignment['device_id']}",
            "Sensor readings are overdue. Check probe power and sampling status.",
            {"device_uid": assignment["device_uid"], "last_seen_at": assignment.get("last_seen_at")},
        )
    elif assignment:
        _resolve_alert(zone_id, f"device_overdue:{assignment['device_id']}")

    if failed_contacts:
        for fc in failed_contacts:
            _upsert_alert(
                zone_id,
                "probe_contact",
                95,
                f"probe_contact:{fc['channel']}",
                f"Inspect soil contact for {fc['channel']} and run a fresh contact check.",
                {"channel": fc["channel"], "verdict": fc["verdict"], "tested_at": fc["tested_at"]},
            )
    else:
        for ct in contact_tests:
            _resolve_alert(zone_id, f"probe_contact:{ct['channel']}")

    if forecast["status"] == "expired":
        _upsert_alert(
            zone_id,
            "weather_expired",
            60,
            "weather_expired",
            "Weather forecast has expired. Refresh weather before relying on rain deferral.",
            {"expires_at": forecast["expires_at"]},
        )
    elif forecast["status"] == "fresh":
        _resolve_alert(zone_id, "weather_expired")

    # Fertilizer overdue/due alerts (NEVER auto-complete)
    overdue_nutr = db.fetch_all(
        "SELECT id, stage_name, product_name, due_date, planned_mass_kg FROM nutrient_plans WHERE zone_id = ? AND status IN ('upcoming', 'due', 'deferred', 'partially_applied') AND due_date IS NOT NULL AND due_date <= ?",
        (zone_id, local_today),
    )
    for np in overdue_nutr:
        new_status = "overdue" if np["due_date"] < local_today else "due"
        db.execute("UPDATE nutrient_plans SET status = ?, updated_at = ? WHERE id = ?", (new_status, utc_now_iso(), np["id"]))
        _upsert_alert(
            zone_id,
            "fertilizer_due",
            65,
            f"nutrient:{np['id']}",
            f"Fertilizer task {new_status}: {np['product_name']} ({np['stage_name']}).",
            {"due_date": np["due_date"], "planned_mass_kg": np["planned_mass_kg"]},
        )

    open_alerts = db.fetch_all(
        "SELECT * FROM alerts WHERE zone_id = ? AND status != 'resolved' ORDER BY priority DESC, first_seen_at DESC",
        (zone_id,),
    )

    has_soil_test = bool(db.fetch_one("SELECT id FROM soil_tests WHERE zone_id = ? LIMIT 1", (zone_id,)))
    has_approved_plan = bool(db.fetch_one("SELECT id FROM nutrient_plans WHERE zone_id = ? AND approved = 1 LIMIT 1", (zone_id,)))
    flow_lps = float(latest_flow["flow_lps"]) if latest_flow else None

    readiness = {
        "monitoring": {
            "ready": bool(season is not None),
            "missing": [] if season is not None else ["active_season"],
        },
        "water_advice": {
            "ready": bool(
                season
                and crop_params
                and crop_params.approved
                and soil_profile
                and soil_profile.get("approved")
                and zone.get("starting_deficit_mm") is not None
                and assignment is not None
            ),
            "missing": [
                k
                for k, ok in [
                    ("active_season", bool(season)),
                    ("approved_crop_profile", bool(crop_params and crop_params.approved)),
                    ("approved_soil_profile", bool(soil_profile and soil_profile.get("approved"))),
                    ("starting_balance", zone.get("starting_deficit_mm") is not None),
                    ("paired_controller", assignment is not None),
                ]
                if not ok
            ],
        },
        "pump_duration": {
            "ready": bool(flow_lps is not None and pump and pump.get("efficiency_verified")),
            "missing": [
                k
                for k, ok in [
                    ("pump_configuration", bool(pump)),
                    ("measured_flow_rate", flow_lps is not None),
                    ("verified_efficiency", bool(pump and pump.get("efficiency_verified"))),
                ]
                if not ok
            ],
        },
        "fertilizer_planning": {
            "ready": bool(has_soil_test and has_approved_plan),
            "missing": [
                k
                for k, ok in [
                    ("soil_test_report", has_soil_test),
                    ("approved_nutrient_plan", has_approved_plan),
                ]
                if not ok
            ],
        },
    }

    last_measured_at = latest_readings[0]["observed_at"] if latest_readings else None

    return {
        "zone_id": zone_id,
        "field_id": zone["field_id"],
        "field_name": zone["field_name"],
        "zone_name": zone["name"],
        "farm_name": owner.get("farm_name") or "My Farm",
        "timezone": tz_name,
        "local_date": local_today,
        "area_value": zone.get("area_value"),
        "area_unit": zone.get("area_unit"),
        "area_sqm": zone["area_sqm"],
        "area_acres": round(sqm_to_acres(float(zone["area_sqm"])), 3),
        "soil_type": zone.get("soil_type"),
        "season": season,
        "stage": stage_info.__dict__ if stage_info else None,
        "decision_code": decision_code,
        "decision_source": decision_source,
        "reason_codes": reason_codes,
        "sync_status": {
            "mode": "remote",
            "farm_link_status": farm_link_status,
            "farm_link_lost": farm_link_lost,
            "last_controller_sync_at": assignment.get("last_seen_at") if assignment else owner.get("last_controller_sync_at"),
            "last_measurement_at": last_measured_at,
            "pending_controller_changes": pending_controller_count,
            "controller_queue_depth": assignment.get("queue_depth") if assignment else None,
            "controller_queue_capacity": assignment.get("queue_capacity") if assignment else None,
            "controller_lost_intervals": assignment.get("lost_intervals") if assignment else None,
            "local_access_url": owner.get("local_access_url"),
        },
        "water_summary": water_summary,
        "pump": {
            "configured": bool(pump),
            "name": pump["name"] if pump else None,
            "irrigation_method": pump["irrigation_method"] if pump else None,
            "efficiency_verified": bool(pump and pump.get("efficiency_verified")),
            "application_efficiency": pump["application_efficiency"] if pump else None,
            "flow_lps": flow_lps,
            "flow_measured_on": latest_flow["measured_on"] if latest_flow else None,
            "power_window_count": power_window_count,
        },
        "device": assignment,
        "readings": latest_readings,
        "contact_tests": contact_tests,
        "forecast": forecast,
        "alerts": open_alerts,
        "readiness": readiness,
        "generated_at": generated_at,
        "valid_until": valid_until,
        "next_check_at": next_check_at,
        "rule_version": rule_version,
    }
