"""Sensor Q&A and daily digest service (Gemini query plans + offline keyword fallback)."""

from __future__ import annotations

import re
from collections import Counter, defaultdict

import sensor_store
from config import settings
from sensor_rules import RULES
from sensor_schemas import (
    AlertOut,
    AssetDigestItem,
    SensorAskResponse,
    SensorDigestResponse,
    SensorQueryPlan,
)
from services.gemini_service import GeminiServiceError
from services.inference_router import run_structured_inference

_TRIAGE_RANK = {"RED": 0, "YELLOW": 1, "GREEN": 2}

_QA_PLAN_SYSTEM_PROMPT = """
You translate hospital facility telemetry questions into a structured query plan.
Return strictly valid JSON matching SensorQueryPlan:
- tool: one of "get_alerts", "get_excursions", "get_asset_status", "get_readings_summary", "daily_digest".
- asset_id: specific asset id if mentioned (e.g. "VF-01", "FZ-01", "AHU-OT1", "CR-01"), else null.
- asset_type: one of "vaccine_fridge", "freezer", "hvac_ahu", "cleanroom" if implied, else null.
- metric: one of "temperature_c", "humidity_pct", "pressure_pa", "power_kw", "co2_ppm", "door_open", "occupancy" if implied, else null.
- status: "open", "approved", or "dismissed" if asked about alert status, else null.
- window_hours: integer 1..720 (default 24).
""".strip()

_ASSET_TYPE_KEYWORDS = {
    "vaccine_fridge": ("vaccine", "fridge", "refrigerator", "cold chain"),
    "freezer": ("freezer", "ultra-low", "biobank"),
    "hvac_ahu": ("hvac", "ahu", "air handling", "ot "),
    "cleanroom": ("cleanroom", "clean room", "isolation"),
}

_METRIC_KEYWORDS = {
    "temperature_c": ("temperature", "temp", "warm", "hot", "cold", "freeze"),
    "humidity_pct": ("humidity", "rh", "moisture"),
    "pressure_pa": ("pressure", "pascal", "pa ", "differential"),
    "power_kw": ("power", "outage", "blackout", "kw", "electric"),
    "co2_ppm": ("co2", "carbon dioxide", "air quality"),
    "door_open": ("door", "ajar"),
    "occupancy": ("occupancy", "people", "crowd", "headcount"),
}


def _extract_hours(text: str, default: int = 24) -> int:
    m = re.search(r"(\d+)\s*(h|hr|hrs|hour|hours)\b", text)
    if m:
        return max(1, min(720, int(m.group(1))))
    d = re.search(r"(\d+)\s*(d|day|days)\b", text)
    if d:
        return max(1, min(720, int(d.group(1)) * 24))
    if "week" in text:
        return 168
    return default


def _offline_plan(question: str, known_asset_ids: list[str]) -> SensorQueryPlan:
    q = question.lower()
    asset_id = next((aid for aid in known_asset_ids if aid.lower() in q), None)
    asset_type = next(
        (atype for atype, kws in _ASSET_TYPE_KEYWORDS.items() if any(k in q for k in kws)),
        None,
    )
    metric = next(
        (m for m, kws in _METRIC_KEYWORDS.items() if any(k in q for k in kws)),
        None,
    )
    status = None
    for s in ("open", "approved", "dismissed"):
        if s in q:
            status = s
            break
    if status is None and "pending" in q:
        status = "open"

    if any(k in q for k in ("digest", "daily summary", "shift summary", "overview", "report")):
        tool = "daily_digest"
    elif any(k in q for k in ("excursion", "out of range", "breach", "exceed", "violation", "over limit")):
        tool = "get_excursions"
    elif any(k in q for k in ("status", "latest", "current", "right now", "health", "online")):
        tool = "get_asset_status"
    elif any(k in q for k in ("average", "avg", "min", "max", "reading", "trend", "stats", "range")):
        tool = "get_readings_summary"
    else:
        tool = "get_alerts"

    return SensorQueryPlan(
        tool=tool,
        asset_id=asset_id,
        asset_type=asset_type,
        metric=metric,
        status=status,
        window_hours=_extract_hours(q, 24),
    )


def _metric_stats(readings: list[dict]) -> dict[tuple[str, str], dict]:
    grouped: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for r in readings:
        grouped[(r["asset_id"], r["metric"])].append(r)

    stats: dict[tuple[str, str], dict] = {}
    for key, pts in grouped.items():
        vals = [p["value"] for p in pts]
        latest = pts[-1]
        stats[key] = {
            "count": len(vals),
            "min": round(min(vals), 3),
            "max": round(max(vals), 3),
            "avg": round(sum(vals) / len(vals), 3),
            "latest": round(latest["value"], 3),
            "latest_ts": latest["ts"],
            "unit": latest.get("unit"),
        }
    return stats


