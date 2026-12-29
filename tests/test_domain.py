"""Unit tests for KrishiSense pure agronomic domain engines (Sections 7, 8, 10, 14)."""

from __future__ import annotations

from datetime import date

import pytest

from api.domain.crop_stage import CropProfileParams, compute_crop_stage
from api.domain.csv_import import validate_daily_csv
from api.domain.nutrition import ProductLabel, calculate_dap_mop_urea_plan, evaluate_task_status, split_into_bags
from api.domain.power_schedule import TimeInterval, merge_intervals, schedule_irrigation_segments, split_overnight_window
from api.domain.units import (
    SQM_PER_ACRE,
    area_to_sqm,
    depth_mm_to_litres,
    depth_mm_to_m3_per_acre,
    pump_hours_for_litres,
    safe_csv_cell,
)
from api.domain.water_balance import (
    DecisionInput,
    LayerStorage,
    compute_irrigation_quantities,
    compute_storage,
    evaluate_decision,
    hargreaves_et0_mm_day,
    step_daily_balance,
)


def test_area_conversion_and_volume_preservation() -> None:
    one_acre = area_to_sqm(1.0, "acre")
    assert one_acre == pytest.approx(SQM_PER_ACRE, rel=1e-9)
    gross_mm = 25.0
    litres = depth_mm_to_litres(gross_mm, one_acre)
    m3_per_acre = depth_mm_to_m3_per_acre(gross_mm)
    assert litres / 1000.0 == pytest.approx(m3_per_acre, rel=1e-9)

    # Doubling flow halves duration while keeping required volume identical
    h1 = pump_hours_for_litres(litres, 5.0)
    h2 = pump_hours_for_litres(litres, 10.0)
    assert h1 is not None and h2 is not None
    assert h1 == pytest.approx(2.0 * h2, rel=1e-9)
    assert pump_hours_for_litres(litres, None) is None
    assert pump_hours_for_litres(litres, 0.0) is None


def test_hargreaves_et0_and_daily_balance() -> None:
    et0 = hargreaves_et0_mm_day(temp_min_c=18.0, temp_max_c=32.0, latitude_deg=20.75, local_date=date(2026, 3, 15))
    assert 3.0 < et0 < 8.5

    taw, raw = compute_storage([LayerStorage(0.6, 0.36, 0.18)], depletion_fraction=0.5)
    assert taw == pytest.approx(108.0, rel=1e-6)
    assert raw == pytest.approx(54.0, rel=1e-6)

    out = step_daily_balance(
        starting_deficit_mm=40.0,
        et0_mm=5.0,
        kc=1.0,
        effective_rain_mm=0.0,
        net_irrigation_mm=20.0,
        taw_mm=taw,
        raw_mm=raw,
    )
    assert out.closing_deficit_mm == pytest.approx(25.0, rel=1e-6)
    assert out.excess_water_mm == 0.0


def test_missing_flow_or_efficiency_suppresses_unsupported_values() -> None:
    q_no_eff = compute_irrigation_quantities(
        area_sqm=4046.8564224,
        taw_mm=100.0,
        shortage_mm=30.0,
        efficiency=None,
        efficiency_verified=False,
        flow_lps=4.0,
    )
    assert q_no_eff.net_refill_mm == 30.0
    assert q_no_eff.gross_applied_mm is None
    assert q_no_eff.pump_hours is None

    q_no_flow = compute_irrigation_quantities(
        area_sqm=4046.8564224,
        taw_mm=100.0,
        shortage_mm=30.0,
        efficiency=0.75,
        efficiency_verified=True,
        flow_lps=None,
    )
    assert q_no_flow.gross_applied_mm == 40.0
    assert q_no_flow.pump_hours is None
    assert "measured_flow_missing" in q_no_flow.unavailable_reasons


def test_crop_stage_planned_and_interpolated() -> None:
    profile = CropProfileParams(
        crop_code="wheat_timely",
        stage_lengths={"initial": 20, "development": 30, "mid": 40, "late": 30},
        kc_values={"initial": 0.4, "mid": 1.15, "end": 0.35},
        root_depth_min_m=0.25,
        root_depth_max_m=1.0,
        depletion_fraction=0.55,
        approved=True,
    )
    planned = compute_crop_stage(sowing_date_str="2026-11-20", target_date_str="2026-11-15", profile=profile)
    assert planned.status == "upcoming_sowing"
    assert planned.crop_day is None

    mid_dev = compute_crop_stage(sowing_date_str="2026-11-01", target_date_str="2026-12-06", profile=profile)
    assert mid_dev.crop_day == 35
    assert mid_dev.stage_code == "development"
    assert mid_dev.kc == pytest.approx(0.775, rel=1e-3)


