"""API Provider & Error Handling Tests for HOSPIQ AI Assistant."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402
from config import settings  # noqa: E402
from main import app  # noqa: E402
from ai_assistant import provider  # noqa: E402


class TestAiAssistantAPI(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client = TestClient(app)
        res = cls.client.post(
            "/api/v1/auth/login",
            json={
                "identifier": "superadmin",
                "password": "HospiqDemo#2026!",
                "role": "SUPER_ADMIN",
            },
        )
        assert res.status_code == 200, res.text
        cls.headers = {"Authorization": f"Bearer {res.json()['access_token']}"}

    def setUp(self) -> None:
        provider._user_request_timestamps.clear()

    def test_01_missing_api_key_graceful_fallback(self) -> None:
        orig_key = settings.gemini_api_key
        try:
            settings.gemini_api_key = ""
            res = self.client.post(
                "/api/v1/assistant/chat",
                headers=self.headers,
                json={"message": "How many appointments are scheduled today?", "session_id": "t_missing"},
            )
            self.assertEqual(res.status_code, 200)
            body = res.json()
            self.assertFalse(body["llm_used"])
            self.assertEqual(body["llm_status"], "unavailable")
            self.assertEqual(body["provider_error"]["code"], "API_KEY_MISSING")
            self.assertIn("Verified Backend Data", body["reply"])
        finally:
            settings.gemini_api_key = orig_key

    def test_02_invalid_api_key_handled_without_key_leak(self) -> None:
        orig_key = settings.gemini_api_key
        try:
            settings.gemini_api_key = "FAKE_SECRET_KEY_12345"
            with patch("ai_assistant.provider.genai.Client") as mock_client:
                mock_client.return_value.models.generate_content.side_effect = Exception(
                    "400 API_KEY_INVALID: FAKE_SECRET_KEY_12345 is not valid"
                )
                res = self.client.post(
                    "/api/v1/assistant/chat",
                    headers=self.headers,
                    json={"message": "Check system health", "session_id": "t_invalid"},
                )
            self.assertEqual(res.status_code, 200)
            body = res.json()
            self.assertFalse(body["llm_used"])
            self.assertEqual(body["provider_error"]["code"], "API_KEY_INVALID")
            self.assertNotIn("FAKE_SECRET_KEY_12345", body["reply"])
            self.assertNotIn("FAKE_SECRET_KEY_12345", body["provider_error"]["message"])
        finally:
            settings.gemini_api_key = orig_key

    def test_03_provider_timeout_and_unavailable(self) -> None:
        with patch("ai_assistant.provider.genai.Client") as mock_client:
            mock_client.return_value.models.generate_content.side_effect = TimeoutError("Request timed out")
            res = self.client.post(
                "/api/v1/assistant/chat",
                headers=self.headers,
                json={"message": "Check system health", "session_id": "t_timeout"},
            )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertFalse(body["llm_used"])
        self.assertEqual(body["provider_error"]["code"], "PROVIDER_TIMEOUT")

    def test_04_malformed_empty_response(self) -> None:
        class EmptyResp:
            text = "   "

        with patch("ai_assistant.provider.genai.Client") as mock_client:
            mock_client.return_value.models.generate_content.return_value = EmptyResp()
            res = self.client.post(
                "/api/v1/assistant/chat",
                headers=self.headers,
                json={"message": "Check system health", "session_id": "t_empty"},
            )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertFalse(body["llm_used"])
        self.assertEqual(body["provider_error"]["code"], "MALFORMED_RESPONSE")

    def test_05_rate_limit_enforced(self) -> None:
        with self.assertRaises(provider.AssistantProviderError) as ctx:
            for _ in range(provider.RATE_LIMIT_MAX_REQUESTS + 1):
                provider.check_rate_limit(99999)
        self.assertEqual(ctx.exception.code, "RATE_LIMITED")

    def test_06_token_limit_enforced(self) -> None:
        with self.assertRaises(provider.AssistantProviderError) as ctx:
            provider.generate_assistant_reply(
                user_id=88888,
                system_instruction="sys",
                prompt_payload="x" * (provider.MAX_CONTEXT_CHARS + 50),
            )
        self.assertEqual(ctx.exception.code, "TOKEN_LIMIT_EXCEEDED")

    def test_07_valid_provider_response(self) -> None:
        class GoodResp:
            text = "System is operational. Source: System health & telemetry service."

        with patch("ai_assistant.provider.genai.Client") as mock_client:
            mock_client.return_value.models.generate_content.return_value = GoodResp()
            res = self.client.post(
                "/api/v1/assistant/chat",
                headers=self.headers,
                json={"message": "Are all AI services operational?", "session_id": "t_good"},
            )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertTrue(body["llm_used"])
        self.assertEqual(body["llm_status"], "operational")
        self.assertIn("System is operational", body["reply"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
