"""CSV daily import validator matching Section 10 column order and safety checks."""

from __future__ import annotations

import csv
import hashlib
import io
from dataclasses import dataclass
from datetime import date


EXPECTED_COLUMNS = [
    "date",
    "minimum_air_temperature_c",
    "maximum_air_temperature_c",
    "rain_mm",
    "irrigation_mm",
    "soil_moisture_m3_per_m3",
]


@dataclass(frozen=True)
class CsvRowError:
    row_number: int
    field: str
    code: str
    message: str


@dataclass(frozen=True)
class ValidatedCsvResult:
    content_hash: str
    valid_rows: list[dict[str, object]]
    errors: list[CsvRowError]


def _parse_optional_float(raw: str | None) -> float | None:
    if raw is None:
        return None
    stripped = raw.strip()
    if stripped == "":
        return None
    return float(stripped)


def validate_daily_csv(
    *,
    csv_text: str,
    has_header: bool = True,
    column_mapping: list[str] | None = None,
    season_start_date: str | None = None,
    season_end_date: str | None = None,
) -> ValidatedCsvResult:
    content_hash = hashlib.sha256(csv_text.encode("utf-8")).hexdigest()
    reader = csv.reader(io.StringIO(csv_text.strip()))
    all_rows = list(reader)
    if not all_rows:
        return ValidatedCsvResult(content_hash, [], [CsvRowError(0, "file", "empty_csv", "CSV file is empty.")])

    errors: list[CsvRowError] = []
    valid_rows: list[dict[str, object]] = []
    seen_dates: set[str] = set()

    if has_header:
        headers = [h.strip() for h in all_rows[0]]
        data_rows = list(enumerate(all_rows[1:], start=2))
    else:
        if not column_mapping or len(column_mapping) != len(EXPECTED_COLUMNS):
            return ValidatedCsvResult(
                content_hash,
                [],
                [CsvRowError(0, "mapping", "mapping_required", "Column mapping is required for headerless CSV files.")],
            )
        headers = column_mapping
        data_rows = list(enumerate(all_rows, start=1))

    s_start = date.fromisoformat(season_start_date) if season_start_date else None
    s_end = date.fromisoformat(season_end_date) if season_end_date else None

    for row_num, cells in data_rows:
        if not any(c.strip() for c in cells):
            continue
        if len(cells) < len(headers):
            cells = cells + [""] * (len(headers) - len(cells))
        mapped = {headers[i]: cells[i].strip() for i in range(len(headers))}

        date_str = mapped.get("date", "")
        parsed_date: date | None = None
        try:
            parsed_date = date.fromisoformat(date_str)
        except ValueError:
            errors.append(CsvRowError(row_num, "date", "invalid_date", f"Invalid ISO date: {date_str!r}"))
            continue

        if date_str in seen_dates:
            errors.append(CsvRowError(row_num, "date", "duplicate_date", f"Duplicate date: {date_str}"))
            continue
        seen_dates.add(date_str)

        if s_start and parsed_date < s_start:
            errors.append(CsvRowError(row_num, "date", "before_season_start", "Date precedes season sowing date."))
        if s_end and parsed_date > s_end:
            errors.append(CsvRowError(row_num, "date", "after_season_end", "Date is after season end date."))

        try:
            t_min = _parse_optional_float(mapped.get("minimum_air_temperature_c"))
        except ValueError:
            errors.append(CsvRowError(row_num, "minimum_air_temperature_c", "invalid_number", "Invalid minimum temperature."))
            t_min = None
        try:
            t_max = _parse_optional_float(mapped.get("maximum_air_temperature_c"))
        except ValueError:
            errors.append(CsvRowError(row_num, "maximum_air_temperature_c", "invalid_number", "Invalid maximum temperature."))
            t_max = None
        if t_min is not None and t_max is not None and t_max < t_min:
            errors.append(CsvRowError(row_num, "maximum_air_temperature_c", "temp_order_invalid", "Maximum temperature cannot be below minimum."))

        try:
            rain = _parse_optional_float(mapped.get("rain_mm"))
        except ValueError:
            errors.append(CsvRowError(row_num, "rain_mm", "invalid_number", "Invalid rain value."))
            rain = None
        if rain is not None and rain < 0:
            errors.append(CsvRowError(row_num, "rain_mm", "negative_rain", "Rain cannot be negative."))

        try:
            irr = _parse_optional_float(mapped.get("irrigation_mm"))
        except ValueError:
            errors.append(CsvRowError(row_num, "irrigation_mm", "invalid_number", "Invalid irrigation depth."))
            irr = None
        if irr is not None and irr < 0:
            errors.append(CsvRowError(row_num, "irrigation_mm", "negative_irrigation", "Irrigation depth cannot be negative."))

        try:
            sm = _parse_optional_float(mapped.get("soil_moisture_m3_per_m3"))
        except ValueError:
            errors.append(CsvRowError(row_num, "soil_moisture_m3_per_m3", "invalid_number", "Invalid soil moisture value."))
            sm = None
        if sm is not None and not (0.0 <= sm <= 1.0):
            errors.append(CsvRowError(row_num, "soil_moisture_m3_per_m3", "invalid_moisture_fraction", "Volumetric moisture must be between 0 and 1 cubic metres per cubic metre."))

        valid_rows.append(
            {
                "date": date_str,
                "minimum_air_temperature_c": t_min,
                "maximum_air_temperature_c": t_max,
                "rain_mm": rain,
                "irrigation_mm": irr,
                "soil_moisture_m3_per_m3": sm,
            }
        )

    return ValidatedCsvResult(content_hash=content_hash, valid_rows=valid_rows, errors=errors)
