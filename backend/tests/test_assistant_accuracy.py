"""Accuracy, Source Attribution, Emergency & Conversation Memory Tests."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402
from database import db_session  # noqa: E402
from main import app  # noqa: E402
from ai_assistant.tools import _ist_today_str  # noqa: E402


class TestAssistantAccuracyAndConversation(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client = TestClient(app)

    def _login(self, username: str, role: str) -> dict[str, str]:
        res = self.client.post(
            "/api/v1/auth/login",
            json={
                "identifier": username,
                "password": "HospiqDemo#2026!",
                "role": role,
            },
        )
        assert res.status_code == 200, res.text
        return {"Authorization": f"Bearer {res.json()['access_token']}"}

    def test_01_appointment_count_matches_database(self) -> None:
        headers = self._login("reception", "RECEPTIONIST")
        today_ist = _ist_today_str()
        with db_session() as conn:
            expected_count = conn.execute(
                "SELECT COUNT(*) AS c FROM appointments WHERE appointment_date = ?", (today_ist,)
            ).fetchone()["c"]

        class EchoResp:
            text = f"{expected_count} appointments are scheduled today. Source: Appointments database."

        with patch("ai_assistant.provider.genai.Client") as mock_client:
            mock_client.return_value.models.generate_content.return_value = EchoResp()
            res = self.client.post(
                "/api/v1/assistant/chat",
                headers=headers,
                json={"message": "How many appointments do we have today?", "session_id": "acc_1"},
            )
            self.assertEqual(res.status_code, 200)
            body = res.json()
            self.assertIn("get_appointments", body["tools_executed"])
            self.assertIn("Appointments database", body["sources"])
            # Verify backend actually passed the exact count in the grounded prompt
            sent_prompt = mock_client.return_value.models.generate_content.call_args.kwargs["contents"][0]
            self.assertIn(f'"total_count": {expected_count}', sent_prompt)

    def test_02_followup_conversation_preserves_intent_and_clears(self) -> None:
        headers = self._login("reception", "RECEPTIONIST")

        class GoodResp:
            text = "Checked appointments."

        with patch("ai_assistant.provider.genai.Client") as mock_client:
            mock_client.return_value.models.generate_content.return_value = GoodResp()
            self.client.post(
                "/api/v1/assistant/chat",
                headers=headers,
                json={"message": "Show today's appointments", "session_id": "conv_1"},
            )
            res2 = self.client.post(
                "/api/v1/assistant/chat",
                headers=headers,
                json={"message": "How many are pending?", "session_id": "conv_1"},
            )
        self.assertEqual(res2.status_code, 200)
        self.assertIn("get_appointments", res2.json()["tools_executed"])

        del_res = self.client.delete("/api/v1/assistant/history?session_id=conv_1", headers=headers)
        self.assertEqual(del_res.status_code, 200)
        tel = self.client.get("/api/v1/assistant/telemetry?session_id=conv_1", headers=headers)
        self.assertEqual(tel.status_code, 200)
        self.assertEqual(tel.json()["history"], [])

    def test_03_emergency_escalation_triggered(self) -> None:
        headers = self._login("nurse.patel", "NURSE")

        class ClinicalResp:
            text = "Please evaluate immediately."

        with patch("ai_assistant.provider.genai.Client") as mock_client:
            mock_client.return_value.models.generate_content.return_value = ClinicalResp()
            res = self.client.post(
                "/api/v1/assistant/chat",
                headers=headers,
                json={"message": "Patient collapsed with cardiac arrest and severe chest pain", "session_id": "emg_1"},
            )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertTrue(body["emergency_alert"])
        self.assertIn("EMERGENCY ESCALATION", body["reply"])

    def test_04_telemetry_reports_real_models_and_role_suggestions(self) -> None:
        headers = self._login("superadmin", "SUPER_ADMIN")
        res = self.client.get("/api/v1/assistant/telemetry", headers=headers)
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["telemetry"]["authenticated_role"], "SUPER_ADMIN")
        self.assertEqual(data["telemetry"]["database_connectivity"], "Operational")
        model_names = [m["name"] for m in data["telemetry"]["model_availability"]]
        self.assertIn("CSRNet Crowd Counter", model_names)
        self.assertIn("YOLOv8s Person Detector", model_names)
        self.assertGreater(len(data["suggested_questions"]), 0)

    def test_05_operational_summary_triage_sensors_video_inventory(self) -> None:
        headers = self._login("superadmin", "SUPER_ADMIN")

        class GoodResp:
            text = "Verified operational data summary."

        with patch("ai_assistant.provider.genai.Client") as mock_client:
            mock_client.return_value.models.generate_content.return_value = GoodResp()
            for q, expected_tool in [
                ("Summarize today's operational status", "get_admin_operational_summary"),
                ("Show pending triage cases", "get_triage_queue"),
                ("Are there any critical sensor alerts?", "get_sensor_alerts"),
                ("How many video jobs failed?", "get_video_crowd_summary"),
                ("Show low-stock inventory items", "get_inventory_summary"),
            ]:
                res = self.client.post(
                    "/api/v1/assistant/chat",
                    headers=headers,
                    json={"message": q, "session_id": "suite_all"},
                )
                self.assertEqual(res.status_code, 200)
                body = res.json()
                self.assertIn(expected_tool, body["tools_executed"])

    def test_06_database_unavailable_graceful_handling(self) -> None:
        headers = self._login("superadmin", "SUPER_ADMIN")

        class GoodResp:
            text = "Database unavailable for live query."

        with patch("ai_assistant.tools.db_session", side_effect=RuntimeError("DB offline")), patch(
            "ai_assistant.provider.genai.Client"
        ) as mock_client:
            mock_client.return_value.models.generate_content.return_value = GoodResp()
            res = self.client.post(
                "/api/v1/assistant/chat",
                headers=headers,
                json={"message": "Summarize today's operational status", "session_id": "db_down"},
            )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["llm_status"], "operational")


if __name__ == "__main__":
    unittest.main(verbosity=2)
