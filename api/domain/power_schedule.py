"""Electricity availability windows and irrigation run segment scheduling."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, time, timedelta


@dataclass(frozen=True)
class TimeInterval:
    local_date: str
    start_minute: int  # 0..1440
    end_minute: int  # 0..1440

    @property
    def duration_minutes(self) -> int:
        return max(0, self.end_minute - self.start_minute)


def _parse_hhmm(value: str) -> int:
    parts = value.strip().split(":")
    hour = int(parts[0])
    minute = int(parts[1])
    if hour == 24 and minute == 0:
        return 1440
    parsed = time(hour=hour, minute=minute)
    return parsed.hour * 60 + parsed.minute


def split_overnight_window(local_date_str: str, start_hhmm: str, end_hhmm: str) -> list[TimeInterval]:
    """Split an overnight interval (e.g. 22:00 to 04:00) at the local midnight boundary."""
    start_m = _parse_hhmm(start_hhmm)
    end_m = _parse_hhmm(end_hhmm)
    if start_m == end_m:
        return []
    if end_m > start_m:
        return [TimeInterval(local_date=local_date_str, start_minute=start_m, end_minute=end_m)]
    next_day = (date.fromisoformat(local_date_str) + timedelta(days=1)).isoformat()
    return [
        TimeInterval(local_date=local_date_str, start_minute=start_m, end_minute=1440),
        TimeInterval(local_date=next_day, start_minute=0, end_minute=end_m),
    ]


def merge_intervals(intervals: list[TimeInterval]) -> list[TimeInterval]:
    """Merge overlapping or adjacent intervals per local date."""
    by_date: dict[str, list[TimeInterval]] = {}
    for item in intervals:
        if item.duration_minutes > 0:
            by_date.setdefault(item.local_date, []).append(item)

    merged: list[TimeInterval] = []
    for d in sorted(by_date.keys()):
        sorted_items = sorted(by_date[d], key=lambda x: (x.start_minute, x.end_minute))
        cur_start = sorted_items[0].start_minute
        cur_end = sorted_items[0].end_minute
        for nxt in sorted_items[1:]:
            if nxt.start_minute <= cur_end:
                cur_end = max(cur_end, nxt.end_minute)
            else:
                merged.append(TimeInterval(d, cur_start, cur_end))
                cur_start, cur_end = nxt.start_minute, nxt.end_minute
        merged.append(TimeInterval(d, cur_start, cur_end))
    return merged


def _fmt_hhmm(minute: int) -> str:
    if minute >= 1440:
        return "24:00"
    return f"{minute // 60:02d}:{minute % 60:02d}"


@dataclass(frozen=True)
class PlannedSegment:
    local_date: str
    start_time: str
    end_time: str
    duration_minutes: int
    volume_l: float


@dataclass(frozen=True)
class ScheduleResult:
    segments: list[PlannedSegment]
    scheduled_hours: float
    remaining_hours: float
    feasible: bool
    conflict_reason: str | None


def schedule_irrigation_segments(
    *,
    required_hours: float,
    flow_lps: float,
    available_windows: list[TimeInterval],
    max_segment_minutes: int | None = None,
) -> ScheduleResult:
    """Allocate required runtime across merged feeder windows while preserving total volume."""
    if required_hours <= 0:
        return ScheduleResult([], 0.0, 0.0, True, None)
    if flow_lps <= 0:
        return ScheduleResult([], 0.0, round(required_hours, 2), False, "measured_flow_missing")

    merged = merge_intervals(available_windows)
    if not merged:
        return ScheduleResult([], 0.0, round(required_hours, 2), False, "no_power_window_configured")

    remaining_min = required_hours * 60.0
    segments: list[PlannedSegment] = []

    for win in merged:
        if remaining_min <= 0.001:
            break
        cap = win.duration_minutes
        if max_segment_minutes is not None and max_segment_minutes > 0:
            cap = min(cap, max_segment_minutes)
        take = min(remaining_min, float(cap))
        if take <= 0:
            continue
        end_m = int(round(win.start_minute + take))
        actual_min = max(0, end_m - win.start_minute)
        if actual_min == 0:
            continue
        vol = actual_min * 60.0 * flow_lps
        segments.append(
            PlannedSegment(
                local_date=win.local_date,
                start_time=_fmt_hhmm(win.start_minute),
                end_time=_fmt_hhmm(end_m),
                duration_minutes=actual_min,
                volume_l=round(vol, 1),
            )
        )
        remaining_min -= actual_min

    total_scheduled_min = sum(s.duration_minutes for s in segments)
    scheduled_hours = total_scheduled_min / 60.0
    shortfall_hours = max(0.0, required_hours - scheduled_hours)
    feasible = shortfall_hours <= 0.02
    return ScheduleResult(
        segments=segments,
        scheduled_hours=round(scheduled_hours, 2),
        remaining_hours=round(shortfall_hours, 2),
        feasible=feasible,
        conflict_reason=None if feasible else "insufficient_power_window_capacity",
    )
