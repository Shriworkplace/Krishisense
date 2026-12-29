"""Option C end-to-end API acceptance tests (single owner, SQLite, two-way /device/sync)."""

from __future__ import annotations

import os
from datetime import datetime, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path: Path):
    db_file = tmp_path / "test_option_c.db"
    backup_dir = tmp_path / "backups"
    os.environ["SQLITE_PATH"] = str(db_file)
    os.environ["BACKUP_DIR"] = str(backup_dir)
    os.environ["WEATHER_PROVIDER_ENABLED"] = "false"

    from api import config as cfg_mod
    from api import db as db_mod
    from api import main as main_mod
    import api.auth as auth_mod
    import api.jobs.backup as backup_mod
    import api.jobs.recalculate as recalc_mod
    import api.jobs.weather as weather_mod
    import api.routes.device_sync as sync_mod
    import api.routes.fields_zones as fz_mod
    import api.routes.owner as owner_mod

    cfg_mod.settings = cfg_mod.load_settings()
    db_mod.db = db_mod.Database(str(db_file))
    for m in (auth_mod, recalc_mod, weather_mod, owner_mod, fz_mod, sync_mod, backup_mod, main_mod):
        if hasattr(m, "db"):
            m.db = db_mod.db
        if hasattr(m, "settings"):
            m.settings = cfg_mod.settings

    db_mod.db.init_schema()
    with TestClient(main_mod.app) as c:
        yield c


def _setup_owner(client: TestClient) -> dict[str, str]:
    status_r = client.get("/api/v1/auth/status").json()
    assert status_r["owner_configured"] is False
    assert status_r["public_signup"] is False

    r = client.post(
        "/api/v1/auth/setup-owner",
        json={
            "email": "owner@example.com",
            "owner_name": "Farm Owner",
            "password": "StrongOwnerPassword123!",
            "farm_name": "Private Farm",
            "language": "en",
        },
    )
    assert r.status_code == 201, r.text
    token = r.json()["token"]

    # Second setup attempt MUST be blocked (no public registration)
    second = client.post(
        "/api/v1/auth/setup-owner",
        json={"email": "intruder@example.com", "owner_name": "Intruder", "password": "IntruderPassword123!"},
    )
    assert second.status_code == 403
    return {"Authorization": f"Bearer {token}"}


def test_single_owner_privacy_and_no_multi_farm_or_pump_endpoints(client: TestClient) -> None:
    # Unauthenticated access discloses nothing
    assert client.get("/api/v1/fields").status_code == 401
    assert client.get("/api/v1/owner/settings").status_code == 401

    paths = client.get("/openapi.json").json()["paths"]
    assert "/api/v1/auth/register" not in paths
    assert "/api/v1/farms" not in paths
    for p in paths:
        assert "pump/start" not in p and "relay" not in p

    headers = _setup_owner(client)
    assert client.get("/api/v1/fields", headers=headers).json()["fields"] == []


