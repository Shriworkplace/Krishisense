"""Pydantic validation schemas for KrishiSense Option C API v1."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator


class InitialOwnerSetupRequest(BaseModel):
    """Allowed ONLY once when owner_settings has no password configured yet."""
    email: str = Field(min_length=3, max_length=254)
    owner_name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=8, max_length=128)
    farm_name: str | None = Field(default=None, max_length=120)
    timezone: str = Field(default="Asia/Kolkata", max_length=64)
    language: Literal["en", "mr", "hi"] = "en"
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    local_access_url: str | None = Field(default=None, max_length=200)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if "@" not in cleaned or "." not in cleaned.split("@")[-1]:
            raise ValueError("Enter a valid email address.")
        return cleaned


class LoginRequest(BaseModel):
    email: str
    password: str


class OwnerSettingsUpdateRequest(BaseModel):
    owner_name: str | None = Field(default=None, max_length=120)
    farm_name: str | None = Field(default=None, max_length=120)
    timezone: str | None = Field(default=None, max_length=64)
    language: Literal["en", "mr", "hi"] | None = None
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    local_access_url: str | None = Field(default=None, max_length=200)


class FieldCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    zone_name: str | None = Field(default=None, max_length=120)
    area_value: float = Field(gt=0)
    area_unit: Literal["acre", "hectare", "sqm", "guntha"]
    soil_type: str | None = Field(default=None, max_length=120)
    soil_depth_m: float | None = Field(default=None, gt=0, le=10)
    restrictions: str | None = Field(default=None, max_length=300)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    field_capacity_m3_m3: float | None = Field(default=None, gt=0, lt=1)
    wilting_point_m3_m3: float | None = Field(default=None, gt=0, lt=1)
    soil_profile_source: str | None = Field(default=None, max_length=200)


class SeasonCreateRequest(BaseModel):
    crop_code: str = Field(min_length=1, max_length=40)
    crop_name: str = Field(min_length=1, max_length=120)
    variety: str | None = Field(default=None, max_length=120)
    sowing_date: str
    season_label: str | None = Field(default=None, max_length=80)
    planting_method: str | None = Field(default=None, max_length=80)
    planting_conditions: str | None = Field(default=None, max_length=300)
    status: Literal["planned", "active", "closed"] = "active"


class SeasonCloseRequest(BaseModel):
    actual_harvest_date: str
    revision: int | None = None
    reason: str | None = None


class PumpConfigRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    irrigation_method: str = Field(min_length=1, max_length=80)
    application_efficiency: float | None = Field(default=None, gt=0, le=1)
    efficiency_verified: bool = False
    max_runtime_minutes: int | None = Field(default=None, gt=0, le=1440)
    flow_lps: float | None = Field(default=None, gt=0)
    collected_volume_l: float | None = Field(default=None, gt=0)
    elapsed_seconds: float | None = Field(default=None, gt=0)
    flow_measured_on: str | None = None
    flow_method: str | None = Field(default="bucket_or_vessel", max_length=80)
    area_served_sqm: float | None = Field(default=None, gt=0)
    power_windows: list[dict[str, Any]] = Field(default_factory=list)


class StartingBalanceRequest(BaseModel):
    starting_deficit_mm: float = Field(ge=0)
    starting_deficit_date: str
    source: str = Field(min_length=1, max_length=200)


class ObservationCreateRequest(BaseModel):
    client_mutation_id: str = Field(min_length=4, max_length=128)
    season_id: str | None = None
    observation_type: Literal["rain", "moisture", "stage", "field_note", "soil_temp", "air"]
    observed_at: str | None = None
    local_date: str
    value: float | None = None
    unit: str | None = None
    depth_cm: float | None = Field(default=None, gt=0, le=300)
    is_confirmed_zero: bool = False
    observed_stage: str | None = Field(default=None, max_length=120)
    source: str = Field(default="farmer_remote", max_length=120)
    notes: str | None = Field(default=None, max_length=500)


class IrrigationCreateRequest(BaseModel):
    client_mutation_id: str = Field(min_length=4, max_length=128)
    season_id: str
    local_date: str
    started_at: str | None = None
    ended_at: str | None = None
    area_served_sqm: float = Field(gt=0)
    measurement_method: Literal["meter", "volume", "depth", "duration_verified_flow", "duration_only"]
    depth_basis: Literal["net", "gross"] | None = None
    volume_l: float | None = Field(default=None, ge=0)
    depth_mm: float | None = Field(default=None, ge=0)
    duration_seconds: float | None = Field(default=None, ge=0)
    flow_lps: float | None = Field(default=None, gt=0)
    meter_start_l: float | None = Field(default=None, ge=0)
    meter_end_l: float | None = Field(default=None, ge=0)
    interruption_reason: str | None = Field(default=None, max_length=300)
    notes: str | None = Field(default=None, max_length=500)


class SoilTestCreateRequest(BaseModel):
    client_mutation_id: str = Field(min_length=4, max_length=128)
    sample_date: str
    source: str = Field(min_length=1, max_length=200)
    sample_depth_cm: float | None = Field(default=None, gt=0, le=200)
    nutrients: list[dict[str, Any]] = Field(default_factory=list)
    recommended_dose: dict[str, Any] | None = None
    recommendation_source: str | None = Field(default=None, max_length=200)
    notes: str | None = Field(default=None, max_length=500)


class ApplicationCreateRequest(BaseModel):
    client_mutation_id: str = Field(min_length=4, max_length=128)
    season_id: str
    nutrient_plan_id: str | None = None
    applied_date: str
    product_name: str = Field(min_length=1, max_length=120)
    n_pct: float = Field(ge=0, le=100)
    p2o5_pct: float = Field(ge=0, le=100)
    k2o_pct: float = Field(ge=0, le=100)
    amount_kg: float = Field(gt=0)
    area_sqm: float = Field(gt=0)
    notes: str | None = Field(default=None, max_length=500)


class AlertResponseRequest(BaseModel):
    response_type: Literal["acknowledge", "remind_later", "cannot_irrigate"]
    reason: str | None = Field(default=None, max_length=300)
    remind_at: str | None = None
    next_window: str | None = Field(default=None, max_length=120)


class DeviceCreateClaimRequest(BaseModel):
    zone_id: str
    device_uid: str = Field(min_length=3, max_length=120)
    label: str | None = Field(default=None, max_length=120)
    sample_interval_minutes: int = Field(default=15, ge=1, le=360)
    sync_interval_minutes: int = Field(default=5, ge=1, le=120)


class DeviceClaimRequest(BaseModel):
    device_uid: str = Field(min_length=3, max_length=120)
    claim_code: str = Field(min_length=4, max_length=64)
    firmware_version: str | None = None
    channels: list[dict[str, Any]] = Field(default_factory=list)


class TelemetryReadingIn(BaseModel):
    channel: str
    value: float | None = None
    raw_value: float | None = None
    unit: str
    depth_cm: float | None = None
    probe_id: str | None = None
    calibration_revision: str | None = None
    quality: str = "valid"
    reason: str | None = None


class ContactTestIn(BaseModel):
    channel: str
    probe_id: str | None = None
    tested_at: str
    baseline_temp_c: float | None = None
    heat_rise_c: float | None = None
    verdict: Literal["untested", "good_contact", "suspected_gap", "fault"]
    notes: str | None = None


class ControllerBatchIn(BaseModel):
    boot_id: str = Field(min_length=1, max_length=80)
    sequence: int = Field(ge=0)
    observed_at: str
    clock_status: Literal["synced", "estimated", "unknown"] = "synced"
    readings: list[TelemetryReadingIn] = Field(default_factory=list)
    contact_tests: list[ContactTestIn] = Field(default_factory=list)


class ControllerDecisionIn(BaseModel):
    zone_id: str
    season_id: str | None = None
    decision_code: Literal[
        "water_needed_today",
        "water_not_needed_today",
        "wait_for_rain",
        "check_the_field",
        "irrigation_recorded",
        "setup_required",
        "upcoming_sowing",
        "season_closed",
    ]
    reason_codes: list[str] = Field(default_factory=list)
    water_remaining_mm: float | None = None
    water_remaining_pct: float | None = None
    shortage_mm: float | None = None
    net_refill_mm: float | None = None
    gross_applied_mm: float | None = None
    litres_required: float | None = None
    cubic_metres_per_acre: float | None = None
    pump_hours: float | None = None
    forecast_status: str = "unavailable"
    rule_version: str = "ks-cpp-1.0.0"
    generated_at: str
    valid_until: str | None = None
    next_check_at: str | None = None
    applied_change_ids: list[int] = Field(default_factory=list)


class DeviceSyncRequest(BaseModel):
    """Bidirectional Option C controller exchange (POST /api/v1/device/sync)."""
    device_uid: str
    firmware_version: str | None = None
    boot_id: str = Field(min_length=1, max_length=80)
    clock_status: Literal["synced", "estimated", "unknown"] = "synced"
    last_applied_cursor: int = Field(default=0, ge=0)
    applied_change_ids: list[int] = Field(default_factory=list)
    queue_depth: int | None = Field(default=None, ge=0)
    queue_capacity: int | None = Field(default=None, ge=0)
    lost_intervals: int | None = Field(default=None, ge=0)
    signal_rssi_dbm: int | None = None
    battery_voltage: float | None = None
    batches: list[ControllerBatchIn] = Field(default_factory=list)
    decisions: list[ControllerDecisionIn] = Field(default_factory=list)


class ImportValidateRequest(BaseModel):
    zone_id: str
    season_id: str
    filename: str | None = None
    csv_text: str
    has_header: bool = True
    column_mapping: list[str] | None = None
    probe_depth_cm: float | None = None
    irrigation_basis: Literal["net", "gross", "unknown"] = "unknown"
    calibration_note: str | None = None


class ImportCommitRequest(BaseModel):
    content_hash: str
