"""Sensor detectors: pure functions, no database, no network.

Input is a dict {(asset_id, metric): [(datetime, value), ...]} sorted by time.
Output is a list of alert dicts. Five rule types:
  threshold      value beyond a hard limit
  rapid_change   fast rise/fall inside a short window
  drift          slow trend (Theil-Sen slope), the early warning
  door_open      door open longer than allowed
  silence        no data for too long
  linked_failure two signals failing together (e.g. power loss + temperature rise)
"""

from __future__ import annotations

import bisect
import statistics
from datetime import datetime, timedelta, timezone

from sensor_rules import RULES, SETTINGS, SEVERITY

Point = tuple[datetime, float]


# ---- helpers ----------------------------------------------------------------

def _episodes(flags: list[bool], times: list[datetime], min_consec: int, merge_gap: timedelta):
    """Runs of True (>= min_consec long) -> merged episodes (start_i, end_i, detect_i)."""
    runs, i, n = [], 0, len(flags)
    while i < n:
        if flags[i]:
            j = i
            while j + 1 < n and flags[j + 1]:
                j += 1
            if j - i + 1 >= min_consec:
                runs.append([i, j, i + min_consec - 1])
            i = j + 1
        else:
            i += 1
    merged: list[list[int]] = []
    for r in runs:
        if merged and times[r[0]] - times[merged[-1][1]] <= merge_gap:
            merged[-1][1] = r[1]
        else:
            merged.append(r)
    return merged


def _evidence(pts: list[Point], start: datetime, end: datetime, pad_min: int = 5, keep: int = 10):
    lo, hi = start - timedelta(minutes=pad_min), end + timedelta(minutes=pad_min)
    seg = [(t, v) for t, v in pts if lo <= t <= hi]
    if len(seg) > keep:
        step = (len(seg) - 1) / (keep - 1)
        seg = [seg[round(i * step)] for i in range(keep)]
    return [{"ts": t.isoformat(), "value": round(v, 3)} for t, v in seg]


def _alert(asset, metric, rule, start, end, detected, peak, message, evidence):
    return {
        "asset_id": asset, "metric": metric, "rule": rule, "severity": SEVERITY[rule],
        "start_ts": start.isoformat(), "end_ts": end.isoformat() if end else None,
        "detected_ts": detected.isoformat(), "peak_value": None if peak is None else round(peak, 3),
        "message": message, "evidence": evidence,
    }


def _minutes(a: datetime, b: datetime) -> float:
    return (b - a).total_seconds() / 60


# ---- individual detectors ---------------------------------------------------

def _threshold_episodes(pts: list[Point], cfg: dict) -> list[dict]:
    times, vals = [t for t, _ in pts], [v for _, v in pts]
    merge = timedelta(minutes=SETTINGS["merge_gap_min"])
    out = []
    for kind, limit in (("above", cfg.get("high")), ("below", cfg.get("low"))):
        if limit is None:
            continue
        flags = [(v > limit) if kind == "above" else (v < limit) for v in vals]
        for s, e, d in _episodes(flags, times, SETTINGS["min_consecutive"], merge):
            seg = vals[s:e + 1]
            out.append({"kind": kind, "limit": limit, "s": times[s], "e": times[e], "d": times[d],
                        "peak": max(seg) if kind == "above" else min(seg)})
    return out


def _threshold(asset, metric, pts, cfg):
    alerts = []
    for ep in _threshold_episodes(pts, cfg):
        msg = (f"{asset} {metric} {ep['kind']} limit {ep['limit']:g} "
               f"(peak {ep['peak']:.1f}) for {_minutes(ep['s'], ep['e']):.0f} min")
        alerts.append(_alert(asset, metric, "threshold", ep["s"], ep["e"], ep["d"], ep["peak"], msg,
                             _evidence(pts, ep["s"], ep["e"])))
    return alerts


