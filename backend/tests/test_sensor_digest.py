import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from adapters import simulator
from tests.test_sensor_api import R, client, db_path  # noqa: F401

START = datetime(2026, 12, 10, tzinfo=timezone.utc)


def test_digest_empty_db_and_empty_day(client):
    empty = client.get(f"{R}/digest")
    assert empty.status_code == 200
    d0 = empty.json()
    assert d0["totals"]["readings_received"] == 0
    assert d0["totals"]["alerts_raised"] == 0
    assert d0["totals"]["by_severity"] == {"CRITICAL": 0, "WARNING": 0, "INFO": 0}
    assert d0["decisions"] == {"approved": 0, "dismissed": 0, "items": []}
    assert d0["still_open"] == []
    assert d0["per_asset"] == []
    assert d0["headline"]

    client.post(f"{R}/assets", json={"asset_id": "VF-01", "asset_type": "vaccine_fridge", "name": "Fridge 1", "location": "W1"})
    client.post(f"{R}/readings", json={"readings": [
        {"asset_id": "VF-01", "metric": "temperature_c", "value": 4.2, "ts": "2026-12-10T10:00:00Z"},
    ]})
    other_day = client.get(f"{R}/digest", params={"date": "2026-01-01"})
    assert other_day.status_code == 200
    d1 = other_day.json()
    assert d1["period"]["start"] == "2026-01-01T00:00:00+00:00"
    assert d1["period"]["end"] == "2026-01-02T00:00:00+00:00"
    assert d1["totals"]["readings_received"] == 0
    assert d1["per_asset"][0]["status"] == "NO_DATA"
    assert d1["per_asset"][0]["last_reading_time"] is None


def test_digest_bad_date_returns_team_400_envelope(client):
    for bad in ("not-a-date", "2026-13-01", "2026/12/10", "2026-02-30"):
        r = client.get(f"{R}/digest", params={"date": bad})
        assert r.status_code == 400
        err = r.json()["error"]
        assert err["code"] == "INVALID_DATE"
        assert "message" in err and err["details"]["date"] == bad


