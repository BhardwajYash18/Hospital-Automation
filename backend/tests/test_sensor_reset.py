"""Tests for POST /api/v1/sensor/demo/reset.

Uses a temporary sensor DB and a monkeypatched audit function, so neither the real
sensor.db nor hospiq.db / Supabase is touched.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import database  # noqa: E402
from routers import sensor  # noqa: E402

BASE = "/api/v1/sensor"


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("SENSOR_DB_PATH", str(tmp_path / "sensor_reset_test.db"))
    monkeypatch.delenv("SENSOR_API_KEY", raising=False)
    calls: list[dict] = []
    monkeypatch.setattr(database, "record_audit_entry", lambda **kw: calls.append(kw))
    app = FastAPI()
    app.include_router(sensor.router)
    c = TestClient(app)
    c.audit_calls = calls
    return c


def _seed(c: TestClient) -> None:
    r = c.post(f"{BASE}/assets", json={
        "asset_id": "VF-01", "asset_type": "vaccine_fridge", "name": "Vaccine fridge", "location": "Ward 3"})
    assert r.status_code == 201
    r = c.post(f"{BASE}/readings", json={"readings": [
        {"asset_id": "VF-01", "metric": "temperature_c", "value": 5.0, "ts": "2026-12-12T06:00:00Z"},
        {"asset_id": "VF-01", "metric": "temperature_c", "value": 5.1, "ts": "2026-12-12T06:01:00Z"},
    ]})
    assert r.status_code == 201


def _health(c: TestClient) -> dict:
    return c.get(f"{BASE}/health").json()


def test_requires_confirm(client):
    _seed(client)
    r = client.post(f"{BASE}/demo/reset", json={"confirm": False, "staff_name": "A. Sharma"})
    assert r.status_code == 400
    assert r.json()["detail"]["error"]["code"] == "CONFIRMATION_REQUIRED"
    assert _health(client)["readings"] == 2
    assert client.audit_calls == []


def test_clears_readings_keeps_assets_and_audits(client):
    _seed(client)
    r = client.post(f"{BASE}/demo/reset", json={"confirm": True, "staff_name": "A. Sharma", "reseed": False})
    assert r.status_code == 200
    body = r.json()
    assert body["readings_deleted"] == 2
    assert body["assets_kept"] == 1
    h = _health(client)
    assert h["readings"] == 0 and h["assets"] == 1
    assert len(client.audit_calls) == 1
    call = client.audit_calls[0]
    assert call["action"] == "SENSOR_DEMO_RESET"
    assert call["target_id"] == "SENSOR-DEMO"
    assert call["staff_name"] == "A. Sharma"


def test_blank_staff_name_rejected(client):
    _seed(client)
    r = client.post(f"{BASE}/demo/reset", json={"confirm": True, "staff_name": "   "})
    assert r.status_code == 400
    assert r.json()["detail"]["error"]["code"] == "STAFF_NAME_REQUIRED"
    assert _health(client)["readings"] == 2
    assert client.audit_calls == []


def test_audit_failure_rolls_back(client, monkeypatch):
    _seed(client)

    def boom(**kw):
        raise RuntimeError("audit down")

    monkeypatch.setattr(database, "record_audit_entry", boom)
    r = client.post(f"{BASE}/demo/reset", json={"confirm": True, "staff_name": "A. Sharma"})
    assert r.status_code == 500
    assert r.json()["detail"]["error"]["code"] == "AUDIT_LOG_FAILED"
    assert _health(client)["readings"] == 2


def test_default_reset_reloads_data_without_alerts(client):
    r = client.post(f"{BASE}/demo/reset", json={"confirm": True, "staff_name": "A. Sharma"})
    assert r.status_code == 200
    body = r.json()
    assert body["readings_inserted"] > 0
    assert _health(client)["readings"] == body["readings_inserted"]
    assert client.get(f"{BASE}/alerts").json() == []  # alerts appear only after Run detection


def test_run_detection_after_reset_creates_alerts(client):
    client.post(f"{BASE}/demo/reset", json={"confirm": True, "staff_name": "A. Sharma"})
    r = client.post(f"{BASE}/detect/run")
    assert r.status_code == 200
    assert r.json()["alerts_found"] > 0
    assert len(client.get(f"{BASE}/alerts").json()) > 0
