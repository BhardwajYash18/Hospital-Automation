"""Hospital sensor simulator: the first adapter.

Generates realistic readings (with labelled faults) and sends them through the
same POST /api/v1/sensor/readings door that real hardware adapters will use.
Only the standard library is needed.

Run from the backend folder (API must be running):
    python adapters\\simulator.py --minutes 1440 --truth-out truth.json
"""

from __future__ import annotations

import argparse
import json
import math
import os
import random
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

ASSETS = [
    {"asset_id": "VF-01", "asset_type": "vaccine_fridge", "name": "Ward 3 vaccine fridge", "location": "Ward 3"},
    {"asset_id": "FZ-01", "asset_type": "freezer", "name": "Pharmacy freezer", "location": "Pharmacy"},
    {"asset_id": "AHU-OT1", "asset_type": "hvac_ahu", "name": "Operating theatre 1 air handler", "location": "OT 1"},
    {"asset_id": "CR-01", "asset_type": "cleanroom", "name": "Pharmacy cleanroom", "location": "Pharmacy"},
]

# asset -> metric -> (setpoint, noise sd, cycle amplitude, cycle period in minutes)
PROFILE = {
    "VF-01": {"temperature_c": (5.0, 0.12, 0.6, 40), "door_open": (0.0, 0.0, 0.0, 1)},
    "FZ-01": {"temperature_c": (-20.0, 0.2, 1.0, 55)},
    "AHU-OT1": {"temperature_c": (21.0, 0.1, 0.3, 90), "humidity_pct": (45.0, 0.8, 2.0, 120),
                "power_kw": (3.5, 0.1, 0.2, 60)},
    "CR-01": {"pressure_pa": (15.0, 0.4, 0.5, 70), "humidity_pct": (45.0, 0.8, 1.5, 100),
              "temperature_c": (20.5, 0.1, 0.2, 80)},
}

ALL_SCENARIOS = ["door_open", "slow_drift", "power_cut", "pressure_loss", "sensor_dropout"]


def build_events(minutes: int, names: list[str]) -> tuple[list[dict], list[dict]]:
    """Return (effects per metric, ground-truth list per scenario)."""

    def place(frac: float, dur: int) -> int:
        return int(max(0, min(minutes * frac, minutes - dur)))

    drift_dur = max(60, int(minutes * 0.25))
    defs = {
        "door_open": (0.25, 30, [
            ("VF-01", "temperature_c", "spike", {"magnitude": 6.0, "rise_min": 10}),
            ("VF-01", "door_open", "set", {"value": 1.0, "dur": 10}),
        ]),
        "slow_drift": (0.40, drift_dur, [
            ("FZ-01", "temperature_c", "drift", {"magnitude": 5.0}),
        ]),
        "power_cut": (0.65, 45, [
            ("AHU-OT1", "power_kw", "set", {"value": 0.0}),
            ("AHU-OT1", "temperature_c", "drift", {"magnitude": 3.0}),
        ]),
        "pressure_loss": (0.80, 30, [
            ("CR-01", "pressure_pa", "spike", {"magnitude": -12.0, "rise_min": 8}),
        ]),
        "sensor_dropout": (0.90, 25, [
            ("VF-01", "temperature_c", "skip", {}),
            ("VF-01", "door_open", "skip", {}),
        ]),
    }
    effects, truth = [], []
    for name in names:
        frac, dur, items = defs[name]
        start = place(frac, dur)
        for asset, metric, kind, params in items:
            effects.append({"asset_id": asset, "metric": metric, "kind": kind,
                            "start_min": start, "duration_min": params.get("dur", dur), **params})
        truth.append({"scenario": name, "asset_id": items[0][0], "metric": items[0][1],
                      "start_min": start, "end_min": start + dur})
    return effects, truth


def _effect(ev: dict, m: float) -> tuple[str, float] | None:
    rel = m - ev["start_min"]
    if rel < 0 or rel > ev["duration_min"]:
        return None
    kind = ev["kind"]
    if kind == "skip":
        return ("skip", 0.0)
    if kind == "set":
        return ("set", ev["value"])
    if kind == "drift":
        return ("add", ev["magnitude"] * rel / ev["duration_min"])
    if kind == "spike":
        rise = ev["rise_min"]
        if rel <= rise:
            return ("add", ev["magnitude"] * rel / rise)
        return ("add", ev["magnitude"] * max(0.0, 1 - (rel - rise) / (ev["duration_min"] - rise)))
    raise ValueError(kind)