def _is_excursion(asset_type: str, metric: str, value: float) -> str | None:
    cfg = RULES.get(asset_type, {}).get(metric, {})
    if "low" in cfg and value < cfg["low"]:
        return f"below {cfg['low']}"
    if "high" in cfg and value > cfg["high"]:
        return f"above {cfg['high']}"
    if metric == "door_open" and value >= 0.5:
        return "door open"
    return None


def build_digest(hours: int = 24) -> SensorDigestResponse:
    """Compute a grounded facility telemetry digest over the trailing `hours` window."""
    since_iso, anchor_iso = sensor_store.query_window(hours)
    assets = sensor_store.list_assets()
    readings = sensor_store.query_readings_window(since_iso)
    alerts = sensor_store.query_alerts_window(since_iso, limit=500)

    stats = _metric_stats(readings)
    r_counts = Counter(r["asset_id"] for r in readings)
    alerts_by_asset: dict[str, list[dict]] = defaultdict(list)
    for a in alerts:
        alerts_by_asset[a["asset_id"]].append(a)

    asset_summaries: list[AssetDigestItem] = []
    for a in assets:
        aid = a["asset_id"]
        open_alerts = [x for x in alerts_by_asset[aid] if x["status"] == "open"]
        if any(x["triage_level"] == "RED" for x in open_alerts):
            status = "CRITICAL"
        elif open_alerts:
            status = "WARNING"
        else:
            status = "NORMAL"
        metrics = {m: s for (k_aid, m), s in stats.items() if k_aid == aid}
        asset_summaries.append(
            AssetDigestItem(
                asset_id=aid,
                asset_type=a["asset_type"],
                name=a["name"],
                location=a["location"],
                status=status,
                open_alerts=len(open_alerts),
                readings_count=r_counts[aid],
                metrics=metrics,
            )
        )

    triage_counts = {"RED": 0, "YELLOW": 0, "GREEN": 0}
    status_counts = Counter(a["status"] for a in alerts)
    for a in alerts:
        triage_counts[a["triage_level"]] = triage_counts.get(a["triage_level"], 0) + 1

    ranked = sorted(
        alerts,
        key=lambda a: (0 if a["status"] == "open" else 1, _TRIAGE_RANK.get(a["triage_level"], 9), a["detected_ts"]),
    )
    top_alerts = [AlertOut(**a) for a in ranked[:10]]

    flagged = [f"{s.asset_id} ({s.status})" for s in asset_summaries if s.status != "NORMAL"]
    flagged_text = f" Flagged assets: {', '.join(flagged)}." if flagged else " All monitored assets normal."
    narrative = (
        f"Last {hours}h: {len(assets)} assets monitored, {len(readings)} readings stored, "
        f"{len(alerts)} alerts ({status_counts['open']} open: "
        f"{triage_counts['RED']} RED, {triage_counts['YELLOW']} YELLOW, {triage_counts['GREEN']} GREEN)."
        f"{flagged_text}"
    )

    return SensorDigestResponse(
        window_hours=hours,
        window_start=since_iso,
        window_end=anchor_iso,
        assets_monitored=len(assets),
        readings_count=len(readings),
        alerts_total=len(alerts),
        alerts_open=status_counts["open"],
        alerts_approved=status_counts["approved"],
        alerts_dismissed=status_counts["dismissed"],
        by_triage_level=triage_counts,
        asset_summaries=asset_summaries,
        top_alerts=top_alerts,
        narrative=narrative,
        source_mode="offline_fallback",
        evidence_ref=f"sensor_db:daily_digest:window={hours}h",
    )


