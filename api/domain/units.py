"""Exact unit conversions and spreadsheet-safe formatting helpers."""

from __future__ import annotations

SQM_PER_ACRE = 4046.8564224
SQM_PER_HECTARE = 10000.0
SQM_PER_GUNTHA = SQM_PER_ACRE / 40.0  # 101.17141056 sqm


def area_to_sqm(value: float, unit: str) -> float:
    if value <= 0:
        raise ValueError("Area must be greater than zero.")
    unit_norm = unit.strip().lower()
    if unit_norm == "acre":
        return value * SQM_PER_ACRE
    if unit_norm == "hectare":
        return value * SQM_PER_HECTARE
    if unit_norm == "sqm":
        return value
    if unit_norm == "guntha":
        return value * SQM_PER_GUNTHA
    raise ValueError(f"Unsupported area unit: {unit}")


def sqm_to_acres(area_sqm: float) -> float:
    return area_sqm / SQM_PER_ACRE


def sqm_to_hectares(area_sqm: float) -> float:
    return area_sqm / SQM_PER_HECTARE


def depth_mm_to_litres(depth_mm: float, area_sqm: float) -> float:
    """1 millimetre over 1 square metre equals 1 litre."""
    return depth_mm * area_sqm


def depth_mm_to_m3_per_acre(depth_mm: float) -> float:
    """Gross depth in mm * 4.0468564224 = cubic metres per acre."""
    return depth_mm * (SQM_PER_ACRE / 1000.0)


def litres_to_depth_mm(volume_l: float, area_sqm: float) -> float:
    if area_sqm <= 0:
        raise ValueError("Area served must be greater than zero.")
    return volume_l / area_sqm


def pump_hours_for_litres(litres: float, flow_lps: float | None) -> float | None:
    """Return pump hours or None when flow is unknown or zero."""
    if flow_lps is None or flow_lps <= 0:
        return None
    if litres <= 0:
        return 0.0
    return litres / flow_lps / 3600.0


def safe_csv_cell(value: object) -> str:
    """Neutralize formula-like strings in CSV exports to protect spreadsheet users."""
    if value is None:
        return ""
    text = str(value)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + text
    return text