def test_digest_known_data_decisions_still_open_gaps_and_readonly(client):
    # Register 3 assets: VF-01 (out-of-range + gap + old & new open alerts), FZ-01 (OK), CR-01 (NO_DATA)
    client.post(f"{R}/assets", json={"asset_id": "VF-01", "asset_type": "vaccine_fridge", "name": "Fridge 1", "location": "W1"})
    client.post(f"{R}/assets", json={"asset_id": "FZ-01", "asset_type": "freezer", "name": "Freezer 1", "location": "Lab"})
    client.post(f"{R}/assets", json={"asset_id": "CR-01", "asset_type": "cleanroom", "name": "Cleanroom", "location": "OR"})

    readings = [
        # FZ-01 normal readings
        {"asset_id": "FZ-01", "metric": "temperature_c", "value": -20.0, "ts": "2026-12-10T10:00:00Z"},
        {"asset_id": "FZ-01", "metric": "temperature_c", "value": -20.1, "ts": "2026-12-10T10:01:00Z"},
        # VF-01 early threshold + rapid_change around 10:05-10:08 (older than 1h at day end)
        {"asset_id": "VF-01", "metric": "temperature_c", "value": 4.0, "ts": "2026-12-10T10:00:00Z"},
        {"asset_id": "VF-01", "metric": "temperature_c", "value": 4.0, "ts": "2026-12-10T10:01:00Z"},
        {"asset_id": "VF-01", "metric": "temperature_c", "value": 4.0, "ts": "2026-12-10T10:02:00Z"},
        {"asset_id": "VF-01", "metric": "temperature_c", "value": 4.0, "ts": "2026-12-10T10:05:00Z"},
        {"asset_id": "VF-01", "metric": "temperature_c", "value": 9.5, "ts": "2026-12-10T10:06:00Z"},
        {"asset_id": "VF-01", "metric": "temperature_c", "value": 9.8, "ts": "2026-12-10T10:07:00Z"},
        {"asset_id": "VF-01", "metric": "temperature_c", "value": 4.5, "ts": "2026-12-10T10:08:00Z"},
        # 40-min silence gap from 10:08 to 10:48, then late door_open at 23:25-23:32 (< 1h before 24:00)
        {"asset_id": "VF-01", "metric": "temperature_c", "value": 4.5, "ts": "2026-12-10T10:48:00Z"},
        {"asset_id": "VF-01", "metric": "door_open", "value": 1.0, "ts": "2026-12-10T23:25:00Z"},
        {"asset_id": "VF-01", "metric": "door_open", "value": 1.0, "ts": "2026-12-10T23:32:00Z"},
    ]
    assert client.post(f"{R}/readings", json={"readings": readings}).status_code == 201
    det = client.post(f"{R}/detect/run").json()
    assert det["alerts_found"] == 5  # threshold, rapid_change, door_open, + 2 silence alerts

    # Approve rapid_change, dismiss earliest silence; leave threshold, trailing silence (>1h), and door_open (<1h) open
    all_alerts = client.get(f"{R}/alerts").json()
    rapid = next(a for a in all_alerts if a["rule"] == "rapid_change")
    first_silence = min((a for a in all_alerts if a["rule"] == "silence"), key=lambda a: a["start_ts"])
    import sensor_store
    r_app = sensor_store.verify_alert(
        rapid["id"], "approved", "Dr. Rao", "Checked", verified_at="2026-12-10T12:00:00+00:00"
    )
    r_dis = sensor_store.verify_alert(
        first_silence["id"], "dismissed", "Nurse Kim", None, verified_at="2026-12-10T13:00:00+00:00"
    )
    assert r_app[0] == "ok" and r_dis[0] == "ok"

    before_counts = client.get(f"{R}/health").json()["readings"]
    before_alerts = len(client.get(f"{R}/alerts").json())

    res = client.get(f"{R}/digest", params={"date": "2026-12-10"})
    assert res.status_code == 200
    d = res.json()

    assert d["period"] == {"start": "2026-12-10T00:00:00+00:00", "end": "2026-12-11T00:00:00+00:00"}
    assert d["totals"]["readings_received"] == len(readings)
    assert d["totals"]["alerts_raised"] == 5
    assert d["totals"]["by_severity"] == {"CRITICAL": 1, "WARNING": 4, "INFO": 0}
    assert d["totals"]["by_check_type"]["threshold"] == 1
    assert d["totals"]["by_check_type"]["silence"] == 2
    assert d["totals"]["by_check_type"]["door_open"] == 1

    by_asset = {a["asset_id"]: a for a in d["per_asset"]}
    assert by_asset["VF-01"]["status"] == "CRITICAL"
    assert by_asset["VF-01"]["alert_count"] == 5
    assert by_asset["VF-01"]["minutes_out_of_range"] >= 8.0
    assert by_asset["FZ-01"]["status"] == "OK" and by_asset["FZ-01"]["minutes_out_of_range"] == 0.0
    assert by_asset["CR-01"]["status"] == "NO_DATA" and by_asset["CR-01"]["last_reading_time"] is None

    assert d["decisions"]["approved"] == 1 and d["decisions"]["dismissed"] == 1
    dec_staff = {x["action"]: x["staff_name"] for x in d["decisions"]["items"]}
    assert dec_staff == {"approved": "Dr. Rao", "dismissed": "Nurse Kim"}

    # still_open: open alerts >1h old (threshold, trailing silence) listed before door_open (<1h)
    assert len(d["still_open"]) == 3
    assert [x["older_than_1h"] for x in d["still_open"]] == [True, True, False]
    assert d["still_open"][-1]["rule"] == "door_open"

    # data_gaps includes VF-01 silence gap
    assert len(d["data_gaps"]["VF-01"]) >= 1
    assert d["data_gaps"]["VF-01"][0]["duration_minutes"] >= 40.0
    assert d["data_gaps"]["FZ-01"] == []

    assert "critical" in d["headline"].lower() and "VF-01" in d["headline"]

    # Read-only guarantee
    assert client.get(f"{R}/health").json()["readings"] == before_counts
    assert len(client.get(f"{R}/alerts").json()) == before_alerts


def test_digest_default_last_24h_on_simulator_and_qa_removed(client):
    assert client.post(f"{R}/ask", json={"question": "test"}).status_code == 404

    readings, _ = simulator.generate(START, 1440, seed=42)

    def post(path, payload):
        r = client.post(path, json=payload)
        return r.status_code, r.json()

    simulator.run(post, readings)
    client.post(f"{R}/detect/run")

    r = client.get(f"{R}/digest")
    assert r.status_code == 200
    d = r.json()
    assert d["totals"]["readings_received"] == len(readings)
    assert d["totals"]["alerts_raised"] > 0
    assert len(d["per_asset"]) == 4
    assert all(a["status"] in ("OK", "WARNING", "CRITICAL") for a in d["per_asset"])
