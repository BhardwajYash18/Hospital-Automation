"""Run from /backend:  python -m pytest tests -q"""

import sqlite3
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient


@pytest.fixture()
def db_path(tmp_path, monkeypatch):
    p = tmp_path / "sensor_test.db"
    monkeypatch.setenv("SENSOR_DB_PATH", str(p))
    monkeypatch.delenv("SENSOR_API_KEY", raising=False)
    return p


@pytest.fixture()
def client(db_path, monkeypatch):
    import database
    from routers import sensor

    calls = []

    def fake_record(**kwargs):
        calls.append(kwargs)

    monkeypatch.setattr(database, "record_audit_entry", fake_record)

    app = FastAPI()

    @app.exception_handler(HTTPException)
    async def h(_, exc):  # mirrors main.py
        if isinstance(exc.detail, dict) and "error" in exc.detail:
            return JSONResponse(status_code=exc.status_code, content=exc.detail)
        return JSONResponse(status_code=exc.status_code, content={"error": {"code": "HTTP_ERROR", "message": str(exc.detail), "details": {}}})

    app.include_router(sensor.router)
    tc = TestClient(app)
    tc.audit_calls = calls
    return tc


FRIDGE = {"asset_id": "VF-01", "asset_type": "vaccine_fridge", "name": "Ward 3 vaccine fridge", "location": "Ward 3"}
R = "/api/v1/sensor"


def test_register_and_list(client):
    assert client.post(f"{R}/assets", json=FRIDGE).status_code == 201
    assert client.get(f"{R}/assets").json()[0]["asset_id"] == "VF-01"


def test_duplicate_asset_409(client):
    client.post(f"{R}/assets", json=FRIDGE)
    r = client.post(f"{R}/assets", json=FRIDGE)
    assert r.status_code == 409 and r.json()["error"]["code"] == "ASSET_EXISTS"


def test_unknown_asset_rejects_whole_batch(client):
    client.post(f"{R}/assets", json=FRIDGE)
    body = {"readings": [
        {"asset_id": "VF-01", "metric": "temperature_c", "value": 4.2},
        {"asset_id": "NOPE", "metric": "temperature_c", "value": 5.0},
    ]}
    r = client.post(f"{R}/readings", json=body)
    assert r.status_code == 404 and r.json()["error"]["details"]["asset_ids"] == ["NOPE"]
    assert client.get(f"{R}/health").json()["readings"] == 0


def test_ingest_query_unit_device_quality(client):
    client.post(f"{R}/assets", json=FRIDGE)
    body = {"readings": [
        {"asset_id": "VF-01", "metric": "temperature_c", "value": 4.1, "ts": "2026-12-11T08:00:00Z", "device_id": "LOG-7"},
        {"asset_id": "VF-01", "metric": "temperature_c", "value": 9.3, "ts": "2026-12-11T08:01:00Z", "quality": "suspect"},
        {"asset_id": "VF-01", "metric": "humidity_pct", "value": 40, "ts": "2026-12-11T08:01:00Z"},
    ]}
    assert client.post(f"{R}/readings", json=body).json() == {"inserted": 3, "duplicates": 0}
    r = client.get(f"{R}/assets/VF-01/readings", params={"metric": "temperature_c"}).json()
    assert r["count"] == 2 and r["readings"][0]["value"] == 9.3  # newest first
    assert r["readings"][0]["quality"] == "suspect" and r["readings"][0]["device_id"] is None
    assert r["readings"][1]["device_id"] == "LOG-7" and r["readings"][1]["unit"] == "\u00b0C"
    assert client.get(f"{R}/assets/VF-01/readings", params={"since": "2026-12-11T08:01:00Z"}).json()["count"] == 2


def test_duplicates_are_skipped(client):
    client.post(f"{R}/assets", json=FRIDGE)
    one = {"asset_id": "VF-01", "metric": "temperature_c", "value": 4.1, "ts": "2026-12-11T08:00:00Z", "device_id": "LOG-7"}
    assert client.post(f"{R}/readings", json={"readings": [one]}).json() == {"inserted": 1, "duplicates": 0}
    assert client.post(f"{R}/readings", json={"readings": [one, one]}).json() == {"inserted": 0, "duplicates": 2}
    # same time from a different device is NOT a duplicate
    other = {**one, "device_id": "LOG-8"}
    assert client.post(f"{R}/readings", json={"readings": [other]}).json()["inserted"] == 1


