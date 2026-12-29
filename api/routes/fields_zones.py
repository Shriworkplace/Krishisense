"""Single-farm plot, season, record, alert, weather, import, and export routes (Option C)."""

from __future__ import annotations

import csv
import io
import json
from datetime import date, timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import Response

from api.auth import canonical_payload_hash, get_owner_settings, owner_dep, require_zone
from api.db import db, new_id, utc_now_iso
from api.domain.csv_import import validate_daily_csv
from api.domain.nutrition import compute_applied_nutrients
from api.domain.units import area_to_sqm, litres_to_depth_mm, safe_csv_cell, sqm_to_acres
from api.jobs.recalculate import compute_zone_summary, local_today_for_tz
from api.jobs.weather import fetch_and_store_forecast, get_latest_forecast
from api.schemas import (
    AlertResponseRequest,
    ApplicationCreateRequest,
    FieldCreateRequest,
    ImportCommitRequest,
    ImportValidateRequest,
    IrrigationCreateRequest,
    ObservationCreateRequest,
    PumpConfigRequest,
    SeasonCloseRequest,
    SeasonCreateRequest,
    SoilTestCreateRequest,
    StartingBalanceRequest,
)

router = APIRouter(tags=["fields", "zones", "records"])


def _check_idempotency(table: str, client_mutation_id: str, payload_hash: str) -> dict[str, Any] | None:
    existing = db.fetch_one(f"SELECT * FROM {table} WHERE client_mutation_id = ?", (client_mutation_id,))
    if not existing:
        return None
    if existing.get("payload_hash") != payload_hash:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "mutation_id_payload_conflict",
                "field": "client_mutation_id",
                "action": "Do not reuse a mutation identifier with different data.",
            },
        )
    return existing