def _rapid(asset, metric, pts, cfg):
    w = timedelta(minutes=cfg["window_min"])
    limit, direction = cfg["max_change"], cfg.get("direction", "both")
    times = [t for t, _ in pts]
    flags, changes, j = [], [], 0
    for i, (t, v) in enumerate(pts):
        while j + 1 < i and pts[j + 1][0] <= t - w:
            j += 1
        change = 0.0
        if j < i and pts[j][0] <= t - w and (t - pts[j][0]) <= 2 * w:
            change = v - pts[j][1]
        changes.append(change)
        flags.append((change >= limit and direction in ("up", "both"))
                     or (-change >= limit and direction in ("down", "both")))
    alerts = []
    for s, e, d in _episodes(flags, times, SETTINGS["min_consecutive"], timedelta(minutes=SETTINGS["merge_gap_min"])):
        seg = changes[s:e + 1]
        peak = max(seg, key=abs)
        word = "rose" if peak > 0 else "fell"
        msg = f"{asset} {metric} {word} {abs(peak):.1f} within {cfg['window_min']} min"
        alerts.append(_alert(asset, metric, "rapid_change", times[s], times[e], times[d], peak, msg,
                             _evidence(pts, times[s], times[e])))
    return alerts


def _door(asset, metric, pts, cfg):
    limit = timedelta(minutes=cfg["door_max_minutes"])
    alerts, i, n = [], 0, len(pts)
    while i < n:
        if pts[i][1] >= 0.5:
            j = i
            while j + 1 < n and pts[j + 1][1] >= 0.5:
                j += 1
            if pts[j][0] - pts[i][0] >= limit:
                detected = next(t for t, _ in pts[i:j + 1] if t - pts[i][0] >= limit)
                msg = (f"{asset} door open for {_minutes(pts[i][0], pts[j][0]):.0f} min "
                       f"(limit {cfg['door_max_minutes']} min)")
                alerts.append(_alert(asset, metric, "door_open", pts[i][0], pts[j][0], detected, 1.0, msg,
                                     _evidence(pts, pts[i][0], pts[j][0])))
            i = j + 1
        else:
            i += 1
    return alerts