def generate(start: datetime, minutes: int, step_seconds: int = 60, scenarios: list[str] | None = None,
             seed: int = 42) -> tuple[list[dict], list[dict]]:
    """Return (readings, ground_truth). Deterministic for a given seed and start."""
    names = ALL_SCENARIOS if scenarios is None else scenarios
    effects, truth = build_events(minutes, names)
    rng = random.Random(seed)
    readings: list[dict] = []
    steps = int(minutes * 60 / step_seconds)
    for i in range(steps):
        m = i * step_seconds / 60
        ts = start + timedelta(seconds=i * step_seconds)
        for asset_id, metrics in PROFILE.items():
            for metric, (setpoint, noise, amp, period) in metrics.items():
                value = setpoint + amp * math.sin(2 * math.pi * m / period) + rng.gauss(0, noise)
                skip = False
                for ev in effects:
                    if ev["asset_id"] != asset_id or ev["metric"] != metric:
                        continue
                    res = _effect(ev, m)
                    if res is None:
                        continue
                    op, x = res
                    if op == "skip":
                        skip = True
                    elif op == "set":
                        value = x
                    else:
                        value += x
                if skip:
                    continue
                readings.append({
                    "asset_id": asset_id, "metric": metric, "value": round(value, 3),
                    "ts": ts.strftime("%Y-%m-%dT%H:%M:%SZ"), "device_id": f"SIM-{asset_id}",
                    "quality": "good", "source_mode": "simulated",
                })
    for t in truth:
        t["start_ts"] = (start + timedelta(minutes=t["start_min"])).strftime("%Y-%m-%dT%H:%M:%SZ")
        t["end_ts"] = (start + timedelta(minutes=t["end_min"])).strftime("%Y-%m-%dT%H:%M:%SZ")
    return readings, truth


def post_json(base_url: str, api_key: str | None):
    """Return a post(path, payload) -> (status, body) function using urllib."""
    def post(path: str, payload: dict) -> tuple[int, dict]:
        req = urllib.request.Request(
            base_url.rstrip("/") + path, data=json.dumps(payload).encode(), method="POST",
            headers={"Content-Type": "application/json", **({"X-API-Key": api_key} if api_key else {})})
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return resp.status, json.loads(resp.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")
    return post


def run(post, readings: list[dict], batch_size: int = 500) -> dict:
    """Register assets (existing ones are fine), then send readings in batches."""
    for asset in ASSETS:
        status, body = post("/api/v1/sensor/assets", asset)
        if status not in (201, 409):
            raise RuntimeError(f"asset {asset['asset_id']}: {status} {body}")
    inserted = duplicates = 0
    for i in range(0, len(readings), batch_size):
        status, body = post("/api/v1/sensor/readings", {"readings": readings[i:i + batch_size]})
        if status != 201:
            raise RuntimeError(f"readings batch {i}: {status} {body}")
        inserted += body["inserted"]
        duplicates += body["duplicates"]
    return {"sent": len(readings), "inserted": inserted, "duplicates": duplicates}


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--base-url", default="http://127.0.0.1:8000")
    p.add_argument("--api-key", default=os.environ.get("SENSOR_API_KEY"))
    p.add_argument("--minutes", type=int, default=1440, help="history to generate, ending now")
    p.add_argument("--step-seconds", type=int, default=60)
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--scenarios", default="all", help="all, none, or comma list of: " + ", ".join(ALL_SCENARIOS))
    p.add_argument("--truth-out", help="write ground-truth fault windows to this JSON file")
    a = p.parse_args()

    names = ALL_SCENARIOS if a.scenarios == "all" else [] if a.scenarios == "none" else a.scenarios.split(",")
    bad = [n for n in names if n not in ALL_SCENARIOS]
    if bad:
        print("Unknown scenario(s):", ", ".join(bad), file=sys.stderr)
        return 2
    start = (datetime.now(timezone.utc) - timedelta(minutes=a.minutes)).replace(second=0, microsecond=0)
    readings, truth = generate(start, a.minutes, a.step_seconds, names, a.seed)
    print(f"Generated {len(readings)} readings, {len(truth)} fault scenario(s). Sending...")
    try:
        result = run(post_json(a.base_url, a.api_key), readings)
    except (urllib.error.URLError, RuntimeError) as e:
        print("Failed:", e, file=sys.stderr)
        return 1
    print("Done:", result)
    if a.truth_out:
        with open(a.truth_out, "w", encoding="utf-8") as f:
            json.dump(truth, f, indent=2)
        print("Ground truth written to", a.truth_out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