def test_metric_registry(client):
    client.post(f"{R}/assets", json=FRIDGE)
    new = {"asset_id": "VF-01", "metric": "vibration_mm_s", "value": 1.2}
    r = client.post(f"{R}/readings", json={"readings": [new]})
    assert r.status_code == 422 and r.json()["error"]["code"] == "UNKNOWN_METRIC"
    assert client.post(f"{R}/metrics", json={"name": "vibration_mm_s", "unit": "mm/s"}).status_code == 201
    assert client.post(f"{R}/metrics", json={"name": "vibration_mm_s", "unit": "mm/s"}).status_code == 409
    assert client.post(f"{R}/readings", json={"readings": [new]}).status_code == 201
    assert any(m["name"] == "vibration_mm_s" for m in client.get(f"{R}/metrics").json())


def test_api_key(client, monkeypatch):
    monkeypatch.setenv("SENSOR_API_KEY", "secret123")
    assert client.get(f"{R}/health").json()["auth"] == "enabled"
    assert client.post(f"{R}/assets", json=FRIDGE).status_code == 401
    assert client.post(f"{R}/assets", json=FRIDGE, headers={"X-API-Key": "wrong"}).status_code == 401
    assert client.post(f"{R}/assets", json=FRIDGE, headers={"X-API-Key": "secret123"}).status_code == 201
    assert client.get(f"{R}/assets").status_code == 200  # reads stay open


def test_validation_and_missing_asset(client):
    assert client.post(f"{R}/readings", json={"readings": []}).status_code == 422
    bad = {"readings": [{"asset_id": "VF-01", "metric": "temperature_c", "value": 1, "quality": "great"}]}
    assert client.post(f"{R}/readings", json=bad).status_code == 422
    assert client.get(f"{R}/assets/GHOST/readings").status_code == 404


def test_day1_database_is_upgraded(db_path):
    con = sqlite3.connect(db_path)
    con.executescript("""
        CREATE TABLE sensor_assets (asset_id TEXT PRIMARY KEY, asset_type TEXT NOT NULL, name TEXT NOT NULL,
            location TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
        CREATE TABLE sensor_readings (id INTEGER PRIMARY KEY AUTOINCREMENT, asset_id TEXT NOT NULL,
            metric TEXT NOT NULL, value REAL NOT NULL, ts TEXT NOT NULL, source_mode TEXT NOT NULL DEFAULT 'simulated');
        INSERT INTO sensor_assets VALUES ('VF-01','vaccine_fridge','old','', '2026-12-11T00:00:00+00:00');
        INSERT INTO sensor_readings (asset_id, metric, value, ts) VALUES ('VF-01','temperature_c',4.4,'2026-12-11T00:00:00+00:00');
    """)
    con.commit(); con.close()
    from routers import sensor
    app = FastAPI(); app.include_router(sensor.router)
    r = TestClient(app).get(f"{R}/assets/VF-01/readings").json()
    assert r["count"] == 1 and r["readings"][0]["quality"] == "good"


def _seed_fridge_alerts(client):
    client.post(f"{R}/assets", json=FRIDGE)
    batch = {"readings": [
        {"asset_id": "VF-01", "metric": "temperature_c", "value": 4.0, "ts": "2026-12-11T08:00:00Z"},
        {"asset_id": "VF-01", "metric": "temperature_c", "value": 4.0, "ts": "2026-12-11T08:05:00Z"},
        {"asset_id": "VF-01", "metric": "temperature_c", "value": 9.2, "ts": "2026-12-11T08:06:00Z"},
        {"asset_id": "VF-01", "metric": "temperature_c", "value": 9.5, "ts": "2026-12-11T08:07:00Z"},
    ]}
    assert client.post(f"{R}/readings", json=batch).status_code == 201
    assert client.post(f"{R}/detect/run").json()["new"] == 2
    return {a["rule"]: a for a in client.get(f"{R}/alerts").json()}


def test_verify_alert_approve_dismiss_and_triage_level(client):
    by_rule = _seed_fridge_alerts(client)
    crit = by_rule["threshold"]
    warn = by_rule["rapid_change"]
    assert crit["triage_level"] == "RED" and warn["triage_level"] == "YELLOW"
    assert crit["verified_by"] is None

    r1 = client.patch(
        f"{R}/alerts/{crit['id']}/verify",
        json={"action": "approve", "staff_name": "  Dr. Rao  ", "notes": "  Checked seal  "},
    )
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["status"] == "approved" and d1["verified_by"] == "Dr. Rao"
    assert d1["notes"] == "Checked seal" and d1["verified_at"] and d1["triage_level"] == "RED"

    r2 = client.patch(
        f"{R}/alerts/{warn['id']}/verify",
        json={"action": "dismiss", "staff_name": "Nurse Kim"},
    )
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["status"] == "dismissed" and d2["verified_by"] == "Nurse Kim" and d2["notes"] is None

    assert len(client.audit_calls) == 2
    assert client.audit_calls[0]["action"] == "SENSOR_ALERT_APPROVED"
    assert client.audit_calls[0]["target_id"] == f"SENSOR-ALERT-{crit['id']}"
    assert client.audit_calls[0]["staff_name"] == "Dr. Rao"
    assert client.audit_calls[1]["action"] == "SENSOR_ALERT_DISMISSED"
    assert client.audit_calls[1]["target_id"] == f"SENSOR-ALERT-{warn['id']}"
    assert client.audit_calls[1]["staff_name"] == "Nurse Kim"


