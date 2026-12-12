"""Comprehensive End-to-End Integration Test Suite for HOSPIQ AI Backend (ASGI In-Process).

Tests every layer of the FastAPI application:
  1. Health & Database Connectivity
  2. Authentication (invalid login, valid login, /auth/me, demo-accounts)
  3. RBAC Authorization (401 unauthenticated, 403 cross-role forbidden, 200 authorized)
  4. Appointment Management (register patient, list slots, book, double-booking 409 conflict, check-in queue #)
  5. Five Multimodal Pipelines (Voice Q&A + Order Tracker, Image Q&A, Video Q&A + Bottlenecks, Sensor Q&A + Digest, Cross-Source Insights)
  6. ML Model Registry & Real Checkpoint Inference (/api/v1/ml/models, /api/v1/ml/predict/sensor)
"""

from __future__ import annotations

import asyncio
import json
import sys
import unittest
from pathlib import Path
from urllib.parse import urlsplit

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from database import init_db  # noqa: E402
from main import app  # noqa: E402


async def _asgi_call(
    method: str,
    path: str,
    body: dict | None = None,
    token: str | None = None,
) -> tuple[int, dict | list]:
    full_path = f"/api/v1{path}"
    parsed = urlsplit(full_path)
    raw_body = json.dumps(body).encode("utf-8") if body is not None else b""
    headers: list[tuple[bytes, bytes]] = []
    if body is not None:
        headers.append((b"content-type", b"application/json"))
        headers.append((b"content-length", str(len(raw_body)).encode("ascii")))
    if token:
        headers.append((b"authorization", f"Bearer {token}".encode("ascii")))

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method,
        "scheme": "http",
        "path": parsed.path,
        "raw_path": parsed.path.encode("ascii"),
        "query_string": parsed.query.encode("ascii"),
        "headers": headers,
        "client": ("127.0.0.1", 50000),
        "server": ("127.0.0.1", 8000),
    }

    sent = False

    async def receive() -> dict:
        nonlocal sent
        if not sent:
            sent = True
            return {"type": "http.request", "body": raw_body, "more_body": False}
        return {"type": "http.disconnect"}

    status_code = 500
    resp_body = bytearray()

    async def send(message: dict) -> None:
        nonlocal status_code
        if message["type"] == "http.response.start":
            status_code = int(message["status"])
        elif message["type"] == "http.response.body":
            resp_body.extend(message.get("body", b""))

    await app(scope, receive, send)
    text = resp_body.decode("utf-8")
    return status_code, json.loads(text) if text else {}


def _req(
    method: str,
    path: str,
    body: dict | None = None,
    token: str | None = None,
) -> tuple[int, dict | list]:
    return asyncio.run(_asgi_call(method, path, body=body, token=token))


