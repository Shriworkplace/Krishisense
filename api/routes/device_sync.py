"""Option C device claim and bidirectional POST /api/v1/device/sync route."""

from __future__ import annotations

import json
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, status

from api.auth import authenticate_device, canonical_payload_hash, get_owner_settings, hash_token, owner_dep, require_zone
from api.db import db, new_id, utc_now_iso
from api.jobs.weather import get_latest_forecast
from api.schemas import DeviceClaimRequest, DeviceCreateClaimRequest, DeviceSyncRequest

router = APIRouter(tags=["devices", "sync"])


def _mark_change_applied(change_id: int) -> None:
    row = db.fetch_one("SELECT entity_type, entity_id FROM sync_changes WHERE cursor = ?", (change_id,))
    if not row:
        return
    db.execute(
        "UPDATE sync_changes SET delivered_to_controller = 1, applied_by_controller = 1 WHERE cursor = ?",
        (change_id,),
    )
    table_map = {
        "irrigation_event": "irrigation_events",
        "rain_observation": "rain_observations",
        "stage_observation": "stage_observations",
        "soil_test": "soil_tests",
        "application": "applications",
    }
    table = table_map.get(row["entity_type"])
    if table:
        db.execute(
            f"UPDATE {table} SET controller_sync_status = 'applied_by_controller' WHERE id = ?",
            (row["entity_id"],),
        )


@router.post("/devices/claim-code", status_code=status.HTTP_201_CREATED)
def create_claim_code(payload: DeviceCreateClaimRequest, _owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    require_zone(payload.zone_id)
    raw_code = secrets.token_hex(4).upper()
    expires_at = (datetime.now(timezone.utc) + timedelta(minutes=30)).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    now = utc_now_iso()

    existing = db.fetch_one("SELECT id FROM devices WHERE device_uid = ?", (payload.device_uid.strip(),))
    if existing:
        device_id = existing["id"]
        db.execute(
            """
            UPDATE devices SET label = ?, claim_code_hash = ?, claim_expires_at = ?,
                sample_interval_minutes = ?, sync_interval_minutes = ?, updated_at = ?
            WHERE id = ?
            """,
            (payload.label, hash_token(raw_code), expires_at, payload.sample_interval_minutes, payload.sync_interval_minutes, now, device_id),
        )
    else:
        device_id = new_id("dev")
        db.execute(
            """
            INSERT INTO devices (
                id, device_uid, label, claim_code_hash, claim_expires_at, status,
                sample_interval_minutes, sync_interval_minutes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'unclaimed', ?, ?, ?, ?)
            """,
            (device_id, payload.device_uid.strip(), payload.label, hash_token(raw_code), expires_at, payload.sample_interval_minutes, payload.sync_interval_minutes, now, now),
        )

    db.execute("UPDATE assignments SET effective_to = ? WHERE device_id = ? AND effective_to IS NULL", (now, device_id))
    db.execute(
        "INSERT INTO assignments (id, device_id, zone_id, effective_from, created_at) VALUES (?, ?, ?, ?, ?)",
        (new_id("asg"), device_id, payload.zone_id, now, now),
    )
    db.execute("UPDATE owner_settings SET paired_device_id = ?, updated_at = ? WHERE id = 1", (device_id, now))
    return {
        "device_id": device_id,
        "device_uid": payload.device_uid.strip(),
        "claim_code": raw_code,
        "expires_at": expires_at,
        "zone_id": payload.zone_id,
    }


@router.post("/devices/claim")
def claim_device(payload: DeviceClaimRequest) -> dict[str, Any]:
    device = db.fetch_one("SELECT * FROM devices WHERE device_uid = ?", (payload.device_uid.strip(),))
    if not device or not device.get("claim_code_hash"):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "device_claim_not_found", "field": "device_uid", "action": "Generate a new pairing code first."},
        )
    if hash_token(payload.claim_code.strip().upper()) != device["claim_code_hash"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "invalid_claim_code", "field": "claim_code", "action": "Check the one-time pairing code."},
        )
    if device.get("claim_expires_at"):
        exp = datetime.fromisoformat(str(device["claim_expires_at"]).replace("Z", "+00:00"))
        if exp <= datetime.now(timezone.utc):
            raise HTTPException(
                status_code=status.HTTP_410_GONE,
                detail={"code": "claim_code_expired", "field": "claim_code", "action": "Generate a fresh pairing code."},
            )

    raw_token = f"ksd_{secrets.token_urlsafe(32)}"
    now = utc_now_iso()
    db.execute(
        """
        UPDATE devices SET token_hash = ?, claim_code_hash = NULL, claim_expires_at = NULL,
            firmware_version = ?, status = 'active', updated_at = ?
        WHERE id = ?
        """,
        (hash_token(raw_token), payload.firmware_version, now, device["id"]),
    )
    assignment = db.fetch_one(
        "SELECT zone_id FROM assignments WHERE device_id = ? AND effective_to IS NULL ORDER BY effective_from DESC LIMIT 1",
        (device["id"],),
    )
    if assignment and payload.channels:
        for ch in payload.channels:
            ch_name = str(ch.get("channel", "")).strip()
            if not ch_name:
                continue
            if not db.fetch_one("SELECT id FROM probes WHERE device_id = ? AND channel = ?", (device["id"], ch_name)):
                db.execute(
                    "INSERT INTO probes (id, device_id, zone_id, channel, depth_cm, label, installation_status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'installed', ?)",
                    (new_id("prb"), device["id"], assignment["zone_id"], ch_name, ch.get("depth_cm"), ch.get("label"), now),
                )
    return {
        "device_id": device["id"],
        "device_uid": device["device_uid"],
        "device_token": raw_token,
        "status": "active",
        "zone_id": assignment["zone_id"] if assignment else None,
    }