def _silence(asset, metric, pts, now):
    if len(pts) < 3:
        return []
    gaps = sorted(_minutes(a[0], b[0]) for a, b in zip(pts, pts[1:]))
    typical = gaps[len(gaps) // 2]
    max_gap = timedelta(minutes=max(SETTINGS["silence_gap_min"], 5 * typical))
    alerts = []
    for a, b in zip(pts, pts[1:]):
        if b[0] - a[0] > max_gap:
            msg = f"{asset} {metric} sent no data for {_minutes(a[0], b[0]):.0f} min"
            alerts.append(_alert(asset, metric, "silence", a[0], b[0], a[0] + max_gap, None, msg,
                                 _evidence([a, b], a[0], b[0], pad_min=0)))
    if now and now - pts[-1][0] > max_gap:
        msg = f"{asset} {metric} sent no data for {_minutes(pts[-1][0], now):.0f} min (still silent)"
        alerts.append(_alert(asset, metric, "silence", pts[-1][0], None, pts[-1][0] + max_gap, None, msg,
                             _evidence(pts[-2:], pts[-1][0], pts[-1][0], pad_min=0)))
    return alerts


def _theil_sen_per_hour(xs: list[float], ys: list[float]) -> float:
    slopes = [(ys[j] - ys[i]) / (xs[j] - xs[i]) for i in range(len(xs)) for j in range(i + 1, len(xs))
              if xs[j] != xs[i]]
    return statistics.median(slopes) * 60 if slopes else 0.0


def _drift(asset, metric, pts, cfg):
    """Median of 10-minute bins, then a robust trend over the last window_min minutes."""
    bin_s = 600
    bins: dict[int, list[float]] = {}
    for t, v in pts:
        bins.setdefault(int(t.timestamp()) // bin_s, []).append(v)
    keys = sorted(bins)
    bt = [((k + 1) * bin_s) / 60 for k in keys]            # bin end, in minutes (causal)
    bv = [statistics.median(bins[k]) for k in keys]
    bdt = [datetime.fromtimestamp((k + 1) * bin_s, tz=timezone.utc) for k in keys]
    window, need = cfg["window_min"], int(cfg["window_min"] / 10 * 0.7)
    direction, limit = cfg.get("direction", "both"), cfg["min_slope_per_hour"]
    flags, slopes = [], []
    for k in range(len(bt)):
        lo = bisect.bisect_right(bt, bt[k] - window)
        if k + 1 - lo < need:
            flags.append(False); slopes.append(0.0); continue
        s = _theil_sen_per_hour(bt[lo:k + 1], bv[lo:k + 1])
        slopes.append(s)
        flags.append((s >= limit and direction in ("up", "both")) or (-s >= limit and direction in ("down", "both")))
    alerts = []
    for s, e, d in _episodes(flags, bdt, 2, timedelta(minutes=30)):
        peak = max(slopes[s:e + 1], key=abs)
        msg = (f"{asset} {metric} drifting {'up' if peak > 0 else 'down'} {abs(peak):.2f} per hour "
               f"over {window} min (now {bv[e]:.1f})")
        ev = [{"ts": bdt[i].isoformat(), "value": round(bv[i], 3)} for i in range(max(0, s - 6), e + 1)]
        ev = ev[-10:]
        alerts.append(_alert(asset, metric, "drift", bdt[d], bdt[e], bdt[d], peak, msg, ev))
    return alerts


def _linked(asset, series, atype_rules, ):
    alerts = []
    for link in atype_rules.get("_linked", []):
        trig = series.get((asset, link["trigger_metric"]))
        eff = series.get((asset, link["effect_metric"]))
        trig_cfg = atype_rules.get(link["trigger_metric"], {})
        if not trig or not eff:
            continue
        for ep in _threshold_episodes(trig, trig_cfg):
            before = [v for t, v in eff if ep["s"] - timedelta(minutes=30) <= t < ep["s"]]
            if not before:
                continue
            base = statistics.median(before)
            window = [(t, v) for t, v in eff if ep["s"] <= t <= ep["e"] + timedelta(minutes=15)]
            hit = next((t for t, v in window if v - base >= link["min_rise"]), None)
            if hit is None:
                continue
            rise = max(v for _, v in window) - base
            msg = (f"{asset}: {link['trigger_metric']} lost and {link['effect_metric']} "
                   f"rose {rise:.1f} (linked failure)")
            alerts.append(_alert(asset, link["effect_metric"], "linked_failure", ep["s"], ep["e"], hit, rise,
                                 msg, _evidence(eff, ep["s"], ep["e"])))
    return alerts


# ---- entry point ------------------------------------------------------------

def detect(series: dict[tuple[str, str], list[Point]], asset_types: dict[str, str],
           now: datetime | None = None, rules: dict | None = None) -> list[dict]:
    rules = rules or RULES
    if now is None:
        now = max((pts[-1][0] for pts in series.values() if pts), default=None)
    alerts: list[dict] = []
    for (asset, metric), pts in series.items():
        if not pts:
            continue
        atype_rules = rules.get(asset_types.get(asset, ""), {})
        cfg = atype_rules.get(metric, {})
        if "low" in cfg or "high" in cfg:
            alerts += _threshold(asset, metric, pts, cfg)
        if "rapid" in cfg:
            alerts += _rapid(asset, metric, pts, cfg["rapid"])
        if "drift" in cfg:
            alerts += _drift(asset, metric, pts, cfg["drift"])
        if "door_max_minutes" in cfg:
            alerts += _door(asset, metric, pts, cfg)
        alerts += _silence(asset, metric, pts, now)
    for asset in {a for a, _ in series}:
        alerts += _linked(asset, series, rules.get(asset_types.get(asset, ""), {}))
    return sorted(alerts, key=lambda a: a["detected_ts"])
