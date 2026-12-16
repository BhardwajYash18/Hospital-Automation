import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest

from adapters import simulator
from services.sensor_detect import detect
from services.sensor_eval import evaluate, report
from tests.test_sensor_api import client, db_path  # noqa: F401  (fixtures)

START = datetime(2026, 12, 10, tzinfo=timezone.utc)
TYPES = {a["asset_id"]: a["asset_type"] for a in simulator.ASSETS}


def _series(readings):
    d = defaultdict(list)
    for r in readings:
        d[(r["asset_id"], r["metric"])].append((datetime.fromisoformat(r["ts"].replace("Z", "+00:00")), r["value"]))
    return {k: sorted(v) for k, v in d.items()}


@pytest.mark.parametrize("seed", [1, 2, 3, 4, 5])
def test_no_false_alarms_on_normal_data(seed):
    readings, _ = simulator.generate(START, 1440, scenarios=[], seed=seed)
    assert detect(_series(readings), TYPES) == []


@pytest.mark.parametrize("seed", [1, 2, 3, 42])
def test_all_five_faults_caught_without_false_alarms(seed):
    readings, truth = simulator.generate(START, 1440, seed=seed)
    alerts = detect(_series(readings), TYPES)
    res = evaluate(truth, alerts)
    assert res["caught"] == res["total"] == 5, report(res)
    assert res["false_alarms"] == [], report(res)


def test_each_fault_uses_the_expected_rule():
    readings, truth = simulator.generate(START, 1440, seed=42)
    res = evaluate(truth, detect(_series(readings), TYPES))
    by = {r["scenario"]: r for r in res["scenarios"]}
    assert {"threshold", "rapid_change", "door_open"} <= set(by["door_open"]["rules"])
    assert "drift" in by["slow_drift"]["rules"]
    assert "linked_failure" in by["power_cut"]["rules"]
    assert "rapid_change" in by["pressure_loss"]["rules"]
    assert "silence" in by["sensor_dropout"]["rules"]


def test_drift_warns_well_before_the_limit():
    readings, truth = simulator.generate(START, 1440, seed=42)
    res = evaluate(truth, detect(_series(readings), TYPES))
    drift = next(r for r in res["scenarios"] if r["scenario"] == "slow_drift")
    assert drift["lead_min"] is not None and drift["lead_min"] >= 120  # at least 2 hours of warning


def test_trailing_silence_is_detected():
    readings, _ = simulator.generate(START, 300, scenarios=[], seed=1)
    cut = [r for r in readings if not (r["asset_id"] == "FZ-01" and r["ts"] > "2026-12-10T03:00:00Z")]
    alerts = detect(_series(cut), TYPES)
    assert any(a["rule"] == "silence" and a["asset_id"] == "FZ-01" and a["end_ts"] is None for a in alerts)


def test_api_detect_alerts_and_idempotent(client):
    readings, truth = simulator.generate(START, 1440, seed=42)

    def post(path, payload):
        r = client.post(path, json=payload)
        return r.status_code, r.json()

    simulator.run(post, readings)
    first = client.post("/api/v1/sensor/detect/run").json()
    assert first["new"] == first["alerts_found"] > 0 and first["updated"] == 0
    second = client.post("/api/v1/sensor/detect/run").json()
    assert second["new"] == 0 and second["updated"] == first["alerts_found"]
    alerts = client.get("/api/v1/sensor/alerts", params={"limit": 1000}).json()
    assert len(alerts) == first["alerts_found"] and alerts[0]["status"] == "open" and alerts[0]["evidence"]
    res = evaluate(truth, alerts)
    assert res["caught"] == 5 and res["false_alarms"] == [], report(res)
    assert client.get("/api/v1/sensor/alerts", params={"rule": "drift"}).json()[0]["asset_id"] == "FZ-01"
    assert "rules" in client.get("/api/v1/sensor/rules").json()
