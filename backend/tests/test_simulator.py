import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from adapters import simulator
from tests.test_sensor_api import client, db_path  # noqa: F401  (fixtures)

START = datetime(2026, 12, 10, 0, 0, tzinfo=timezone.utc)


def _vals(readings, asset, metric, start_min=None, end_min=None):
    out = []
    for r in readings:
        if r["asset_id"] == asset and r["metric"] == metric:
            m = (datetime.fromisoformat(r["ts"].replace("Z", "+00:00")) - START).total_seconds() / 60
            if start_min is None or start_min <= m <= end_min:
                out.append(r["value"])
    return out


def test_deterministic():
    a, _ = simulator.generate(START, 300, seed=7)
    b, _ = simulator.generate(START, 300, seed=7)
    assert a == b


def test_normal_run_stays_in_range():
    readings, truth = simulator.generate(START, 600, scenarios=[], seed=1)
    assert truth == []
    t = _vals(readings, "VF-01", "temperature_c")
    assert 2.0 < min(t) and max(t) < 8.0  # vaccine fridge range


def test_faults_are_visible_and_labelled():
    readings, truth = simulator.generate(START, 600, seed=1)
    by = {t["scenario"]: t for t in truth}
    assert set(by) == set(simulator.ALL_SCENARIOS)
    d = by["door_open"]
    assert max(_vals(readings, "VF-01", "temperature_c", d["start_min"], d["end_min"])) > 8.0
    s = by["slow_drift"]
    end = _vals(readings, "FZ-01", "temperature_c", s["end_min"] - 5, s["end_min"])
    assert sum(end) / len(end) > -17.0  # drifted ~5 degrees from -20
    p = by["power_cut"]
    assert max(_vals(readings, "AHU-OT1", "power_kw", p["start_min"] + 1, p["end_min"] - 1)) == 0.0
    x = by["pressure_loss"]
    assert min(_vals(readings, "CR-01", "pressure_pa", x["start_min"], x["end_min"])) < 6.0
    o = by["sensor_dropout"]
    assert _vals(readings, "VF-01", "temperature_c", o["start_min"] + 1, o["end_min"] - 1) == []


def test_end_to_end_and_rerun_is_idempotent(client):
    readings, _ = simulator.generate(START, 120, seed=3)

    def post(path, payload):
        r = client.post(path, json=payload)
        return r.status_code, r.json()

    first = simulator.run(post, readings, batch_size=200)
    assert first["inserted"] == len(readings) and first["duplicates"] == 0
    again = simulator.run(post, readings, batch_size=200)
    assert again["inserted"] == 0 and again["duplicates"] == len(readings)
