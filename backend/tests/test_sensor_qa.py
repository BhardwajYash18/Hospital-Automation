import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from adapters import simulator
from config import settings
from sensor_schemas import SensorQueryPlan
from services.gemini_service import GeminiServiceError
from tests.test_sensor_api import R, client, db_path  # noqa: F401

START = datetime(2026, 12, 10, tzinfo=timezone.utc)


def _seed_sim_day(client):
    readings, _ = simulator.generate(START, 1440, seed=42)

    def post(path, payload):
        r = client.post(path, json=payload)
        return r.status_code, r.json()

    simulator.run(post, readings)
    client.post(f"{R}/detect/run")


def test_qa_offline_alerts_and_excursions(client, monkeypatch):
    monkeypatch.setattr(settings, "gemini_api_key", "")
    _seed_sim_day(client)

    r_alerts = client.post(f"{R}/ask", json={"question": "Show open alerts in the last 24 hours"})
    assert r_alerts.status_code == 200
    d1 = r_alerts.json()
    assert d1["source_mode"] == "offline_fallback"
    assert d1["plan"]["tool"] == "get_alerts"
    assert d1["plan"]["status"] == "open"
    assert d1["row_count"] >= 5
    assert d1["evidence_ref"] == "sensor_db:get_alerts:window=24h"

    r_exc = client.post(
        f"{R}/ask",
        json={"question": "Any temperature excursions for the vaccine fridge in the last 24h?"},
    )
    assert r_exc.status_code == 200
    d2 = r_exc.json()
    assert d2["source_mode"] == "offline_fallback"
    assert d2["plan"]["tool"] == "get_excursions"
    assert d2["plan"]["asset_type"] == "vaccine_fridge"
    assert d2["plan"]["metric"] == "temperature_c"
    assert d2["row_count"] > 0
    assert all(row["asset_id"] == "VF-01" for row in d2["evidence"])


def test_qa_offline_status_summary_and_digest(client, monkeypatch):
    monkeypatch.setattr(settings, "gemini_api_key", "")
    _seed_sim_day(client)

    r_stat = client.post(f"{R}/ask", json={"question": "What is the current status of FZ-01?"})
    assert r_stat.status_code == 200
    ds = r_stat.json()
    assert ds["plan"]["tool"] == "get_asset_status"
    assert ds["plan"]["asset_id"] == "FZ-01"
    assert ds["row_count"] == 1 and "temperature_c" in ds["evidence"][0]["latest"]

    r_avg = client.post(
        f"{R}/ask",
        json={"question": "Show temperature reading min max average for cleanroom", "window_hours": 12},
    )
    assert r_avg.status_code == 200
    da = r_avg.json()
    assert da["plan"]["tool"] == "get_readings_summary"
    assert da["plan"]["window_hours"] == 12
    assert da["plan"]["asset_type"] == "cleanroom"
    assert da["evidence"][0]["asset_id"] == "CR-01"

    r_dig = client.post(f"{R}/ask", json={"question": "Give me the daily summary report"})
    assert r_dig.status_code == 200
    assert r_dig.json()["plan"]["tool"] == "daily_digest"
    assert r_dig.json()["row_count"] == 4


def test_qa_gemini_plan_and_error_fallback(client, monkeypatch):
    from services import sensor_qa

    _seed_sim_day(client)
    monkeypatch.setattr(settings, "gemini_api_key", "dummy-key")
    monkeypatch.setattr(
        sensor_qa,
        "run_structured_inference",
        lambda **kw: SensorQueryPlan(tool="get_alerts", asset_id="CR-01", window_hours=24),
    )

    r_gem = client.post(f"{R}/ask", json={"question": "Anything wrong in cleanroom?"})
    assert r_gem.status_code == 200
    dg = r_gem.json()
    assert dg["source_mode"] == "gemini"
    assert dg["plan"]["asset_id"] == "CR-01"
    assert dg["row_count"] >= 1
    assert all(row["asset_id"] == "CR-01" for row in dg["evidence"])

    def fail_gemini(**kw):
        raise GeminiServiceError(503, "GEMINI_UNAVAILABLE", "network down")

    monkeypatch.setattr(sensor_qa, "run_structured_inference", fail_gemini)
    r_fb = client.post(f"{R}/ask", json={"question": "Show open alerts for FZ-01"})
    assert r_fb.status_code == 200
    assert r_fb.json()["source_mode"] == "offline_fallback"
    assert r_fb.json()["plan"]["asset_id"] == "FZ-01"


def test_qa_validation_and_digest_endpoint(client, monkeypatch):
    monkeypatch.setattr(settings, "gemini_api_key", "")
    assert client.post(f"{R}/ask", json={"question": "   "}).status_code == 422

    empty_dig = client.get(f"{R}/digest").json()
    assert empty_dig["assets_monitored"] == 0 and empty_dig["alerts_total"] == 0
    assert empty_dig["source_mode"] == "offline_fallback"

    _seed_sim_day(client)
    alerts = client.get(f"{R}/alerts").json()
    client.patch(
        f"{R}/alerts/{alerts[0]['id']}/verify",
        json={"action": "approve", "staff_name": "Dr. Rao"},
    )

    dig = client.get(f"{R}/digest", params={"hours": 24}).json()
    assert dig["assets_monitored"] == 4
    assert dig["readings_count"] > 0
    assert dig["alerts_total"] == len(alerts)
    assert dig["alerts_approved"] == 1
    assert dig["alerts_open"] == len(alerts) - 1
    assert sum(dig["by_triage_level"].values()) == len(alerts)
    assert len(dig["asset_summaries"]) == 4
    assert len(dig["top_alerts"]) > 0
    assert dig["evidence_ref"] == "sensor_db:daily_digest:window=24h"