def _execute_plan(plan: SensorQueryPlan) -> tuple[str, list[dict]]:
    since_iso, _ = sensor_store.query_window(plan.window_hours)

    if plan.tool == "daily_digest":
        digest = build_digest(plan.window_hours)
        return digest.narrative, [s.model_dump() for s in digest.asset_summaries]

    if plan.tool == "get_alerts":
        alerts = sensor_store.query_alerts_window(
            since_iso=since_iso,
            asset_id=plan.asset_id,
            asset_type=plan.asset_type,
            metric=plan.metric,
            status=plan.status,
            limit=100,
        )
        rows = [
            {
                "id": a["id"],
                "asset_id": a["asset_id"],
                "asset_type": a.get("asset_type"),
                "metric": a["metric"],
                "rule": a["rule"],
                "triage_level": a["triage_level"],
                "status": a["status"],
                "peak_value": a["peak_value"],
                "detected_ts": a["detected_ts"],
                "message": a["message"],
            }
            for a in alerts
        ]
        if not rows:
            return f"No matching alerts found in the last {plan.window_hours}h.", []
        red = sum(1 for r in rows if r["triage_level"] == "RED")
        open_n = sum(1 for r in rows if r["status"] == "open")
        return f"Found {len(rows)} alerts in the last {plan.window_hours}h ({open_n} open, {red} RED).", rows

    if plan.tool == "get_excursions":
        readings = sensor_store.query_readings_window(
            since_iso, asset_id=plan.asset_id, asset_type=plan.asset_type, metric=plan.metric
        )
        excursions = []
        for r in readings:
            reason = _is_excursion(r["asset_type"], r["metric"], r["value"])
            if reason:
                excursions.append(
                    {
                        "asset_id": r["asset_id"],
                        "asset_type": r["asset_type"],
                        "metric": r["metric"],
                        "value": round(r["value"], 3),
                        "unit": r["unit"],
                        "reason": reason,
                        "ts": r["ts"],
                    }
                )
        if not excursions:
            return f"No out-of-range excursions detected in the last {plan.window_hours}h.", []
        assets = sorted({e["asset_id"] for e in excursions})
        return (
            f"Found {len(excursions)} out-of-range readings across {', '.join(assets)} "
            f"in the last {plan.window_hours}h.",
            excursions[-100:],
        )

    readings = sensor_store.query_readings_window(
        since_iso, asset_id=plan.asset_id, asset_type=plan.asset_type, metric=plan.metric
    )
    stats = _metric_stats(readings)

    if plan.tool == "get_readings_summary":
        rows = [{"asset_id": aid, "metric": m, **s} for (aid, m), s in sorted(stats.items())]
        if not rows:
            return f"No readings available in the last {plan.window_hours}h.", []
        return f"Computed summary stats for {len(rows)} asset-metric series over the last {plan.window_hours}h.", rows

    # get_asset_status
    assets = sensor_store.list_assets()
    open_alerts = Counter(a["asset_id"] for a in sensor_store.query_alerts_window(status="open", limit=500))
    rows = []
    for a in assets:
        aid = a["asset_id"]
        if plan.asset_id and aid != plan.asset_id:
            continue
        if plan.asset_type and a["asset_type"] != plan.asset_type:
            continue
        latest_metrics = {
            m: {"value": s["latest"], "unit": s["unit"], "ts": s["latest_ts"]}
            for (k_aid, m), s in stats.items()
            if k_aid == aid and (plan.metric is None or m == plan.metric)
        }
        rows.append(
            {
                "asset_id": aid,
                "asset_type": a["asset_type"],
                "name": a["name"],
                "open_alerts": open_alerts[aid],
                "latest": latest_metrics,
            }
        )
    if not rows:
        return "No matching registered assets found.", []
    return f"Status for {len(rows)} asset(s) over the last {plan.window_hours}h.", rows


def answer_question(question: str, window_hours_override: int | None = None) -> SensorAskResponse:
    """Plan a sensor telemetry query (Gemini or offline fallback) and execute it on stored data."""
    assets = sensor_store.list_assets()
    known_ids = [a["asset_id"] for a in assets]
    source_mode = "offline_fallback"
    plan: SensorQueryPlan | None = None

    if settings.is_gemini_configured:
        try:
            prompt = (
                f"Known asset_ids: {known_ids}\n"
                f"Question: {question}"
            )
            plan = run_structured_inference(
                system_instruction=_QA_PLAN_SYSTEM_PROMPT,
                prompt_text=prompt,
                schema_cls=SensorQueryPlan,
            )
            source_mode = "gemini"
        except GeminiServiceError:
            plan = None

    if plan is None:
        plan = _offline_plan(question, known_ids)

    if window_hours_override is not None:
        plan.window_hours = window_hours_override

    answer, evidence = _execute_plan(plan)
    return SensorAskResponse(
        question=question,
        answer=answer,
        plan=plan,
        evidence=evidence,
        row_count=len(evidence),
        source_mode=source_mode,
        evidence_ref=f"sensor_db:{plan.tool}:window={plan.window_hours}h",
    )