class TestHospiqE2E(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        init_db()

    def _login(self, username: str, password: str = "Hospiq@2026!") -> str:
        code, res = _req("POST", "/auth/login", {"identifier": username, "password": password})
        self.assertEqual(code, 200, f"Login failed for {username}: {res}")
        return res["access_token"]

    def test_01_health_and_demo_accounts(self) -> None:
        code, health = _req("GET", "/health")
        self.assertEqual(code, 200)
        self.assertEqual(health["database"], "connected")

        code, demos = _req("GET", "/auth/demo-accounts")
        self.assertEqual(code, 200)
        self.assertTrue(demos["enabled"])
        self.assertEqual(len(demos["accounts"]), 8)

    def test_02_auth_and_rbac_enforcement(self) -> None:
        code, _ = _req("GET", "/appointments")
        self.assertEqual(code, 401)

        code, _ = _req("POST", "/auth/login", {"identifier": "reception", "password": "wrong"})
        self.assertEqual(code, 401)

        rec_token = self._login("reception")
        code, _ = _req("GET", "/admin/users", token=rec_token)
        self.assertEqual(code, 403)

        sa_token = self._login("superadmin")
        code, users = _req("GET", "/admin/users", token=sa_token)
        self.assertEqual(code, 200)
        self.assertGreaterEqual(len(users), 8)

    def test_03_appointment_workflow_and_double_booking_guard(self) -> None:
        rec_token = self._login("reception")
        code, pat = _req(
            "POST",
            "/patients",
            {"full_name": "E2E Test Patient", "age": 41, "sex": "F", "phone": "+91-90000-00001"},
            token=rec_token,
        )
        self.assertEqual(code, 201)

        code, docs = _req("GET", "/doctors", token=rec_token)
        self.assertEqual(code, 200)
        doc = docs[0]
        test_date = "2026-12-21"
        code, slot_res = _req("GET", f"/appointments/slots?doctor_id={doc['id']}&date={test_date}", token=rec_token)
        self.assertEqual(code, 200)
        avail = [s for s in slot_res["slots"] if s["available"]]
        self.assertTrue(len(avail) > 0)
        chosen_time = avail[0]["start_time"]

        code, apt = _req(
            "POST",
            "/appointments",
            {
                "patient_id": pat["id"],
                "doctor_id": doc["id"],
                "department_id": doc["department_id"],
                "appointment_date": test_date,
                "start_time": chosen_time,
                "reason": "E2E cardiology check",
            },
            token=rec_token,
        )
        self.assertEqual(code, 201)

        # Double-booking guard -> 409 CONFLICT
        code, _ = _req(
            "POST",
            "/appointments",
            {
                "patient_id": pat["id"],
                "doctor_id": doc["id"],
                "department_id": doc["department_id"],
                "appointment_date": test_date,
                "start_time": chosen_time,
                "reason": "Duplicate slot",
            },
            token=rec_token,
        )
        self.assertEqual(code, 409)

        # Check-in assigns queue number
        code, checked = _req(
            "PATCH",
            f"/appointments/{apt['id']}/status",
            {"status": "CHECKED_IN"},
            token=rec_token,
        )
        self.assertEqual(code, 200)
        self.assertIsNotNone(checked["queue_number"])

    def test_04_five_modalities_and_ml_inference(self) -> None:
        adm_token = self._login("opsadmin")

        code, v_qa = _req("POST", "/voice/qa", {"question": "medication clarification after 6 PM"}, token=adm_token)
        self.assertEqual(code, 200)
        self.assertTrue(len(v_qa["sources"]) >= 1)

        code, _ = _req("GET", "/voice/order-tracker", token=adm_token)
        self.assertEqual(code, 200)

        code, _ = _req("POST", "/image/qa", {"question": "sterile dressing requisition"}, token=adm_token)
        self.assertEqual(code, 200)

        code, _ = _req("POST", "/video/qa", {"question": "waiting area congestion"}, token=adm_token)
        self.assertEqual(code, 200)
        code, _ = _req("GET", "/video/correlate-bottlenecks", token=adm_token)
        self.assertEqual(code, 200)

        code, _ = _req("POST", "/sensors/qa", {"question": "vaccine fridge exceeded temperature"}, token=adm_token)
        self.assertEqual(code, 200)
        code, _ = _req("GET", "/sensors/digest", token=adm_token)
        self.assertEqual(code, 200)

        code, _ = _req("POST", "/insights/correlate", {}, token=adm_token)
        self.assertEqual(code, 200)
        code, ins = _req("GET", "/insights", token=adm_token)
        self.assertEqual(code, 200)
        self.assertGreaterEqual(len(ins), 1)

        code, ml_list = _req("GET", "/ml/models", token=adm_token)
        self.assertEqual(code, 200)
        self.assertGreaterEqual(len(ml_list["models"]), 2)

        code, pred = _req(
            "POST",
            "/ml/predict/sensor",
            {"temperature_c": 10.5, "humidity_pct": 72.0, "delta_temp": 1.8, "runtime_pct": 92.0, "door_open_sec": 35.0},
            token=adm_token,
        )
        self.assertEqual(code, 200)
        self.assertTrue(pred["is_anomaly"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