def test_overnight_power_windows_preserve_total_volume() -> None:
    split = split_overnight_window("2026-12-01", "22:00", "04:00")
    assert len(split) == 2
    assert split[0].local_date == "2026-12-01" and split[0].duration_minutes == 120
    assert split[1].local_date == "2026-12-02" and split[1].duration_minutes == 240

    merged = merge_intervals(split + [TimeInterval("2026-12-02", 200, 300)])
    assert merged[-1].end_minute == 300

    sched = schedule_irrigation_segments(required_hours=5.0, flow_lps=2.0, available_windows=merged)
    assert sched.feasible is True
    assert sched.scheduled_hours == pytest.approx(5.0, rel=1e-3)
    assert sum(s.volume_l for s in sched.segments) == pytest.approx(5.0 * 3600 * 2.0, rel=1e-3)


def test_decision_priority_and_expired_forecast_blocks_rain_deferral() -> None:
    base = dict(
        season_status="active",
        crop_profile_approved=True,
        soil_profile_approved=True,
        has_starting_balance=True,
        stale_or_missing_evidence=[],
        has_settling_irrigation=False,
        has_unresolved_duplicate_run=False,
        has_failed_contact_probe=False,
        failed_probe_depths=[],
        has_remaining_adequate_coverage=True,
        taw_mm=100.0,
        raw_mm=50.0,
        shortage_mm=48.0,
        trigger_fraction_of_raw=0.9,
        forecast_status="fresh",
        expected_rain_mm_before_deadline=30.0,
        rain_deferral_coverage_ratio=0.5,
        has_feasible_power_window=True,
    )
    assert evaluate_decision(DecisionInput(**base)).decision_code == "wait_for_rain"

    expired = {**base, "forecast_status": "expired"}
    res = evaluate_decision(DecisionInput(**expired))
    assert res.decision_code == "water_needed_today"
    assert "rain_not_evaluated_forecast_unavailable" in res.reason_codes


def test_nutrition_dap_mop_urea_and_overdue_never_applied() -> None:
    dap = ProductLabel("DAP 18-46-0", n_pct=18, p2o5_pct=46, k2o_pct=0, bag_weight_kg=50)
    mop = ProductLabel("MOP 0-0-60", n_pct=0, p2o5_pct=0, k2o_pct=60, bag_weight_kg=50)
    urea = ProductLabel("Urea 46-0-0", n_pct=46, p2o5_pct=0, k2o_pct=0, bag_weight_kg=45)

    res = calculate_dap_mop_urea_plan(
        area_ha=1.0,
        target_n_kg_ha=120,
        target_p2o5_kg_ha=60,
        target_k2o_kg_ha=40,
        dap=dap,
        mop=mop,
        urea=urea,
    )
    assert not res.issues
    assert sum(a.p2o5_supplied_kg for a in res.allocations) == pytest.approx(60.0, abs=0.1)
    assert sum(a.k2o_supplied_kg for a in res.allocations) == pytest.approx(40.0, abs=0.1)
    assert sum(a.n_supplied_kg for a in res.allocations) == pytest.approx(120.0, abs=0.1)

    bags, loose = split_into_bags(125.0, 50.0)
    assert bags == 2 and loose == 25.0

    # Passed due date MUST become overdue, never applied
    status = evaluate_task_status(
        due_date_str="2026-12-01",
        today_str="2026-12-20",
        planned_mass_kg=50.0,
        applied_mass_kg=0.0,
    )
    assert status == "overdue"


def test_csv_validation_and_formula_escape() -> None:
    bad_csv = (
        "date,minimum_air_temperature_c,maximum_air_temperature_c,rain_mm,irrigation_mm,soil_moisture_m3_per_m3\n"
        "2026-12-01,30,20,-5,10,1.5\n"
    )
    res = validate_daily_csv(csv_text=bad_csv)
    codes = {e.code for e in res.errors}
    assert "temp_order_invalid" in codes
    assert "negative_rain" in codes
    assert "invalid_moisture_fraction" in codes

    assert safe_csv_cell("=CMD|' /C calc'!A0").startswith("'")
    assert safe_csv_cell("+SUM(A1:A2)").startswith("'")
