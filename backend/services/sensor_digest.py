"""Deterministic, read-only daily facility digest built from stored sensor data."""

from __future__ import annotations

import re
import statistics
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

import sensor_store
from sensor_rules import RULES, SETTINGS, SEVERITY
from sensor_schemas import (
    AssetDigestSummary,
    DataGapItem,
    DigestDecisionItem,
    DigestDecisions,
    DigestPeriod,
    DigestTotals,
    SensorDigestResponse,
    StillOpenAlertItem,
)
from services.sensor_detect import _silence

_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


class InvalidDateError(ValueError):
    """Raised when the requested digest date is not a valid YYYY-MM-DD value."""


def _resolve_period(date_str: str | None) -> tuple[str, str, bool, datetime]:
    """Return (start_iso, end_iso, until_exclusive, end_dt)."""
    if date_str is None:
        start_iso, end_iso = sensor_store.query_window(24)
        return start_iso, end_iso, False, datetime.fromisoformat(end_iso)

    if not _DATE_RE.fullmatch(date_str):
        raise InvalidDateError(f"Invalid date '{date_str}'; expected YYYY-MM-DD.")
    try:
        day = datetime.strptime(date_str, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except ValueError as exc:
        raise InvalidDateError(f"Invalid calendar date '{date_str}'; expected YYYY-MM-DD.") from exc

    end_dt = day + timedelta(days=1)
    return day.isoformat(), end_dt.isoformat(), True, end_dt


def _is_out_of_range(asset_type: str, metric: str, value: float) -> bool:
    cfg = RULES.get(asset_type, {}).get(metric, {})
    if "low" in cfg and value < cfg["low"]:
        return True
    if "high" in cfg and value > cfg["high"]:
        return True
    if metric == "door_open" and value >= 0.5:
        return True
    return False


def _merge_intervals(intervals: list[tuple[datetime, datetime]]) -> float:
    if not intervals:
        return 0.0
    ordered = sorted(intervals)
    merged_start, merged_end = ordered[0]
    total_sec = 0.0
    for s, e in ordered[1:]:
        if s <= merged_end:
            if e > merged_end:
                merged_end = e
        else:
            total_sec += (merged_end - merged_start).total_seconds()
            merged_start, merged_end = s, e
    total_sec += (merged_end - merged_start).total_seconds()
    return round(total_sec / 60.0, 1)


def _minutes_out_of_range(
    asset_type: str,
    metric_pts: dict[str, list[tuple[datetime, float]]],
    period_end: datetime,
) -> float:
    intervals: list[tuple[datetime, datetime]] = []
    max_step = timedelta(minutes=SETTINGS["silence_gap_min"])

    for metric, pts in metric_pts.items():
        if not pts:
            continue
        gaps = [
            (b[0] - a[0]).total_seconds() / 60.0
            for a, b in zip(pts, pts[1:])
            if b[0] > a[0]
        ]
        typical_min = statistics.median(gaps) if gaps else 1.0
        typical_delta = timedelta(minutes=max(0.5, min(typical_min, SETTINGS["silence_gap_min"])))

        for i, (t, v) in enumerate(pts):
            if not _is_out_of_range(asset_type, metric, v):
                continue
            if i + 1 < len(pts):
                step = min(pts[i + 1][0] - t, max_step)
            else:
                step = min(typical_delta, max(timedelta(0), period_end - t) or typical_delta)
            if step > timedelta(0):
                intervals.append((t, t + step))

    return _merge_intervals(intervals)


def _asset_data_gaps(
    asset_id: str,
    metric_pts: dict[str, list[tuple[datetime, float]]],
    stored_silence_alerts: list[dict],
    period_end: datetime,
) -> list[DataGapItem]:
    seen: set[tuple[str, str]] = set()
    gaps: list[DataGapItem] = []

    for a in stored_silence_alerts:
        key = (a["metric"], a["start_ts"])
        if key in seen:
            continue
        seen.add(key)
        s_dt = datetime.fromisoformat(a["start_ts"])
        e_dt = datetime.fromisoformat(a["end_ts"]) if a["end_ts"] else period_end
        dur = max(0.0, round((e_dt - s_dt).total_seconds() / 60.0, 1))
        gaps.append(
            DataGapItem(
                metric=a["metric"],
                start_ts=a["start_ts"],
                end_ts=a["end_ts"],
                duration_minutes=dur,
                message=a["message"],
            )
        )

    for metric, pts in sorted(metric_pts.items()):
        for sa in _silence(asset_id, metric, pts, period_end):
            key = (sa["metric"], sa["start_ts"])
            if key in seen:
                continue
            seen.add(key)
            s_dt = datetime.fromisoformat(sa["start_ts"])
            e_dt = datetime.fromisoformat(sa["end_ts"]) if sa["end_ts"] else period_end
            dur = max(0.0, round((e_dt - s_dt).total_seconds() / 60.0, 1))
            gaps.append(
                DataGapItem(
                    metric=sa["metric"],
                    start_ts=sa["start_ts"],
                    end_ts=sa["end_ts"],
                    duration_minutes=dur,
                    message=sa["message"],
                )
            )

    return sorted(gaps, key=lambda g: (g.start_ts, g.metric))


def _build_headline(
    readings_received: int,
    alerts_raised: int,
    per_asset: list[AssetDigestSummary],
    open_alerts: list[dict],
    decisions: DigestDecisions,
) -> str:
    if readings_received == 0 and alerts_raised == 0:
        return "No sensor readings or alerts were recorded during this period."
    if alerts_raised == 0:
        active_assets = sum(1 for a in per_asset if a.status != "NO_DATA")
        return (
            f"All {active_assets} active assets stayed within limits across "
            f"{readings_received} readings with 0 alerts."
        )
    crit_open = [a for a in open_alerts if a["severity"] == "CRITICAL"]
    if crit_open:
        affected = ", ".join(sorted({a["asset_id"] for a in crit_open}))
        return (
            f"{alerts_raised} alerts raised across {readings_received} readings, "
            f"with {len(crit_open)} critical alert(s) still open on {affected}."
        )
    if open_alerts:
        reviewed = decisions.approved + decisions.dismissed
        return (
            f"{alerts_raised} alerts raised across {readings_received} readings "
            f"({len(open_alerts)} still open, {reviewed} reviewed)."
        )
    return (
        f"{alerts_raised} alerts raised across {readings_received} readings; "
        f"all reviewed ({decisions.approved} approved, {decisions.dismissed} dismissed)."
    )


def build_digest(date_str: str | None = None) -> SensorDigestResponse:
    """Build a deterministic, read-only digest for YYYY-MM-DD or trailing 24 hours."""
    start_iso, end_iso, until_exclusive, end_dt = _resolve_period(date_str)

    assets = sensor_store.list_assets()
    readings = sensor_store.query_readings_window(
        start_iso, until_iso=end_iso, until_exclusive=until_exclusive
    )
    alerts = sensor_store.query_alerts_window(
        since_iso=start_iso, until_iso=end_iso, until_exclusive=until_exclusive, limit=1000
    )
    decision_rows = sensor_store.query_decisions_window(
        start_iso, end_iso, until_exclusive=until_exclusive
    )

    series_by_asset: dict[str, dict[str, list[tuple[datetime, float]]]] = defaultdict(
        lambda: defaultdict(list)
    )
    last_reading_by_asset: dict[str, str] = {}
    for r in readings:
        aid = r["asset_id"]
        dt = datetime.fromisoformat(r["ts"])
        series_by_asset[aid][r["metric"]].append((dt, r["value"]))
        last_reading_by_asset[aid] = r["ts"]

    alerts_by_asset: dict[str, list[dict]] = defaultdict(list)
    for a in alerts:
        alerts_by_asset[a["asset_id"]].append(a)

    sev_counts = {"CRITICAL": 0, "WARNING": 0, "INFO": 0}
    rule_counts = {rule: 0 for rule in SEVERITY}
    for a in alerts:
        sev_counts[a["severity"]] = sev_counts.get(a["severity"], 0) + 1
        rule_counts[a["rule"]] = rule_counts.get(a["rule"], 0) + 1

    per_asset: list[AssetDigestSummary] = []
    data_gaps: dict[str, list[DataGapItem]] = {}
    for a in assets:
        aid = a["asset_id"]
        asset_alerts = alerts_by_asset[aid]
        open_asset_alerts = [x for x in asset_alerts if x["status"] == "open"]
        metric_pts = series_by_asset[aid]
        last_ts = last_reading_by_asset.get(aid)

        if last_ts is None:
            status = "NO_DATA"
        elif any(x["severity"] == "CRITICAL" for x in open_asset_alerts):
            status = "CRITICAL"
        elif open_asset_alerts:
            status = "WARNING"
        else:
            status = "OK"

        minutes_oor = _minutes_out_of_range(a["asset_type"], metric_pts, end_dt)
        per_asset.append(
            AssetDigestSummary(
                asset_id=aid,
                asset_type=a["asset_type"],
                name=a["name"],
                location=a["location"],
                alert_count=len(asset_alerts),
                minutes_out_of_range=minutes_oor,
                last_reading_time=last_ts,
                status=status,
            )
        )
        silence_alerts = [x for x in asset_alerts if x["rule"] == "silence"]
        data_gaps[aid] = _asset_data_gaps(aid, metric_pts, silence_alerts, end_dt)

    status_tally = Counter(d["status"] for d in decision_rows)
    decision_items = [
        DigestDecisionItem(
            alert_id=d["id"],
            asset_id=d["asset_id"],
            metric=d["metric"],
            rule=d["rule"],
            action=d["status"],
            staff_name=d["verified_by"],
            verified_at=d["verified_at"],
            notes=d["notes"],
        )
        for d in decision_rows
    ]
    decisions = DigestDecisions(
        approved=status_tally["approved"],
        dismissed=status_tally["dismissed"],
        items=decision_items,
    )

    open_alerts = [a for a in alerts if a["status"] == "open"]
    still_open_items = []
    for a in open_alerts:
        det_dt = datetime.fromisoformat(a["detected_ts"])
        is_old = (end_dt - det_dt) > timedelta(hours=1)
        still_open_items.append(
            StillOpenAlertItem(
                id=a["id"],
                asset_id=a["asset_id"],
                metric=a["metric"],
                rule=a["rule"],
                severity=a["severity"],
                triage_level=a["triage_level"],
                detected_ts=a["detected_ts"],
                older_than_1h=is_old,
                message=a["message"],
            )
        )
    still_open_items.sort(key=lambda item: (0 if item.older_than_1h else 1, item.detected_ts))

    headline = _build_headline(len(readings), len(alerts), per_asset, open_alerts, decisions)
    return SensorDigestResponse(
        period=DigestPeriod(start=start_iso, end=end_iso),
        totals=DigestTotals(
            readings_received=len(readings),
            alerts_raised=len(alerts),
            by_severity=sev_counts,
            by_check_type=rule_counts,
        ),
        per_asset=per_asset,
        decisions=decisions,
        still_open=still_open_items,
        data_gaps=data_gaps,
        headline=headline,
    )