def test_verify_alert_errors_validation_and_auth(client, monkeypatch):
    by_rule = _seed_fridge_alerts(client)
    aid = by_rule["threshold"]["id"]

    r404 = client.patch(f"{R}/alerts/9999/verify", json={"action": "approve", "staff_name": "Dr. A"})
    assert r404.status_code == 404 and r404.json()["error"]["code"] == "ALERT_NOT_FOUND"

    assert client.patch(f"{R}/alerts/{aid}/verify", json={"action": "approve", "staff_name": "   "}).status_code == 422
    assert client.patch(f"{R}/alerts/{aid}/verify", json={"action": "ignore", "staff_name": "Dr. A"}).status_code == 422

    assert client.patch(f"{R}/alerts/{aid}/verify", json={"action": "approve", "staff_name": "Dr. A"}).status_code == 200
    r409 = client.patch(f"{R}/alerts/{aid}/verify", json={"action": "dismiss", "staff_name": "Dr. B"})
    assert r409.status_code == 409 and r409.json()["error"]["code"] == "INVALID_STATE_TRANSITION"
    assert len(client.audit_calls) == 1

    warn_id = by_rule["rapid_change"]["id"]
    monkeypatch.setenv("SENSOR_API_KEY", "secret123")
    assert client.patch(f"{R}/alerts/{warn_id}/verify", json={"action": "dismiss", "staff_name": "Dr. B"}).status_code == 401
    r_ok = client.patch(
        f"{R}/alerts/{warn_id}/verify",
        json={"action": "dismiss", "staff_name": "Dr. B"},
        headers={"X-API-Key": "secret123"},
    )
    assert r_ok.status_code == 200


def test_verify_alert_audit_failure_rolls_back(client, monkeypatch):
    import database

    aid = _seed_fridge_alerts(client)["threshold"]["id"]

    def fail_audit(**kwargs):
        raise RuntimeError("audit storage unavailable")

    monkeypatch.setattr(database, "record_audit_entry", fail_audit)
    r = client.patch(
        f"{R}/alerts/{aid}/verify",
        json={"action": "approve", "staff_name": "Dr. Rao", "notes": "test"},
    )
    assert r.status_code == 500 and r.json()["error"]["code"] == "AUDIT_LOG_FAILED"

    alerts = {a["id"]: a for a in client.get(f"{R}/alerts").json()}
    assert alerts[aid]["status"] == "open"
    assert alerts[aid]["verified_by"] is None
    assert alerts[aid]["verified_at"] is None
    assert alerts[aid]["notes"] is None