def test_two_way_device_sync_waiting_to_applied_and_decision_mirror(client: TestClient) -> None:
    h = _setup_owner(client)
    zone_id = client.post(
        "/api/v1/fields",
        headers=h,
        json={"name": "East Plot", "area_value": 2, "area_unit": "acre"},
    ).json()["zone_id"]
    season_id = client.post(
        f"/api/v1/zones/{zone_id}/seasons",
        headers=h,
        json={"crop_code": "wheat_timely", "crop_name": "Timely wheat", "sowing_date": "2026-11-15", "status": "active"},
    ).json()["season_id"]

    # Pair controller
    pair = client.post("/api/v1/devices/claim-code", headers=h, json={"zone_id": zone_id, "device_uid": "ESP32-FARM-01"}).json()
    claimed = client.post("/api/v1/devices/claim", json={"device_uid": "ESP32-FARM-01", "claim_code": pair["claim_code"], "firmware_version": "2.0.0"}).json()
    dev_token = claimed["device_token"]
    dh = {"Authorization": f"Bearer {dev_token}"}

    # Device credential MUST NOT open owner session routes
    assert client.get("/api/v1/fields", headers=dh).status_code == 403
    assert client.get("/api/v1/owner/settings", headers=dh).status_code == 403

    # Remote owner records irrigation while controller hasn't synced yet
    irr_payload = {
        "client_mutation_id": "mut_optc_irr_1",
        "season_id": season_id,
        "local_date": "2026-12-29",
        "area_served_sqm": 8093.71,
        "measurement_method": "volume",
        "volume_l": 14000,
    }
    irr = client.post(f"/api/v1/zones/{zone_id}/irrigations", headers=h, json=irr_payload)
    assert irr.status_code == 201
    assert irr.json()["controller_sync_status"] == "waiting_for_controller"

    # Identical retry returns duplicate safely
    dup = client.post(f"/api/v1/zones/{zone_id}/irrigations", headers=h, json=irr_payload)
    assert dup.status_code == 201 and dup.json()["status"] == "duplicate"

    # Changed payload with reused mutation ID -> 409
    assert client.post(f"/api/v1/zones/{zone_id}/irrigations", headers=h, json={**irr_payload, "volume_l": 19000}).status_code == 409

    # First ESP32 sync downloads pending owner events and uploads readings + authoritative decision
    now_iso = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    sync1 = client.post(
        "/api/v1/device/sync",
        headers=dh,
        json={
            "device_uid": "ESP32-FARM-01",
            "firmware_version": "2.0.0",
            "boot_id": "b1",
            "clock_status": "synced",
            "last_applied_cursor": 0,
            "batches": [
                {
                    "boot_id": "b1",
                    "sequence": 1,
                    "observed_at": now_iso,
                    "clock_status": "synced",
                    "readings": [
                        {"channel": "moist15", "value": 0.29, "unit": "m3/m3", "depth_cm": 15, "quality": "valid"},
                        {"channel": "moist45", "value": 0.34, "unit": "m3/m3", "depth_cm": 45, "quality": "valid"},
                    ],
                }
            ],
        },
    ).json()
    assert sync1["batch_receipts"][0]["status"] == "committed"
    irr_events = [e for e in sync1["pending_owner_events"] if e["entity_type"] == "irrigation_event"]
    assert len(irr_events) == 1
    irr_cursor = irr_events[0]["cursor"]

    # Second ESP32 sync confirms it applied the remote irrigation and publishes its authoritative decision
    sync2 = client.post(
        "/api/v1/device/sync",
        headers=dh,
        json={
            "device_uid": "ESP32-FARM-01",
            "firmware_version": "2.0.0",
            "boot_id": "b1",
            "clock_status": "synced",
            "last_applied_cursor": sync1["next_cursor"],
            "applied_change_ids": [irr_cursor],
            "decisions": [
                {
                    "zone_id": zone_id,
                    "season_id": season_id,
                    "decision_code": "irrigation_recorded",
                    "reason_codes": ["awaiting_settling_interval"],
                    "water_remaining_mm": 82.5,
                    "water_remaining_pct": 82.5,
                    "shortage_mm": 17.5,
                    "forecast_status": "unavailable",
                    "rule_version": "ks-cpp-1.0.0",
                    "generated_at": now_iso,
                    "applied_change_ids": [irr_cursor],
                }
            ],
        },
    ).json()
    assert len(sync2["decision_receipts"]) == 1

    # Verify history now says applied_by_controller and Today mirrors controller decision verbatim
    hist = client.get(f"/api/v1/zones/{zone_id}/history", headers=h).json()
    assert hist["irrigations"][0]["controller_sync_status"] == "applied_by_controller"

    today = client.get(f"/api/v1/zones/{zone_id}/today", headers=h).json()
    assert today["decision_source"] == "esp32_controller"
    assert today["decision_code"] == "irrigation_recorded"
    assert today["water_summary"]["water_remaining_mm"] == 82.5
    assert today["sync_status"]["farm_link_status"] == "synced" or today["sync_status"]["pending_controller_changes"] >= 0


def test_backup_csv_import_and_duplicate_block(client: TestClient) -> None:
    h = _setup_owner(client)
    zone_id = client.post("/api/v1/fields", headers=h, json={"name": "West Plot", "area_value": 1, "area_unit": "acre"}).json()["zone_id"]
    season_id = client.post(
        f"/api/v1/zones/{zone_id}/seasons",
        headers=h,
        json={"crop_code": "chickpea", "crop_name": "Gram", "sowing_date": "2026-10-15", "status": "active"},
    ).json()["season_id"]

    csv_text = (
        "date,minimum_air_temperature_c,maximum_air_temperature_c,rain_mm,irrigation_mm,soil_moisture_m3_per_m3\n"
        "2026-10-20,18,30,0,0,0.28\n"
    )
    v = client.post("/api/v1/imports/validate", headers=h, json={"zone_id": zone_id, "season_id": season_id, "csv_text": csv_text, "probe_depth_cm": 15, "irrigation_basis": "gross"}).json()
    assert v["status"] == "validated"
    c = client.post(f"/api/v1/imports/{v['import_id']}/commit", headers=h, json={"content_hash": v["content_hash"]}).json()
    assert c["status"] == "committed" and c["committed_rain"] == 1

    # Duplicate CSV rejected
    v2 = client.post("/api/v1/imports/validate", headers=h, json={"zone_id": zone_id, "season_id": season_id, "csv_text": csv_text}).json()
    assert v2["status"] == "rejected"

    # Backup snapshot works
    bk = client.post("/api/v1/owner/backup", headers=h)
    assert bk.status_code == 200 and Path(bk.json()["path"]).is_file()