@router.get("/devices")
def list_devices(_owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    rows = db.fetch_all(
        """
        SELECT d.id, d.device_uid, d.label, d.firmware_version, d.status, d.last_seen_at,
               d.last_clock_status, d.last_applied_cursor, d.queue_depth, d.queue_capacity,
               d.lost_intervals, d.signal_rssi_dbm, d.battery_voltage,
               d.sample_interval_minutes, d.sync_interval_minutes, a.zone_id, f.name AS field_name
        FROM devices d
        LEFT JOIN assignments a ON a.device_id = d.id AND a.effective_to IS NULL
        LEFT JOIN zones z ON z.id = a.zone_id
        LEFT JOIN fields f ON f.id = z.field_id
        ORDER BY d.created_at DESC
        """
    )
    return {"devices": rows}


@router.post("/device/sync")
def device_sync(
    payload: DeviceSyncRequest,
    device: dict[str, Any] = Depends(authenticate_device),
) -> dict[str, Any]:
    """Option C bidirectional controller sync.

    1. Accepts ESP32 observation batches, contact checks, authoritative decisions,
       and applied_change_ids.
    2. Returns durable per-batch receipts, errors, pending remote owner entries,
       fresh weather forecast, and next_cursor.
    """
    if payload.device_uid.strip() != device["device_uid"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "device_uid_mismatch", "field": "device_uid", "action": "Use the credential issued for this device."},
        )

    owner = get_owner_settings()
    tz_name = owner.get("timezone") or "Asia/Kolkata"
    now = utc_now_iso()

    assignment = db.fetch_one(
        "SELECT zone_id FROM assignments WHERE device_id = ? AND effective_to IS NULL ORDER BY effective_from DESC LIMIT 1",
        (device["id"],),
    )
    if not assignment:
        raise HTTPException(
            status_code=409,
            detail={"code": "device_unassigned", "field": "device_uid", "action": "Assign this controller to a plot first."},
        )
    zone_id = assignment["zone_id"]

    # 1. Mark remote owner entries confirmed as applied by controller
    for cid in payload.applied_change_ids:
        _mark_change_applied(int(cid))
    for dec in payload.decisions:
        for cid in dec.applied_change_ids:
            _mark_change_applied(int(cid))

    # 2. Process observation batches idempotently
    batch_receipts: list[dict[str, Any]] = []
    event_errors: list[dict[str, Any]] = []

    for batch in payload.batches:
        b_hash = canonical_payload_hash(batch.model_dump())
        existing = db.fetch_one(
            "SELECT id, payload_hash, accepted_count, rejected_count FROM telemetry_batches WHERE device_id = ? AND boot_id = ? AND sequence = ?",
            (device["id"], batch.boot_id, batch.sequence),
        )
        if existing:
            if existing["payload_hash"] != b_hash:
                event_errors.append({
                    "boot_id": batch.boot_id,
                    "sequence": batch.sequence,
                    "code": "duplicate_sequence_payload_mismatch",
                })
                continue
            batch_receipts.append({
                "boot_id": batch.boot_id,
                "sequence": batch.sequence,
                "batch_id": existing["id"],
                "status": "duplicate",
                "accepted": existing["accepted_count"],
                "rejected": existing["rejected_count"],
            })
            continue

        try:
            obs_dt = datetime.fromisoformat(batch.observed_at.replace("Z", "+00:00"))
            if obs_dt.tzinfo is None:
                raise ValueError("missing tz")
            obs_iso = obs_dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
            local_date = obs_dt.astimezone(ZoneInfo(tz_name)).date().isoformat()
        except Exception:
            event_errors.append({
                "boot_id": batch.boot_id,
                "sequence": batch.sequence,
                "code": "invalid_observed_at",
            })
            continue

        batch_id = new_id("bat")
        db.execute(
            """
            INSERT INTO telemetry_batches (
                id, device_id, boot_id, sequence, observed_at, clock_status,
                firmware_version, payload_hash, received_at, accepted_count, rejected_count
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)
            """,
            (batch_id, device["id"], batch.boot_id, batch.sequence, obs_iso, batch.clock_status, payload.firmware_version, b_hash, now),
        )

        accepted = 0
        rejected = 0
        seen_channels: set[str] = set()
        for r in batch.readings:
            ch = r.channel.strip()
            if not ch or ch in seen_channels or not r.unit.strip():
                rejected += 1
                event_errors.append({"boot_id": batch.boot_id, "sequence": batch.sequence, "channel": ch, "code": "invalid_or_duplicate_reading"})
                continue
            seen_channels.add(ch)
            qual = "clock_unknown" if batch.clock_status == "unknown" else r.quality
            db.execute(
                """
                INSERT INTO readings (
                    id, zone_id, device_id, batch_id, probe_id, channel, depth_cm,
                    observed_at, local_date, raw_value, value, unit, calibration_revision,
                    quality, reason, source, received_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'esp32', ?)
                """,
                (new_id("rdg"), zone_id, device["id"], batch_id, r.probe_id, ch, r.depth_cm, obs_iso, local_date, r.raw_value, r.value, r.unit.strip(), r.calibration_revision, qual, r.reason, now),
            )
            accepted += 1

        for ct in batch.contact_tests:
            db.execute(
                """
                INSERT INTO contact_tests (
                    id, zone_id, device_id, probe_id, channel, tested_at,
                    baseline_temp_c, heat_rise_c, verdict, notes, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (new_id("ctt"), zone_id, device["id"], ct.probe_id, ct.channel.strip(), ct.tested_at, ct.baseline_temp_c, ct.heat_rise_c, ct.verdict, ct.notes, now),
            )

        db.execute("UPDATE telemetry_batches SET accepted_count = ?, rejected_count = ? WHERE id = ?", (accepted, rejected, batch_id))
        batch_receipts.append({
            "boot_id": batch.boot_id,
            "sequence": batch.sequence,
            "batch_id": batch_id,
            "status": "committed",
            "accepted": accepted,
            "rejected": rejected,
        })

    # 3. Persist controller-authored decisions (ESP32 is the single authoritative writer)
    decision_receipts: list[str] = []
    for dec in payload.decisions:
        # Never overwrite a newer decision with an older capture
        current_dec = db.fetch_one(
            "SELECT id, generated_at FROM decisions WHERE zone_id = ? AND source = 'esp32_controller' AND is_active = 1 ORDER BY generated_at DESC LIMIT 1",
            (dec.zone_id,),
        )
        if current_dec and str(dec.generated_at) < str(current_dec["generated_at"]):
            continue
        db.execute("UPDATE decisions SET is_active = 0 WHERE zone_id = ? AND is_active = 1", (dec.zone_id,))
        dec_id = new_id("dec")
        db.execute(
            """
            INSERT INTO decisions (
                id, zone_id, season_id, decision_code, reason_codes_json, evidence_summary_json,
                water_remaining_mm, water_remaining_pct, shortage_mm, net_refill_mm, gross_applied_mm,
                litres_required, cubic_metres_per_acre, pump_hours, forecast_status, source,
                applied_change_ids_json, rule_version, is_active, generated_at, valid_until, next_check_at
            ) VALUES (?, ?, ?, ?, ?, '{}', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'esp32_controller', ?, ?, 1, ?, ?, ?)
            """,
            (
                dec_id,
                dec.zone_id,
                dec.season_id,
                dec.decision_code,
                json.dumps(dec.reason_codes),
                dec.water_remaining_mm,
                dec.water_remaining_pct,
                dec.shortage_mm,
                dec.net_refill_mm,
                dec.gross_applied_mm,
                dec.litres_required,
                dec.cubic_metres_per_acre,
                dec.pump_hours,
                dec.forecast_status,
                json.dumps(dec.applied_change_ids),
                dec.rule_version,
                dec.generated_at,
                dec.valid_until,
                dec.next_check_at,
            ),
        )
        decision_receipts.append(dec_id)

    # 4. Update controller link metadata
    new_cursor = max(int(device.get("last_applied_cursor") or 0), int(payload.last_applied_cursor))
    db.execute(
        """
        UPDATE devices SET last_seen_at = ?, last_clock_status = ?, last_boot_id = ?,
            last_applied_cursor = ?, firmware_version = COALESCE(?, firmware_version),
            queue_depth = ?, queue_capacity = ?, lost_intervals = ?,
            signal_rssi_dbm = ?, battery_voltage = ?, updated_at = ?
        WHERE id = ?
        """,
        (
            now,
            payload.clock_status,
            payload.boot_id,
            new_cursor,
            payload.firmware_version,
            payload.queue_depth,
            payload.queue_capacity,
            payload.lost_intervals,
            payload.signal_rssi_dbm,
            payload.battery_voltage,
            now,
            device["id"],
        ),
    )
    db.execute(
        "UPDATE owner_settings SET last_controller_sync_at = ?, controller_applied_cursor = ?, updated_at = ? WHERE id = 1",
        (now, new_cursor, now),
    )

    # 5. Return pending owner entries awaiting delivery/application by the controller
    pending_rows = db.fetch_all(
        """
        SELECT cursor, zone_id, entity_type, entity_id, operation, payload_json, created_at
        FROM sync_changes
        WHERE cursor > ? AND applied_by_controller = 0
        ORDER BY cursor ASC LIMIT 100
        """,
        (new_cursor,),
    )
    pending_events = []
    for p in pending_rows:
        db.execute("UPDATE sync_changes SET delivered_to_controller = 1 WHERE cursor = ?", (p["cursor"],))
        pending_events.append({
            "cursor": p["cursor"],
            "zone_id": p["zone_id"],
            "entity_type": p["entity_type"],
            "entity_id": p["entity_id"],
            "operation": p["operation"],
            "payload": json.loads(p["payload_json"]) if p.get("payload_json") else None,
            "created_at": p["created_at"],
        })

    next_cursor = pending_events[-1]["cursor"] if pending_events else new_cursor
    forecast = get_latest_forecast(zone_id)

    return {
        "status": "ok",
        "server_time": now,
        "batch_receipts": batch_receipts,
        "decision_receipts": decision_receipts,
        "event_errors": event_errors,
        "pending_owner_events": pending_events,
        "forecast": forecast,
        "next_cursor": next_cursor,
    }
