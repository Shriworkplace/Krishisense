"""Crop age, growth stage, crop coefficient (Kc), and rooting depth calculations."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta


@dataclass(frozen=True)
class CropProfileParams:
    crop_code: str
    stage_lengths: dict[str, int]  # initial, development, mid, late
    kc_values: dict[str, float]  # initial, mid, end
    root_depth_min_m: float
    root_depth_max_m: float
    depletion_fraction: float | None = None
    rain_deferral_coverage_ratio: float | None = None
    approved: bool = False
    version: str = "unapproved"


@dataclass(frozen=True)
class GrowthStageResult:
    status: str  # upcoming_sowing | active | past_expected_harvest
    crop_day: int | None
    stage_code: str | None
    kc: float | None
    root_depth_m: float | None
    expected_harvest_date: str | None
    stage_source: str  # observed | profile_estimate | unavailable


def compute_crop_stage(
    *,
    sowing_date_str: str,
    target_date_str: str,
    profile: CropProfileParams | None,
    observed_stage: str | None = None,
) -> GrowthStageResult:
    sowing = date.fromisoformat(sowing_date_str)
    target = date.fromisoformat(target_date_str)
    delta_days = (target - sowing).days

    if delta_days < 0:
        expected_harvest = None
        if profile is not None:
            total = sum(profile.stage_lengths.get(k, 0) for k in ("initial", "development", "mid", "late"))
            if total > 0:
                expected_harvest = (sowing + timedelta(days=total)).isoformat()
        return GrowthStageResult(
            status="upcoming_sowing",
            crop_day=None,
            stage_code=None,
            kc=None,
            root_depth_m=None,
            expected_harvest_date=expected_harvest,
            stage_source="unavailable",
        )

    if profile is None:
        return GrowthStageResult(
            status="active",
            crop_day=delta_days,
            stage_code=observed_stage,
            kc=None,
            root_depth_m=None,
            expected_harvest_date=None,
            stage_source="observed" if observed_stage else "unavailable",
        )

    l_ini = max(0, int(profile.stage_lengths.get("initial", 0)))
    l_dev = max(0, int(profile.stage_lengths.get("development", 0)))
    l_mid = max(0, int(profile.stage_lengths.get("mid", 0)))
    l_late = max(0, int(profile.stage_lengths.get("late", 0)))
    total_days = l_ini + l_dev + l_mid + l_late
    expected_harvest = (sowing + timedelta(days=total_days)).isoformat() if total_days > 0 else None

    kc_ini = float(profile.kc_values["initial"])
    kc_mid = float(profile.kc_values["mid"])
    kc_end = float(profile.kc_values["end"])
    zr_min = float(profile.root_depth_min_m)
    zr_max = float(profile.root_depth_max_m)

    if delta_days < l_ini:
        stage_code = "initial"
        kc = kc_ini
        root_depth = zr_min
        status = "active"
    elif delta_days < l_ini + l_dev:
        stage_code = "development"
        frac = (delta_days - l_ini) / l_dev if l_dev > 0 else 1.0
        kc = kc_ini + frac * (kc_mid - kc_ini)
        root_depth = zr_min + frac * (zr_max - zr_min)
        status = "active"
    elif delta_days < l_ini + l_dev + l_mid:
        stage_code = "mid"
        kc = kc_mid
        root_depth = zr_max
        status = "active"
    elif delta_days <= total_days:
        stage_code = "late"
        frac = (delta_days - (l_ini + l_dev + l_mid)) / l_late if l_late > 0 else 1.0
        kc = kc_mid + frac * (kc_end - kc_mid)
        root_depth = zr_max
        status = "active"
    else:
        stage_code = "late_extended"
        kc = kc_end
        root_depth = zr_max
        status = "past_expected_harvest"

    if observed_stage:
        return GrowthStageResult(
            status=status,
            crop_day=delta_days,
            stage_code=observed_stage,
            kc=round(kc, 3),
            root_depth_m=round(root_depth, 3),
            expected_harvest_date=expected_harvest,
            stage_source="observed",
        )

    return GrowthStageResult(
        status=status,
        crop_day=delta_days,
        stage_code=stage_code,
        kc=round(kc, 3),
        root_depth_m=round(root_depth, 3),
        expected_harvest_date=expected_harvest,
        stage_source="profile_estimate",
    )
