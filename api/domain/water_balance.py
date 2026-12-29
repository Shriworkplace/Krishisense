"""FAO-56 water balance, Hargreaves ET0 (Eq. 52), probe validation, and decision engine."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import date

from api.domain.units import depth_mm_to_litres, depth_mm_to_m3_per_acre, pump_hours_for_litres


def extraterrestrial_radiation_mm_day(latitude_deg: float, day_of_year: int) -> float:
    """FAO-56 Eq. 21 converted to equivalent evaporation (mm/day = MJ/m2/day * 0.408)."""
    phi = math.radians(latitude_deg)
    dr = 1.0 + 0.033 * math.cos(2.0 * math.pi * day_of_year / 365.0)
    delta = 0.409 * math.sin(2.0 * math.pi * day_of_year / 365.0 - 1.39)
    ws_arg = max(-1.0, min(1.0, -math.tan(phi) * math.tan(delta)))
    ws = math.acos(ws_arg)
    gsc = 0.0820  # MJ m-2 min-1
    ra_mj = (24.0 * 60.0 / math.pi) * gsc * dr * (
        ws * math.sin(phi) * math.sin(delta) + math.cos(phi) * math.cos(delta) * math.sin(ws)
    )
    return max(0.0, ra_mj * 0.408)


def hargreaves_et0_mm_day(
    *,
    temp_min_c: float,
    temp_max_c: float,
    latitude_deg: float,
    local_date: date,
) -> float:
    """FAO-56 Eq. 52 Hargreaves reference evapotranspiration in mm/day.

    Radiation (Ra) is supplied in equivalent mm/day (not MJ/m2/day).
    """
    if temp_max_c < temp_min_c:
        raise ValueError("Maximum temperature cannot be lower than minimum temperature.")
    t_mean = (temp_min_c + temp_max_c) / 2.0
    ra_mm = extraterrestrial_radiation_mm_day(latitude_deg, local_date.timetuple().tm_yday)
    td = temp_max_c - temp_min_c
    return max(0.0, 0.0023 * (t_mean + 17.8) * math.sqrt(td) * ra_mm)


@dataclass(frozen=True)
class LayerStorage:
    thickness_m: float
    field_capacity: float
    wilting_point: float


def compute_storage(layers: list[LayerStorage], depletion_fraction: float | None) -> tuple[float, float | None]:
    """Return (TAW_mm, RAW_mm). RAW is None if depletion fraction is not approved."""
    taw = 0.0
    for layer in layers:
        if layer.thickness_m <= 0:
            continue
        if layer.field_capacity <= layer.wilting_point:
            raise ValueError("Field capacity must exceed wilting point.")
        taw += (layer.field_capacity - layer.wilting_point) * layer.thickness_m * 1000.0
    raw = taw * depletion_fraction if depletion_fraction is not None else None
    return round(taw, 3), round(raw, 3) if raw is not None else None


@dataclass(frozen=True)
class DailyBalanceOutput:
    starting_deficit_mm: float
    etc_mm: float
    effective_rain_mm: float
    net_irrigation_mm: float
    closing_deficit_mm: float
    excess_water_mm: float
    taw_mm: float
    raw_mm: float | None


def step_daily_balance(
    *,
    starting_deficit_mm: float,
    et0_mm: float,
    kc: float,
    effective_rain_mm: float,
    net_irrigation_mm: float,
    taw_mm: float,
    raw_mm: float | None,
) -> DailyBalanceOutput:
    """Single-day root-zone water balance constrained to [0, TAW]."""
    if et0_mm < 0 or kc < 0 or effective_rain_mm < 0 or net_irrigation_mm < 0:
        raise ValueError("Balance water terms must be non-negative.")
    etc = et0_mm * kc
    raw_closing = starting_deficit_mm + etc - effective_rain_mm - net_irrigation_mm
    excess = 0.0
    if raw_closing < 0.0:
        excess = -raw_closing
        closing = 0.0
    elif raw_closing > taw_mm:
        closing = taw_mm
    else:
        closing = raw_closing
    return DailyBalanceOutput(
        starting_deficit_mm=round(starting_deficit_mm, 3),
        etc_mm=round(etc, 3),
        effective_rain_mm=round(effective_rain_mm, 3),
        net_irrigation_mm=round(net_irrigation_mm, 3),
        closing_deficit_mm=round(closing, 3),
        excess_water_mm=round(excess, 3),
        taw_mm=round(taw_mm, 3),
        raw_mm=round(raw_mm, 3) if raw_mm is not None else None,
    )


@dataclass(frozen=True)
class IrrigationQuantities:
    water_remaining_mm: float | None
    water_remaining_pct: float | None
    shortage_mm: float | None
    net_refill_mm: float | None
    gross_applied_mm: float | None
    litres_required: float | None
    cubic_metres_per_acre: float | None
    pump_hours: float | None
    unavailable_reasons: list[str] = field(default_factory=list)


def compute_irrigation_quantities(
    *,
    area_sqm: float,
    taw_mm: float | None,
    shortage_mm: float | None,
    residual_shortage_mm: float = 0.0,
    max_application_depth_mm: float | None = None,
    efficiency: float | None = None,
    efficiency_verified: bool = False,
    flow_lps: float | None = None,
) -> IrrigationQuantities:
    reasons: list[str] = []
    if taw_mm is None or taw_mm <= 0 or shortage_mm is None:
        return IrrigationQuantities(
            water_remaining_mm=None,
            water_remaining_pct=None,
            shortage_mm=None,
            net_refill_mm=None,
            gross_applied_mm=None,
            litres_required=None,
            cubic_metres_per_acre=None,
            pump_hours=None,
            unavailable_reasons=["starting_balance_or_soil_missing"],
        )

    remaining_mm = max(0.0, taw_mm - shortage_mm)
    remaining_pct = (remaining_mm / taw_mm) * 100.0
    net_refill = max(0.0, shortage_mm - residual_shortage_mm)
    if max_application_depth_mm is not None and max_application_depth_mm > 0:
        net_refill = min(net_refill, max_application_depth_mm)

    if not efficiency_verified or efficiency is None or efficiency <= 0 or efficiency > 1:
        reasons.append("application_efficiency_unverified")
        return IrrigationQuantities(
            water_remaining_mm=round(remaining_mm, 2),
            water_remaining_pct=round(remaining_pct, 1),
            shortage_mm=round(shortage_mm, 2),
            net_refill_mm=round(net_refill, 2),
            gross_applied_mm=None,
            litres_required=None,
            cubic_metres_per_acre=None,
            pump_hours=None,
            unavailable_reasons=reasons,
        )

    gross_mm = net_refill / efficiency
    litres = depth_mm_to_litres(gross_mm, area_sqm)
    m3_per_acre = depth_mm_to_m3_per_acre(gross_mm)
    hours = pump_hours_for_litres(litres, flow_lps)
    if hours is None:
        reasons.append("measured_flow_missing")

    return IrrigationQuantities(
        water_remaining_mm=round(remaining_mm, 2),
        water_remaining_pct=round(remaining_pct, 1),
        shortage_mm=round(shortage_mm, 2),
        net_refill_mm=round(net_refill, 2),
        gross_applied_mm=round(gross_mm, 2),
        litres_required=round(litres, 1),
        cubic_metres_per_acre=round(m3_per_acre, 2),
        pump_hours=round(hours, 2) if hours is not None else None,
        unavailable_reasons=reasons,
    )


@dataclass(frozen=True)
class DecisionInput:
    season_status: str | None  # None | planned | active | closed
    crop_profile_approved: bool
    soil_profile_approved: bool
    has_starting_balance: bool
    stale_or_missing_evidence: list[str]
    has_settling_irrigation: bool
    has_unresolved_duplicate_run: bool
    has_failed_contact_probe: bool
    failed_probe_depths: list[str]
    has_remaining_adequate_coverage: bool
    taw_mm: float | None
    raw_mm: float | None
    shortage_mm: float | None
    trigger_fraction_of_raw: float | None
    forecast_status: str  # fresh | expired | unavailable
    expected_rain_mm_before_deadline: float | None
    rain_deferral_coverage_ratio: float | None
    has_feasible_power_window: bool | None
    has_unsynced_irrigation: bool = False


@dataclass(frozen=True)
class DecisionResult:
    decision_code: str
    reason_codes: list[str]


def evaluate_decision(inp: DecisionInput) -> DecisionResult:
    """Priority-ordered decision rule table from Section 7."""
    if inp.season_status is None:
        return DecisionResult("setup_required", ["no_active_season"])
    if inp.season_status == "planned":
        return DecisionResult("upcoming_sowing", ["season_not_yet_sown"])
    if inp.season_status == "closed":
        return DecisionResult("season_closed", ["season_closed"])

    if inp.has_unsynced_irrigation:
        return DecisionResult("irrigation_recorded", ["unsynced_irrigation_pending"])

    if inp.has_settling_irrigation:
        return DecisionResult("irrigation_recorded", ["awaiting_settling_interval"])

    reasons: list[str] = []
    if inp.has_unresolved_duplicate_run:
        reasons.append("unresolved_duplicate_irrigation")
    if inp.has_failed_contact_probe:
        reasons.append("probe_contact_issue")
        if not inp.has_remaining_adequate_coverage:
            reasons.append("insufficient_probe_coverage")
            return DecisionResult("check_the_field", reasons)
    if inp.stale_or_missing_evidence:
        reasons.extend(inp.stale_or_missing_evidence)
        return DecisionResult("check_the_field", reasons)

    if not inp.crop_profile_approved:
        reasons.append("crop_profile_unapproved")
    if not inp.soil_profile_approved:
        reasons.append("soil_profile_unapproved")
    if not inp.has_starting_balance or inp.shortage_mm is None or inp.taw_mm is None:
        reasons.append("starting_balance_unknown")
    if reasons and any(r != "probe_contact_issue" for r in reasons):
        return DecisionResult("check_the_field", reasons)

    if inp.raw_mm is None or inp.trigger_fraction_of_raw is None:
        reasons.append("agronomic_trigger_unapproved")
        return DecisionResult("check_the_field", reasons)

    trigger_mm = inp.raw_mm * inp.trigger_fraction_of_raw
    if inp.shortage_mm is not None and inp.shortage_mm < trigger_mm:
        return DecisionResult("water_not_needed_today", ["below_watering_trigger"] + reasons)

    # Trigger reached: check rain deferral ONLY when forecast is fresh and approved ratio exists
    if (
        inp.forecast_status == "fresh"
        and inp.expected_rain_mm_before_deadline is not None
        and inp.rain_deferral_coverage_ratio is not None
        and inp.shortage_mm is not None
        and inp.shortage_mm > 0
        and inp.expected_rain_mm_before_deadline >= (inp.shortage_mm * inp.rain_deferral_coverage_ratio)
    ):
        return DecisionResult("wait_for_rain", ["forecast_meets_rain_deferral_rule"] + reasons)

    out_reasons = ["trigger_reached"] + reasons
    if inp.forecast_status != "fresh":
        out_reasons.append("rain_not_evaluated_forecast_unavailable")
    if inp.has_feasible_power_window is False:
        out_reasons.append("no_feasible_power_window")

    return DecisionResult("water_needed_today", out_reasons)