def test_verify_alert_race_safety(client):
    aid = _seed_fridge_alerts(client)["threshold"]["id"]

    def send(staff):
        return client.patch(
            f"{R}/alerts/{aid}/verify",
            json={"action": "approve", "staff_name": staff},
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        codes = sorted(pool.map(send, ["Dr. One", "Dr. Two"]))
    assert codes == [200, 409]
    assert len(client.audit_calls) == 1


def test_v3_alerts_table_is_upgraded(db_path, monkeypatch):
    import database

    calls = []
    monkeypatch.setattr(database, "record_audit_entry", lambda **kw: calls.append(kw))

    con = sqlite3.connect(db_path)
    con.executescript("""
        CREATE TABLE sensor_assets (asset_id TEXT PRIMARY KEY, asset_type TEXT NOT NULL, name TEXT NOT NULL,
            location TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
        CREATE TABLE sensor_readings (id INTEGER PRIMARY KEY AUTOINCREMENT, asset_id TEXT NOT NULL,
            metric TEXT NOT NULL, value REAL NOT NULL, ts TEXT NOT NULL,
            unit TEXT, device_id TEXT NOT NULL DEFAULT '', quality TEXT NOT NULL DEFAULT 'good',
            source_mode TEXT NOT NULL DEFAULT 'simulated');
        CREATE TABLE sensor_alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, asset_id TEXT NOT NULL,
            metric TEXT NOT NULL, rule TEXT NOT NULL, severity TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'open', start_ts TEXT NOT NULL, end_ts TEXT,
            detected_ts TEXT NOT NULL, peak_value REAL, message TEXT NOT NULL,
            evidence TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL,
            UNIQUE(asset_id, metric, rule, start_ts));
        INSERT INTO sensor_alerts (asset_id, metric, rule, severity, status, start_ts, end_ts,
            detected_ts, peak_value, message, evidence, created_at)
            VALUES ('VF-01', 'temperature_c', 'threshold', 'CRITICAL', 'open',
            '2026-12-11T08:01:00+00:00', '2026-12-11T08:02:00+00:00',
            '2026-12-11T08:02:00+00:00', 9.5, 'temp high', '[]', '2026-12-11T08:02:00+00:00');
    """)
    con.commit()
    con.close()

    from routers import sensor
    app = FastAPI()
    app.include_router(sensor.router)
    tc = TestClient(app)

    alerts = tc.get(f"{R}/alerts").json()
    assert len(alerts) == 1 and alerts[0]["triage_level"] == "RED" and alerts[0]["verified_by"] is None
    res = tc.patch(f"{R}/alerts/1/verify", json={"action": "approve", "staff_name": "Dr. Up"}).json()
    assert res["status"] == "approved" and res["verified_by"] == "Dr. Up" and len(calls) == 1


def test_detect_rerun_keeps_verified_alerts(client):
    by_rule = _seed_fridge_alerts(client)
    crit = by_rule["threshold"]
    warn = by_rule["rapid_change"]

    r_app = client.patch(
        f"{R}/alerts/{crit['id']}/verify",
        json={"action": "approve", "staff_name": "Dr. Rao", "notes": "Verified"},
    ).json()
    client.patch(f"{R}/alerts/{warn['id']}/verify", json={"action": "dismiss", "staff_name": "Dr. Rao"})

    rerun = client.post(f"{R}/detect/run").json()
    assert rerun["new"] == 0 and rerun["updated"] == 2

    alerts = client.get(f"{R}/alerts").json()
    assert len(alerts) == 2
    assert client.get(f"{R}/alerts", params={"status": "open"}).json() == []
    by_id = {a["id"]: a for a in alerts}
    assert by_id[crit["id"]]["status"] == "approved"
    assert by_id[crit["id"]]["verified_by"] == "Dr. Rao"
    assert by_id[crit["id"]]["verified_at"] == r_app["verified_at"]
    assert by_id[crit["id"]]["notes"] == "Verified"
    assert by_id[warn["id"]]["status"] == "dismissed"


def test_assets_status_endpoint(client):
    assert client.get(f"{R}/assets/status").json() == []

    client.post(f"{R}/assets", json=FRIDGE)
    client.post(f"{R}/assets", json={"asset_id": "FZ-01", "asset_type": "freezer", "name": "Freezer 1", "location": "Lab"})

    initial = {a["asset_id"]: a for a in client.get(f"{R}/assets/status").json()}
    assert initial["VF-01"]["status"] == "NO_DATA" and initial["VF-01"]["latest_reading"] is None
    assert initial["FZ-01"]["status"] == "NO_DATA" and initial["FZ-01"]["open_alerts"] == 0

    _seed_fridge_alerts(client)
    client.post(f"{R}/readings", json={"readings": [
        {"asset_id": "FZ-01", "metric": "temperature_c", "value": -20.5, "ts": "2026-12-11T08:07:00Z"},
    ]})

    active = {a["asset_id"]: a for a in client.get(f"{R}/assets/status").json()}
    assert active["VF-01"]["status"] == "CRITICAL" and active["VF-01"]["open_alerts"] == 2
    assert active["VF-01"]["latest_reading"]["value"] == 9.5
    assert active["FZ-01"]["status"] == "OK" and active["FZ-01"]["open_alerts"] == 0
    assert active["FZ-01"]["latest_reading"]["value"] == -20.5

    for alert in client.get(f"{R}/alerts", params={"asset_id": "VF-01", "status": "open"}).json():
        client.patch(f"{R}/alerts/{alert['id']}/verify", json={"action": "approve", "staff_name": "Dr. Rao"})

    cleared = {a["asset_id"]: a for a in client.get(f"{R}/assets/status").json()}
    assert cleared["VF-01"]["status"] == "OK" and cleared["VF-01"]["open_alerts"] == 0