@router.get("/fields")
def list_fields(_owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    rows = db.fetch_all(
        """
        SELECT f.*, z.id AS zone_id, z.name AS zone_name, z.area_sqm AS zone_area_sqm,
               (SELECT s.crop_name FROM seasons s WHERE s.zone_id = z.id ORDER BY CASE s.status WHEN 'active' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END, s.created_at DESC LIMIT 1) AS active_crop_name,
               (SELECT s.status FROM seasons s WHERE s.zone_id = z.id ORDER BY CASE s.status WHEN 'active' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END, s.created_at DESC LIMIT 1) AS active_season_status,
               (SELECT d.decision_code FROM decisions d WHERE d.zone_id = z.id AND d.is_active = 1 ORDER BY d.generated_at DESC LIMIT 1) AS last_decision_code,
               (SELECT d.generated_at FROM decisions d WHERE d.zone_id = z.id AND d.is_active = 1 ORDER BY d.generated_at DESC LIMIT 1) AS last_decision_at
        FROM fields f
        JOIN zones z ON z.field_id = f.id
        ORDER BY f.created_at ASC, z.created_at ASC
        """
    )
    return {"fields": rows}


@router.post("/fields", status_code=status.HTTP_201_CREATED)
def create_field(payload: FieldCreateRequest, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    area_sqm = area_to_sqm(payload.area_value, payload.area_unit)
    now = utc_now_iso()
    soil_profile_id = None
    if payload.field_capacity_m3_m3 is not None or payload.wilting_point_m3_m3 is not None or payload.soil_type:
        if (
            payload.field_capacity_m3_m3 is not None
            and payload.wilting_point_m3_m3 is not None
            and payload.field_capacity_m3_m3 <= payload.wilting_point_m3_m3
        ):
            raise HTTPException(
                status_code=400,
                detail={"code": "invalid_soil_water_limits", "field": "field_capacity_m3_m3", "action": "Field capacity must be greater than wilting point."},
            )
        soil_profile_id = new_id("sol")
        approved = bool(payload.field_capacity_m3_m3 is not None and payload.wilting_point_m3_m3 is not None and payload.soil_profile_source)
        db.execute(
            """
            INSERT INTO soil_profiles (
                id, name, soil_type, depth_m, restrictions, field_capacity_m3_m3,
                wilting_point_m3_m3, source, sample_date, version, approved, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '1.0', ?, ?)
            """,
            (
                soil_profile_id,
                f"{payload.name.strip()} soil",
                (payload.soil_type or "Unspecified").strip(),
                payload.soil_depth_m,
                payload.restrictions,
                payload.field_capacity_m3_m3,
                payload.wilting_point_m3_m3,
                payload.soil_profile_source,
                local_today_for_tz(get_owner_settings().get("timezone")),
                1 if approved else 0,
                now,
            ),
        )

    field_id = new_id("fld")
    zone_id = new_id("zon")
    db.execute(
        """
        INSERT INTO fields (
            id, name, latitude, longitude, area_value, area_unit, area_sqm,
            soil_type, soil_depth_m, restrictions, soil_profile_id, created_at, updated_at, revision
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        """,
        (field_id, payload.name.strip(), payload.latitude, payload.longitude, payload.area_value, payload.area_unit, round(area_sqm, 3), payload.soil_type.strip() if payload.soil_type else None, payload.soil_depth_m, payload.restrictions, soil_profile_id, now, now),
    )
    db.execute(
        "INSERT INTO zones (id, field_id, name, area_sqm, soil_profile_id, created_at, updated_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, 1)",
        (zone_id, field_id, (payload.zone_name or payload.name).strip(), round(area_sqm, 3), soil_profile_id, now, now),
    )
    db.record_audit_and_sync(
        zone_id=zone_id,
        action="field.created",
        entity_type="field",
        entity_id=field_id,
        payload={"field_id": field_id, "zone_id": zone_id, "name": payload.name.strip(), "area_sqm": round(area_sqm, 3)},
    )
    zone = require_zone(zone_id)
    summary = compute_zone_summary(zone, persist_mirror_if_empty=True)
    return {"field_id": field_id, "zone_id": zone_id, "summary": summary}


@router.post("/zones/{zone_id}/seasons", status_code=status.HTTP_201_CREATED)
def create_season(zone_id: str, payload: SeasonCreateRequest, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    zone = require_zone(zone_id)
    try:
        date.fromisoformat(payload.sowing_date)
    except ValueError:
        raise HTTPException(status_code=400, detail={"code": "invalid_sowing_date", "field": "sowing_date", "action": "Use YYYY-MM-DD format."})

    if payload.status == "active":
        active_existing = db.fetch_one("SELECT id, crop_name FROM seasons WHERE zone_id = ? AND status = 'active'", (zone_id,))
        if active_existing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={"code": "active_season_exists", "field": "status", "action": f"Close the active season ({active_existing['crop_name']}) before starting a new active season."},
            )

    now = utc_now_iso()
    season_id = new_id("sea")
    db.execute(
        """
        INSERT INTO seasons (
            id, zone_id, crop_code, crop_name, variety, sowing_date, season_label,
            planting_method, planting_conditions, status, created_at, updated_at, revision
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        """,
        (season_id, zone_id, payload.crop_code.strip(), payload.crop_name.strip(), payload.variety.strip() if payload.variety else None, payload.sowing_date, payload.season_label, payload.planting_method, payload.planting_conditions, payload.status, now, now),
    )
    db.record_audit_and_sync(
        zone_id=zone_id,
        action="season.created",
        entity_type="season",
        entity_id=season_id,
        payload={"season_id": season_id, "crop_code": payload.crop_code, "crop_name": payload.crop_name, "sowing_date": payload.sowing_date, "status": payload.status},
    )
    summary = compute_zone_summary(zone, persist_mirror_if_empty=True)
    return {"season_id": season_id, "readiness": summary["readiness"], "summary": summary}


@router.get("/zones/{zone_id}/seasons")
def list_seasons(zone_id: str, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    require_zone(zone_id)
    return {"seasons": db.fetch_all("SELECT * FROM seasons WHERE zone_id = ? ORDER BY sowing_date DESC, created_at DESC", (zone_id,))}


@router.post("/zones/{zone_id}/seasons/{season_id}/close")
def close_season(zone_id: str, season_id: str, payload: SeasonCloseRequest, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    require_zone(zone_id)
    season = db.fetch_one("SELECT * FROM seasons WHERE id = ? AND zone_id = ?", (season_id, zone_id))
    if not season:
        raise HTTPException(status_code=404, detail={"code": "season_not_found", "field": "season_id", "action": "Select a valid season."})
    try:
        if date.fromisoformat(payload.actual_harvest_date) < date.fromisoformat(season["sowing_date"]):
            raise ValueError("before_sowing")
    except ValueError:
        raise HTTPException(status_code=400, detail={"code": "invalid_harvest_date", "field": "actual_harvest_date", "action": "Harvest date cannot precede sowing date."})
    db.execute(
        "UPDATE seasons SET status = 'closed', actual_harvest_date = ?, updated_at = ?, revision = revision + 1 WHERE id = ?",
        (payload.actual_harvest_date, utc_now_iso(), season_id),
    )
    db.record_audit_and_sync(
        zone_id=zone_id,
        action="season.closed",
        entity_type="season",
        entity_id=season_id,
        operation="update",
        reason=payload.reason,
        payload={"season_id": season_id, "status": "closed", "actual_harvest_date": payload.actual_harvest_date},
    )
    return {"season_id": season_id, "status": "closed", "actual_harvest_date": payload.actual_harvest_date}


@router.post("/zones/{zone_id}/pump")
def configure_pump(zone_id: str, payload: PumpConfigRequest, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    zone = require_zone(zone_id)
    now = utc_now_iso()
    flow_lps = payload.flow_lps
    if flow_lps is None and payload.collected_volume_l and payload.elapsed_seconds:
        flow_lps = payload.collected_volume_l / payload.elapsed_seconds
    pump_id = zone.get("pump_id")
    if pump_id:
        db.execute(
            "UPDATE pumps SET name = ?, irrigation_method = ?, application_efficiency = ?, efficiency_verified = ?, max_runtime_minutes = ?, updated_at = ?, revision = revision + 1 WHERE id = ?",
            (payload.name.strip(), payload.irrigation_method.strip(), payload.application_efficiency, 1 if (payload.efficiency_verified and payload.application_efficiency) else 0, payload.max_runtime_minutes, now, pump_id),
        )
    else:
        pump_id = new_id("pmp")
        db.execute(
            "INSERT INTO pumps (id, name, irrigation_method, application_efficiency, efficiency_verified, max_runtime_minutes, created_at, updated_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)",
            (pump_id, payload.name.strip(), payload.irrigation_method.strip(), payload.application_efficiency, 1 if (payload.efficiency_verified and payload.application_efficiency) else 0, payload.max_runtime_minutes, now, now),
        )
    db.execute("UPDATE zones SET pump_id = ?, irrigation_method = ?, area_served_sqm = COALESCE(?, area_served_sqm), updated_at = ? WHERE id = ?", (pump_id, payload.irrigation_method.strip(), payload.area_served_sqm, now, zone_id))
    if flow_lps and flow_lps > 0:
        db.execute(
            "INSERT INTO flow_tests (id, pump_id, flow_lps, method, collected_volume_l, elapsed_seconds, measured_on, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (new_id("flw"), pump_id, round(flow_lps, 4), payload.flow_method or "measured", payload.collected_volume_l, payload.elapsed_seconds, payload.flow_measured_on or local_today_for_tz(get_owner_settings().get("timezone")), now),
        )
    if payload.power_windows:
        db.execute("DELETE FROM power_windows WHERE pump_id = ?", (pump_id,))
        for pw in payload.power_windows:
            db.execute(
                "INSERT INTO power_windows (id, pump_id, weekday, exception_date, is_available, start_time, end_time, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (new_id("pww"), pump_id, pw.get("weekday"), pw.get("exception_date"), 1 if pw.get("is_available", True) else 0, str(pw.get("start_time", "00:00")), str(pw.get("end_time", "00:00")), pw.get("notes"), now),
            )
    db.record_audit_and_sync(
        zone_id=zone_id,
        action="pump.configured",
        entity_type="pump",
        entity_id=pump_id,
        operation="update",
        payload={"flow_lps": round(flow_lps, 4) if flow_lps else None, "application_efficiency": payload.application_efficiency, "efficiency_verified": payload.efficiency_verified},
    )
    return {"pump_id": pump_id, "flow_lps": round(flow_lps, 4) if flow_lps else None, "summary": compute_zone_summary(require_zone(zone_id))}


@router.post("/zones/{zone_id}/starting-balance")
def set_starting_balance(zone_id: str, payload: StartingBalanceRequest, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    require_zone(zone_id)
    db.execute(
        "UPDATE zones SET starting_deficit_mm = ?, starting_deficit_date = ?, starting_deficit_source = ?, updated_at = ? WHERE id = ?",
        (payload.starting_deficit_mm, payload.starting_deficit_date, payload.source.strip(), utc_now_iso(), zone_id),
    )
    db.record_audit_and_sync(
        zone_id=zone_id,
        action="zone.starting_balance_set",
        entity_type="zone",
        entity_id=zone_id,
        operation="update",
        payload=payload.model_dump(),
    )
    return {"summary": compute_zone_summary(require_zone(zone_id))}


@router.get("/zones/{zone_id}/today")
def get_zone_today(zone_id: str, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    return compute_zone_summary(require_zone(zone_id), persist_mirror_if_empty=True)


@router.get("/zones/{zone_id}/readings")
def get_zone_readings(zone_id: str, channel: str | None = None, limit: int = Query(default=100, ge=1, le=500), _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    require_zone(zone_id)
    if channel:
        rows = db.fetch_all("SELECT * FROM readings WHERE zone_id = ? AND channel = ? ORDER BY observed_at DESC LIMIT ?", (zone_id, channel, limit))
    else:
        rows = db.fetch_all("SELECT * FROM readings WHERE zone_id = ? ORDER BY observed_at DESC LIMIT ?", (zone_id, limit))
    return {"readings": rows}


@router.get("/zones/{zone_id}/forecast")
def get_zone_forecast(zone_id: str, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    require_zone(zone_id)
    return get_latest_forecast(zone_id)


@router.post("/zones/{zone_id}/forecast/refresh")
def refresh_zone_forecast(zone_id: str, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    zone = require_zone(zone_id)
    owner = get_owner_settings()
    lat = zone.get("field_lat") if zone.get("field_lat") is not None else owner.get("latitude")
    lon = zone.get("field_lon") if zone.get("field_lon") is not None else owner.get("longitude")
    if lat is None or lon is None:
        raise HTTPException(
            status_code=400,
            detail={"code": "coordinates_missing", "field": "latitude", "action": "Add your location coordinates in Farm settings to fetch weather."},
        )
    res = fetch_and_store_forecast(
        zone_id=zone_id,
        latitude=float(lat),
        longitude=float(lon),
        timezone_name=owner.get("timezone") or "Asia/Kolkata",
    )
    return {"refresh_result": res, "forecast": get_latest_forecast(zone_id)}


@router.get("/zones/{zone_id}/plan")
def get_zone_plan(zone_id: str, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    zone = require_zone(zone_id)
    owner = get_owner_settings()
    forecast = get_latest_forecast(zone_id)
    summary = compute_zone_summary(zone, persist_mirror_if_empty=False)
    local_today = date.fromisoformat(local_today_for_tz(owner.get("timezone")))
    fx_by_date = {d["valid_date"]: d for d in forecast["days"]}
    nutrient_due = db.fetch_all("SELECT id, due_date, stage_name, product_name, status, planned_mass_kg FROM nutrient_plans WHERE zone_id = ?", (zone_id,))
    nutr_by_date: dict[str, list[dict[str, Any]]] = {}
    for np in nutrient_due:
        if np.get("due_date"):
            nutr_by_date.setdefault(np["due_date"], []).append(np)
    rows = []
    for offset in range(7):
        d = (local_today + timedelta(days=offset)).isoformat()
        fx = fx_by_date.get(d)
        tasks: list[str] = []
        if offset == 0 and summary["decision_code"] in ("water_needed_today", "wait_for_rain", "check_the_field", "irrigation_recorded"):
            tasks.append(summary["decision_code"])
        for np in nutr_by_date.get(d, []):
            tasks.append(f"fertilizer:{np['product_name']}:{np['status']}")
        rows.append({
            "date": d,
            "forecast_available": fx is not None,
            "forecast_status": forecast["status"],
            "temp_min_c": fx["temp_min_c"] if fx else None,
            "temp_max_c": fx["temp_max_c"] if fx else None,
            "precip_probability_max_pct": fx["precip_probability_max_pct"] if fx else None,
            "precip_sum_mm": fx["precip_sum_mm"] if fx else None,
            "et0_mm": fx["et0_mm"] if fx else None,
            "proposed_tasks": tasks,
            "provisional": True,
        })
    return {
        "forecast_status": forecast["status"],
        "provider": forecast["provider"],
        "attribution": forecast["attribution"],
        "fetched_at": forecast["fetched_at"],
        "expires_at": forecast["expires_at"],
        "days": rows,
    }


@router.post("/zones/{zone_id}/observations", status_code=status.HTTP_201_CREATED)
def create_observation(zone_id: str, payload: ObservationCreateRequest, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    require_zone(zone_id)
    p_hash = canonical_payload_hash(payload.model_dump())
    now = utc_now_iso()

    if payload.observation_type == "rain":
        dup = _check_idempotency("rain_observations", payload.client_mutation_id, p_hash)
        if dup:
            return {"status": "duplicate", "observation_type": "rain", "id": dup["id"], "controller_sync_status": dup["controller_sync_status"]}
        if payload.value is None or payload.value < 0:
            raise HTTPException(status_code=400, detail={"code": "invalid_rain_amount", "field": "value", "action": "Enter rainfall in millimetres (0 or greater)."})
        obs_id = new_id("rn")
        db.execute(
            """
            INSERT INTO rain_observations (
                id, zone_id, season_id, local_date, amount_mm, is_confirmed_zero,
                observer_source, notes, controller_sync_status, client_mutation_id, payload_hash, revision, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'waiting_for_controller', ?, ?, 1, ?)
            """,
            (obs_id, zone_id, payload.season_id, payload.local_date, payload.value, 1 if (payload.is_confirmed_zero or payload.value == 0) else 0, payload.source, payload.notes, payload.client_mutation_id, p_hash, now),
        )
        db.record_audit_and_sync(
            zone_id=zone_id,
            action="observation.rain_recorded",
            entity_type="rain_observation",
            entity_id=obs_id,
            client_mutation_id=payload.client_mutation_id,
            payload=payload.model_dump(),
        )
        return {"status": "committed", "controller_sync_status": "waiting_for_controller", "id": obs_id}

    if payload.observation_type == "stage":
        dup = _check_idempotency("stage_observations", payload.client_mutation_id, p_hash)
        if dup:
            return {"status": "duplicate", "observation_type": "stage", "id": dup["id"], "controller_sync_status": dup["controller_sync_status"]}
        if not payload.season_id or not payload.observed_stage:
            raise HTTPException(status_code=400, detail={"code": "stage_details_required", "field": "observed_stage", "action": "Select a season and enter the observed crop stage."})
        obs_id = new_id("stg")
        db.execute(
            """
            INSERT INTO stage_observations (
                id, zone_id, season_id, observed_date, observed_stage, notes, source,
                controller_sync_status, client_mutation_id, payload_hash, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting_for_controller', ?, ?, ?)
            """,
            (obs_id, zone_id, payload.season_id, payload.local_date, payload.observed_stage.strip(), payload.notes, payload.source, payload.client_mutation_id, p_hash, now),
        )
        db.record_audit_and_sync(
            zone_id=zone_id,
            action="observation.stage_recorded",
            entity_type="stage_observation",
            entity_id=obs_id,
            client_mutation_id=payload.client_mutation_id,
            payload=payload.model_dump(),
        )
        return {"status": "committed", "controller_sync_status": "waiting_for_controller", "id": obs_id}

    obs_id = new_id("rdg")
    ch_map = {
        "moisture": f"manual_moisture_{int(payload.depth_cm)}cm" if payload.depth_cm else "manual_moisture",
        "soil_temp": f"manual_soil_temp_{int(payload.depth_cm)}cm" if payload.depth_cm else "manual_soil_temp",
        "air": "manual_air",
        "field_note": "field_note",
    }
    ch = ch_map[payload.observation_type]
    db.execute(
        "INSERT INTO readings (id, zone_id, channel, depth_cm, observed_at, local_date, value, unit, quality, reason, source, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'valid', ?, ?, ?)",
        (obs_id, zone_id, ch, payload.depth_cm, payload.observed_at or now, payload.local_date, payload.value, payload.unit or "note", payload.notes, payload.source, now),
    )
    db.record_audit_and_sync(
        zone_id=zone_id,
        action="observation.manual_recorded",
        entity_type="reading",
        entity_id=obs_id,
        client_mutation_id=payload.client_mutation_id,
        payload=payload.model_dump(),
    )
    return {"status": "committed", "controller_sync_status": "waiting_for_controller", "id": obs_id}


@router.post("/zones/{zone_id}/irrigations", status_code=status.HTTP_201_CREATED)
def record_irrigation(zone_id: str, payload: IrrigationCreateRequest, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    zone = require_zone(zone_id)
    p_hash = canonical_payload_hash(payload.model_dump())
    dup = _check_idempotency("irrigation_events", payload.client_mutation_id, p_hash)
    if dup:
        return {"status": "duplicate", "id": dup["id"], "controller_sync_status": dup["controller_sync_status"], "record": dup}

    if not db.fetch_one("SELECT id FROM seasons WHERE id = ? AND zone_id = ?", (payload.season_id, zone_id)):
        raise HTTPException(status_code=404, detail={"code": "season_not_found", "field": "season_id", "action": "Select a valid season."})

    volume_l = payload.volume_l
    depth_mm = payload.depth_mm
    flow_snapshot = payload.flow_lps
    is_estimate = False
    confirmation_status = "settling"

    if payload.measurement_method == "meter":
        if payload.meter_start_l is not None and payload.meter_end_l is not None:
            if payload.meter_end_l < payload.meter_start_l:
                raise HTTPException(status_code=400, detail={"code": "meter_reset_detected", "field": "meter_end_l", "action": "End meter total cannot be below start total."})
            volume_l = payload.meter_end_l - payload.meter_start_l
        if volume_l is None:
            raise HTTPException(status_code=400, detail={"code": "meter_volume_required", "field": "volume_l", "action": "Enter meter volume or start and end totals."})
        depth_mm = litres_to_depth_mm(volume_l, payload.area_served_sqm)
    elif payload.measurement_method == "volume":
        if volume_l is None:
            raise HTTPException(status_code=400, detail={"code": "volume_required", "field": "volume_l", "action": "Enter water volume in litres."})
        depth_mm = litres_to_depth_mm(volume_l, payload.area_served_sqm)
    elif payload.measurement_method == "depth":
        if depth_mm is None:
            raise HTTPException(status_code=400, detail={"code": "depth_required", "field": "depth_mm", "action": "Enter applied depth in millimetres."})
        volume_l = depth_mm * payload.area_served_sqm
    elif payload.measurement_method == "duration_verified_flow":
        if payload.duration_seconds is None:
            raise HTTPException(status_code=400, detail={"code": "duration_required", "field": "duration_seconds", "action": "Enter pumping duration."})
        if flow_snapshot is None and zone.get("pump_id"):
            ft = db.fetch_one("SELECT flow_lps FROM flow_tests WHERE pump_id = ? ORDER BY measured_on DESC LIMIT 1", (zone["pump_id"],))
            if ft:
                flow_snapshot = float(ft["flow_lps"])
        if flow_snapshot is None or flow_snapshot <= 0:
            raise HTTPException(status_code=400, detail={"code": "verified_flow_missing", "field": "flow_lps", "action": "Measure flow or log duration only."})
        volume_l = payload.duration_seconds * flow_snapshot
        depth_mm = litres_to_depth_mm(volume_l, payload.area_served_sqm)
        is_estimate = True
    else:
        if payload.duration_seconds is None:
            raise HTTPException(status_code=400, detail={"code": "duration_required", "field": "duration_seconds", "action": "Enter pumping duration."})
        confirmation_status = "incomplete"
        is_estimate = True

    same_day = db.fetch_one("SELECT id FROM irrigation_events WHERE zone_id = ? AND season_id = ? AND local_date = ? LIMIT 1", (zone_id, payload.season_id, payload.local_date))
    reconciliation_status = "needs_confirmation" if same_day else "standalone"
    now = utc_now_iso()
    irr_id = new_id("irr")
    db.execute(
        """
        INSERT INTO irrigation_events (
            id, zone_id, season_id, local_date, started_at, ended_at, area_served_sqm,
            measurement_method, depth_basis, volume_l, depth_mm, duration_seconds,
            flow_lps_snapshot, meter_start_l, meter_end_l, confirmation_status,
            reconciliation_status, controller_sync_status, is_estimate, notes,
            client_mutation_id, payload_hash, revision, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting_for_controller', ?, ?, ?, ?, 1, ?)
        """,
        (irr_id, zone_id, payload.season_id, payload.local_date, payload.started_at, payload.ended_at or now, payload.area_served_sqm, payload.measurement_method, payload.depth_basis or "gross", round(volume_l, 2) if volume_l is not None else None, round(depth_mm, 3) if depth_mm is not None else None, payload.duration_seconds, flow_snapshot, payload.meter_start_l, payload.meter_end_l, confirmation_status, reconciliation_status, 1 if is_estimate else 0, payload.notes, payload.client_mutation_id, p_hash, now),
    )
    db.record_audit_and_sync(
        zone_id=zone_id,
        action="irrigation.recorded",
        entity_type="irrigation_event",
        entity_id=irr_id,
        client_mutation_id=payload.client_mutation_id,
        payload={**payload.model_dump(), "volume_l": round(volume_l, 2) if volume_l is not None else None, "depth_mm": round(depth_mm, 3) if depth_mm is not None else None},
    )
    return {
        "status": "committed",
        "controller_sync_status": "waiting_for_controller",
        "id": irr_id,
        "client_mutation_id": payload.client_mutation_id,
        "confirmation_status": confirmation_status,
        "reconciliation_status": reconciliation_status,
        "volume_l": round(volume_l, 2) if volume_l is not None else None,
        "depth_mm": round(depth_mm, 3) if depth_mm is not None else None,
        "summary": compute_zone_summary(zone),
    }


@router.post("/zones/{zone_id}/soil-tests", status_code=status.HTTP_201_CREATED)
def create_soil_test(zone_id: str, payload: SoilTestCreateRequest, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    require_zone(zone_id)
    p_hash = canonical_payload_hash(payload.model_dump())
    dup = _check_idempotency("soil_tests", payload.client_mutation_id, p_hash)
    if dup:
        return {"status": "duplicate", "id": dup["id"], "controller_sync_status": dup["controller_sync_status"]}
    st_id = new_id("st")
    db.execute(
        """
        INSERT INTO soil_tests (
            id, zone_id, sample_date, source, sample_depth_cm, nutrients_json,
            recommended_dose_json, recommendation_source, recommendation_approved, notes,
            controller_sync_status, client_mutation_id, payload_hash, revision, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'waiting_for_controller', ?, ?, 1, ?)
        """,
        (st_id, zone_id, payload.sample_date, payload.source.strip(), payload.sample_depth_cm, json.dumps(payload.nutrients), json.dumps(payload.recommended_dose) if payload.recommended_dose else None, payload.recommendation_source, payload.notes, payload.client_mutation_id, p_hash, utc_now_iso()),
    )
    db.record_audit_and_sync(zone_id=zone_id, action="soil_test.recorded", entity_type="soil_test", entity_id=st_id, client_mutation_id=payload.client_mutation_id, payload=payload.model_dump())
    return {"status": "committed", "controller_sync_status": "waiting_for_controller", "id": st_id}


@router.get("/zones/{zone_id}/nutrition")
def get_zone_nutrition(zone_id: str, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    require_zone(zone_id)
    soil_tests = db.fetch_all("SELECT * FROM soil_tests WHERE zone_id = ? ORDER BY sample_date DESC, created_at DESC", (zone_id,))
    for st in soil_tests:
        st["nutrients"] = json.loads(st["nutrients_json"]) if st.get("nutrients_json") else []
        st["recommended_dose"] = json.loads(st["recommended_dose_json"]) if st.get("recommended_dose_json") else None
    plans = db.fetch_all("SELECT * FROM nutrient_plans WHERE zone_id = ? ORDER BY due_date ASC, created_at DESC", (zone_id,))
    applications = db.fetch_all("SELECT * FROM applications WHERE zone_id = ? ORDER BY applied_date DESC, created_at DESC", (zone_id,))
    return {
        "soil_tests": soil_tests,
        "plans": plans,
        "applications": applications,
        "totals_accounted_in_plan": {
            "n_kg_applied": round(sum(float(a["n_kg_applied"]) for a in applications), 3),
            "p2o5_kg_applied": round(sum(float(a["p2o5_kg_applied"]) for a in applications), 3),
            "k2o_kg_applied": round(sum(float(a["k2o_kg_applied"]) for a in applications), 3),
        },
    }


@router.post("/zones/{zone_id}/applications", status_code=status.HTTP_201_CREATED)
def record_application(zone_id: str, payload: ApplicationCreateRequest, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    require_zone(zone_id)
    p_hash = canonical_payload_hash(payload.model_dump())
    dup = _check_idempotency("applications", payload.client_mutation_id, p_hash)
    if dup:
        return {"status": "duplicate", "id": dup["id"], "controller_sync_status": dup["controller_sync_status"]}
    n_kg, p_kg, k_kg = compute_applied_nutrients(amount_kg=payload.amount_kg, n_pct=payload.n_pct, p2o5_pct=payload.p2o5_pct, k2o_pct=payload.k2o_pct)
    app_id = new_id("app")
    now = utc_now_iso()
    db.execute(
        """
        INSERT INTO applications (
            id, zone_id, season_id, nutrient_plan_id, applied_date, product_name,
            n_pct, p2o5_pct, k2o_pct, amount_kg, area_sqm, n_kg_applied,
            p2o5_kg_applied, k2o_kg_applied, notes, controller_sync_status,
            client_mutation_id, payload_hash, revision, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting_for_controller', ?, ?, 1, ?)
        """,
        (app_id, zone_id, payload.season_id, payload.nutrient_plan_id, payload.applied_date, payload.product_name.strip(), payload.n_pct, payload.p2o5_pct, payload.k2o_pct, payload.amount_kg, payload.area_sqm, n_kg, p_kg, k_kg, payload.notes, payload.client_mutation_id, p_hash, now),
    )
    db.record_audit_and_sync(zone_id=zone_id, action="fertilizer.applied", entity_type="application", entity_id=app_id, client_mutation_id=payload.client_mutation_id, payload=payload.model_dump())
    return {"status": "committed", "controller_sync_status": "waiting_for_controller", "id": app_id, "n_kg_applied": n_kg, "p2o5_kg_applied": p_kg, "k2o_kg_applied": k_kg}


@router.get("/zones/{zone_id}/history")
def get_zone_history(zone_id: str, season_id: str | None = None, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    require_zone(zone_id)
    if season_id:
        return {
            "irrigations": db.fetch_all("SELECT * FROM irrigation_events WHERE zone_id = ? AND season_id = ? ORDER BY local_date DESC, created_at DESC", (zone_id, season_id)),
            "rain_observations": db.fetch_all("SELECT * FROM rain_observations WHERE zone_id = ? AND (season_id = ? OR season_id IS NULL) ORDER BY local_date DESC, created_at DESC", (zone_id, season_id)),
            "applications": db.fetch_all("SELECT * FROM applications WHERE zone_id = ? AND season_id = ? ORDER BY applied_date DESC, created_at DESC", (zone_id, season_id)),
            "stage_observations": db.fetch_all("SELECT * FROM stage_observations WHERE zone_id = ? AND season_id = ? ORDER BY observed_date DESC, created_at DESC", (zone_id, season_id)),
        }
    return {
        "irrigations": db.fetch_all("SELECT * FROM irrigation_events WHERE zone_id = ? ORDER BY local_date DESC, created_at DESC", (zone_id,)),
        "rain_observations": db.fetch_all("SELECT * FROM rain_observations WHERE zone_id = ? ORDER BY local_date DESC, created_at DESC", (zone_id,)),
        "applications": db.fetch_all("SELECT * FROM applications WHERE zone_id = ? ORDER BY applied_date DESC, created_at DESC", (zone_id,)),
        "stage_observations": db.fetch_all("SELECT * FROM stage_observations WHERE zone_id = ? ORDER BY observed_date DESC, created_at DESC", (zone_id,)),
    }


@router.get("/zones/{zone_id}/compare")
def get_zone_compare(zone_id: str, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    """Compare your own previous seasons and plots only — no other farms."""
    zone = require_zone(zone_id)
    seasons = db.fetch_all("SELECT * FROM seasons WHERE zone_id = ? ORDER BY sowing_date DESC", (zone_id,))
    area_acres = sqm_to_acres(float(zone["area_sqm"]))
    rows = []
    for s in seasons:
        irrs = db.fetch_all("SELECT volume_l, duration_seconds, is_estimate FROM irrigation_events WHERE zone_id = ? AND season_id = ?", (zone_id, s["id"]))
        rains = db.fetch_all("SELECT amount_mm FROM rain_observations WHERE zone_id = ? AND (season_id = ? OR season_id IS NULL)", (zone_id, s["id"]))
        total_litres = sum(float(i["volume_l"] or 0.0) for i in irrs)
        total_hours = sum(float(i["duration_seconds"] or 0.0) for i in irrs) / 3600.0
        rows.append({
            "season_id": s["id"],
            "crop_name": s["crop_name"],
            "status": s["status"],
            "sowing_date": s["sowing_date"],
            "irrigation_count": len(irrs),
            "total_litres": round(total_litres, 1),
            "litres_per_acre": round(total_litres / area_acres, 1) if area_acres > 0 else None,
            "total_pump_hours": round(total_hours, 2),
            "total_observed_rain_mm": round(sum(float(r["amount_mm"] or 0.0) for r in rains), 1) if rains else None,
            "baseline_note": "Your farm history only. Unobserved alternatives are not claimed as savings.",
        })
    return {"zone_id": zone_id, "seasons": rows}


@router.get("/alerts")
def list_alerts(zone_id: str | None = None, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    if zone_id:
        require_zone(zone_id)
        return {"alerts": db.fetch_all("SELECT * FROM alerts WHERE zone_id = ? AND status != 'resolved' ORDER BY priority DESC, first_seen_at DESC", (zone_id,))}
    return {"alerts": db.fetch_all("SELECT * FROM alerts WHERE status != 'resolved' ORDER BY priority DESC, first_seen_at DESC")}


@router.post("/alerts/{alert_id}/responses", status_code=status.HTTP_201_CREATED)
def respond_to_alert(alert_id: str, payload: AlertResponseRequest, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    alert = db.fetch_one("SELECT * FROM alerts WHERE id = ?", (alert_id,))
    if not alert:
        raise HTTPException(status_code=404, detail={"code": "alert_not_found", "field": "alert_id", "action": "Refresh alerts."})
    status_map = {"acknowledge": "acknowledged", "remind_later": "deferred", "cannot_irrigate": "cannot_act"}
    resp_id = new_id("arp")
    db.execute(
        "INSERT INTO alert_responses (id, alert_id, response_type, reason, remind_at, next_window, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (resp_id, alert_id, payload.response_type, payload.reason, payload.remind_at, payload.next_window, utc_now_iso()),
    )
    db.execute("UPDATE alerts SET status = ? WHERE id = ?", (status_map[payload.response_type], alert_id))
    return {"response_id": resp_id, "alert_id": alert_id, "status": status_map[payload.response_type]}


@router.post("/imports/validate")
def validate_csv(payload: ImportValidateRequest, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    require_zone(payload.zone_id)
    season = db.fetch_one("SELECT * FROM seasons WHERE id = ? AND zone_id = ?", (payload.season_id, payload.zone_id))
    if not season:
        raise HTTPException(status_code=404, detail={"code": "season_not_found", "field": "season_id", "action": "Select a valid season."})
    res = validate_daily_csv(
        csv_text=payload.csv_text,
        has_header=payload.has_header,
        column_mapping=payload.column_mapping,
        season_start_date=season["sowing_date"],
        season_end_date=season.get("actual_harvest_date"),
    )
    dup = db.fetch_one("SELECT id FROM imports WHERE zone_id = ? AND season_id = ? AND content_hash = ? AND status = 'committed'", (payload.zone_id, payload.season_id, res.content_hash))
    imp_id = new_id("imp")
    status_str = "validated" if not res.errors and not dup else "rejected"
    db.execute(
        "INSERT INTO imports (id, zone_id, season_id, content_hash, filename, mapping_json, status, validation_errors_json, rows_json, row_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (imp_id, payload.zone_id, payload.season_id, res.content_hash, payload.filename, json.dumps({"probe_depth_cm": payload.probe_depth_cm, "irrigation_basis": payload.irrigation_basis}), status_str, json.dumps([e.__dict__ for e in res.errors]), json.dumps(res.valid_rows), len(res.valid_rows), utc_now_iso()),
    )
    return {"import_id": imp_id, "content_hash": res.content_hash, "status": status_str, "row_count": len(res.valid_rows), "duplicate_import_id": dup["id"] if dup else None, "errors": [e.__dict__ for e in res.errors], "preview_rows": res.valid_rows[:20]}


@router.post("/imports/{import_id}/commit")
def commit_csv(import_id: str, payload: ImportCommitRequest, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    imp = db.fetch_one("SELECT * FROM imports WHERE id = ?", (import_id,))
    if not imp:
        raise HTTPException(status_code=404, detail={"code": "import_not_found", "field": "import_id", "action": "Validate the CSV again."})
    zone = require_zone(imp["zone_id"])
    if imp["status"] == "committed":
        return {"import_id": import_id, "status": "already_committed"}
    if imp["status"] != "validated" or imp["content_hash"] != payload.content_hash:
        raise HTTPException(status_code=409, detail={"code": "import_not_committable", "field": "content_hash", "action": "Re-validate the unchanged CSV."})
    rows = json.loads(imp["rows_json"] or "[]")
    mapping = json.loads(imp["mapping_json"] or "{}")
    now = utc_now_iso()
    rain_c = irr_c = moist_c = 0
    for row in rows:
        d = row["date"]
        if row.get("rain_mm") is not None:
            db.execute(
                "INSERT INTO rain_observations (id, zone_id, season_id, local_date, amount_mm, is_confirmed_zero, observer_source, notes, controller_sync_status, revision, created_at) VALUES (?, ?, ?, ?, ?, ?, 'csv_import', ?, 'waiting_for_controller', 1, ?)",
                (new_id("rn"), imp["zone_id"], imp["season_id"], d, float(row["rain_mm"]), 1 if float(row["rain_mm"]) == 0 else 0, imp.get("filename"), now),
            )
            rain_c += 1
        if row.get("irrigation_mm") is not None and float(row["irrigation_mm"]) > 0:
            basis = mapping.get("irrigation_basis")
            db.execute(
                "INSERT INTO irrigation_events (id, zone_id, season_id, local_date, area_served_sqm, measurement_method, depth_basis, depth_mm, volume_l, confirmation_status, reconciliation_status, controller_sync_status, is_estimate, notes, revision, created_at) VALUES (?, ?, ?, ?, ?, 'depth', ?, ?, ?, ?, 'standalone', 'waiting_for_controller', 0, ?, 1, ?)",
                (new_id("irr"), imp["zone_id"], imp["season_id"], d, float(zone["area_sqm"]), basis if basis in ("net", "gross") else None, float(row["irrigation_mm"]), float(row["irrigation_mm"]) * float(zone["area_sqm"]), "confirmed" if basis in ("net", "gross") else "incomplete", f"CSV import: {imp.get('filename') or import_id}", now),
            )
            irr_c += 1
        if row.get("soil_moisture_m3_per_m3") is not None:
            depth = mapping.get("probe_depth_cm")
            ch = f"imported_moisture_{int(depth)}cm" if depth else "imported_moisture"
            db.execute(
                "INSERT INTO readings (id, zone_id, channel, depth_cm, observed_at, local_date, value, unit, quality, source, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'm3/m3', ?, 'csv_import', ?)",
                (new_id("rdg"), imp["zone_id"], ch, depth, f"{d}T12:00:00Z", d, float(row["soil_moisture_m3_per_m3"]), "valid" if depth else "unverified_depth", now),
            )
            moist_c += 1
    db.execute("UPDATE imports SET status = 'committed', committed_at = ? WHERE id = ?", (now, import_id))
    db.record_audit_and_sync(zone_id=imp["zone_id"], action="import.committed", entity_type="import", entity_id=import_id, payload={"rain": rain_c, "irrigations": irr_c, "moisture": moist_c})
    return {"import_id": import_id, "status": "committed", "committed_rain": rain_c, "committed_irrigations": irr_c, "committed_moisture": moist_c}


@router.get("/zones/{zone_id}/export")
def export_csv(zone_id: str, dataset: str = Query(default="irrigations", pattern="^(irrigations|rain|applications|readings|decisions)$"), _owner: dict[str, Any] = Depends(owner_dep)) -> Response:
    zone = require_zone(zone_id)
    buf = io.StringIO()
    writer = csv.writer(buf)
    if dataset == "irrigations":
        rows = db.fetch_all("SELECT local_date, measurement_method, depth_basis, depth_mm, volume_l, duration_seconds, confirmation_status, controller_sync_status, notes FROM irrigation_events WHERE zone_id = ? ORDER BY local_date ASC", (zone_id,))
        writer.writerow(["field_name", "date", "method", "depth_basis", "depth_mm", "volume_l", "duration_seconds", "status", "controller_sync_status", "notes"])
        for r in rows:
            writer.writerow([safe_csv_cell(zone["field_name"]), safe_csv_cell(r["local_date"]), safe_csv_cell(r["measurement_method"]), safe_csv_cell(r["depth_basis"]), r["depth_mm"], r["volume_l"], r["duration_seconds"], safe_csv_cell(r["confirmation_status"]), safe_csv_cell(r["controller_sync_status"]), safe_csv_cell(r["notes"])])
    elif dataset == "rain":
        rows = db.fetch_all("SELECT local_date, amount_mm, is_confirmed_zero, observer_source, controller_sync_status, notes FROM rain_observations WHERE zone_id = ? ORDER BY local_date ASC", (zone_id,))
        writer.writerow(["field_name", "date", "amount_mm", "is_confirmed_zero", "source", "controller_sync_status", "notes"])
        for r in rows:
            writer.writerow([safe_csv_cell(zone["field_name"]), safe_csv_cell(r["local_date"]), r["amount_mm"], r["is_confirmed_zero"], safe_csv_cell(r["observer_source"]), safe_csv_cell(r["controller_sync_status"]), safe_csv_cell(r["notes"])])
    elif dataset == "applications":
        rows = db.fetch_all("SELECT applied_date, product_name, n_pct, p2o5_pct, k2o_pct, amount_kg, n_kg_applied, p2o5_kg_applied, k2o_kg_applied, notes FROM applications WHERE zone_id = ? ORDER BY applied_date ASC", (zone_id,))
        writer.writerow(["field_name", "date", "product_name", "n_pct", "p2o5_pct", "k2o_pct", "amount_kg", "n_kg", "p2o5_kg", "k2o_kg", "notes"])
        for r in rows:
            writer.writerow([safe_csv_cell(zone["field_name"]), safe_csv_cell(r["applied_date"]), safe_csv_cell(r["product_name"]), r["n_pct"], r["p2o5_pct"], r["k2o_pct"], r["amount_kg"], r["n_kg_applied"], r["p2o5_kg_applied"], r["k2o_kg_applied"], safe_csv_cell(r["notes"])])
    elif dataset == "readings":
        rows = db.fetch_all("SELECT observed_at, local_date, channel, depth_cm, value, unit, quality, source FROM readings WHERE zone_id = ? ORDER BY observed_at ASC", (zone_id,))
        writer.writerow(["field_name", "observed_at", "local_date", "channel", "depth_cm", "value", "unit", "quality", "source"])
        for r in rows:
            writer.writerow([safe_csv_cell(zone["field_name"]), safe_csv_cell(r["observed_at"]), safe_csv_cell(r["local_date"]), safe_csv_cell(r["channel"]), r["depth_cm"], r["value"], safe_csv_cell(r["unit"]), safe_csv_cell(r["quality"]), safe_csv_cell(r["source"])])
    else:
        rows = db.fetch_all("SELECT generated_at, source, decision_code, shortage_mm, water_remaining_mm, net_refill_mm, gross_applied_mm, litres_required, pump_hours, forecast_status, rule_version FROM decisions WHERE zone_id = ? ORDER BY generated_at ASC", (zone_id,))
        writer.writerow(["field_name", "generated_at", "source", "decision_code", "shortage_mm", "water_remaining_mm", "net_refill_mm", "gross_applied_mm", "litres_required", "pump_hours", "forecast_status", "rule_version"])
        for r in rows:
            writer.writerow([safe_csv_cell(zone["field_name"]), safe_csv_cell(r["generated_at"]), safe_csv_cell(r["source"]), safe_csv_cell(r["decision_code"]), r["shortage_mm"], r["water_remaining_mm"], r["net_refill_mm"], r["gross_applied_mm"], r["litres_required"], r["pump_hours"], safe_csv_cell(r["forecast_status"]), safe_csv_cell(r["rule_version"])])
    db.record_audit_and_sync(zone_id=zone_id, action="export.downloaded", entity_type="export", entity_id=dataset, queue_for_controller=False)
    return Response(content=buf.getvalue(), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="krishisense-{dataset}-{zone_id}.csv"'})


@router.get("/sync/changes")
def get_sync_changes(cursor: int = Query(default=0, ge=0), _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    changes = db.fetch_all("SELECT * FROM sync_changes WHERE cursor > ? ORDER BY cursor ASC LIMIT 200", (cursor,))
    return {"changes": changes, "next_cursor": changes[-1]["cursor"] if changes else cursor}
