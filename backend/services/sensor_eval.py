"""Score the detector against the simulator's truth.json.

Run from the backend folder, with the app running and the simulator already run:
    python services\\sensor_eval.py --run --truth truth.json
(--run asks the API to run detection first.)
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.request
from datetime import datetime, timedelta


def _p(ts: str) -> datetime:
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def evaluate(truth: list[dict], alerts: list[dict], slack_min: int = 15) -> dict:
    """A fault counts as caught if an alert on the same asset was detected inside its window (+slack)."""
    slack = timedelta(minutes=slack_min)
    rows, claimed = [], set()
    for t in truth:
        s, e = _p(t["start_ts"]), _p(t["end_ts"])
        hits = [a for a in alerts if a["asset_id"] == t["asset_id"] and s <= _p(a["detected_ts"]) <= e + slack]
        claimed.update(a["id"] if "id" in a else id(a) for a in hits)
        row = {"scenario": t["scenario"], "asset_id": t["asset_id"], "caught": bool(hits),
               "delay_min": None, "rules": sorted({a["rule"] for a in hits}), "lead_min": None}
        if hits:
            row["delay_min"] = round(min((_p(a["detected_ts"]) - s).total_seconds() / 60 for a in hits), 1)
        # early warning: drift alert on a metric that later also crossed its hard limit
        for m in {a["metric"] for a in hits if a["rule"] == "drift"}:
            d = [_p(a["detected_ts"]) for a in hits if a["rule"] == "drift" and a["metric"] == m]
            lim = [_p(a["detected_ts"]) for a in hits if a["rule"] == "threshold" and a["metric"] == m]
            if d and lim:
                lead = round((min(lim) - min(d)).total_seconds() / 60, 1)
                if lead > 0:
                    row["lead_min"] = max(row["lead_min"] or 0, lead)
        rows.append(row)
    false_alarms = [a for a in alerts if (a["id"] if "id" in a else id(a)) not in claimed]
    return {"scenarios": rows, "caught": sum(r["caught"] for r in rows), "total": len(rows),
            "false_alarms": false_alarms}


def report(res: dict) -> str:
    lines = [f"{'Fault':<16}{'Asset':<10}{'Caught':<8}{'Delay(min)':<12}{'Early warning':<24}Rules"]
    for r in res["scenarios"]:
        lead = f"{r['lead_min']:.0f} min before limit" if r["lead_min"] is not None else "-"
        delay = "-" if r["delay_min"] is None else f"{r['delay_min']:.0f}"
        lines.append(f"{r['scenario']:<16}{r['asset_id']:<10}{'YES' if r['caught'] else 'NO':<8}"
                     f"{delay:<12}{lead:<24}{', '.join(r['rules'])}")
    lines.append(f"\nCaught {res['caught']} of {res['total']} faults; false alarms: {len(res['false_alarms'])}")
    for a in res["false_alarms"]:
        lines.append(f"  false alarm: {a['detected_ts']} {a['asset_id']} {a['rule']} - {a['message']}")
    return "\n".join(lines)


def _call(base: str, path: str, method: str, key: str | None):
    req = urllib.request.Request(base.rstrip("/") + path, method=method,
                                 data=b"" if method == "POST" else None,
                                 headers={**({"X-API-Key": key} if key else {})})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--base-url", default="http://127.0.0.1:8000")
    p.add_argument("--api-key", default=os.environ.get("SENSOR_API_KEY"))
    p.add_argument("--truth", default="truth.json")
    p.add_argument("--run", action="store_true", help="run detection first")
    a = p.parse_args()
    with open(a.truth, encoding="utf-8") as f:
        truth = json.load(f)
    if a.run:
        print("Detection run:", _call(a.base_url, "/api/v1/sensor/detect/run", "POST", a.api_key))
    alerts = _call(a.base_url, "/api/v1/sensor/alerts?limit=1000", "GET", a.api_key)
    print(report(evaluate(truth, alerts)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
