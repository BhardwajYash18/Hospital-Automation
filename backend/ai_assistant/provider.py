"""Secure Gemini LLM Provider for HOSPIQ AI Assistant with Rate Limiting, Retries & Timeouts."""

from __future__ import annotations

import threading
import time
from typing import Any

from google import genai
from google.genai import types

from config import settings
from ai_assistant.telemetry import record_llm_probe

REQUEST_TIMEOUT_MS = 15_000
MAX_RETRIES = 2
MAX_CONTEXT_CHARS = 24_000
RATE_LIMIT_WINDOW_SEC = 60.0
RATE_LIMIT_MAX_REQUESTS = 20

_rate_lock = threading.Lock()
_user_request_timestamps: dict[int, list[float]] = {}


class AssistantProviderError(Exception):
    """Structured error from the LLM provider (never exposes API keys)."""

    def __init__(self, code: str, message: str, status_code: int = 503) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


def check_rate_limit(user_id: int) -> None:
    now = time.time()
    with _rate_lock:
        timestamps = [
            ts for ts in _user_request_timestamps.get(user_id, []) if now - ts < RATE_LIMIT_WINDOW_SEC
        ]
        if len(timestamps) >= RATE_LIMIT_MAX_REQUESTS:
            _user_request_timestamps[user_id] = timestamps
            raise AssistantProviderError(
                code="RATE_LIMITED",
                message="Rate limit exceeded for AI Assistant requests. Please wait a few seconds and retry.",
                status_code=429,
            )
        timestamps.append(now)
        _user_request_timestamps[user_id] = timestamps


def _sanitize_error_text(raw: str) -> str:
    """Ensure API keys or bearer tokens are never echoed in error messages."""
    text = raw
    if settings.gemini_api_key:
        text = text.replace(settings.gemini_api_key, "[REDACTED]")
    return text[:300]


def _classify_provider_exception(exc: Exception) -> AssistantProviderError:
    msg = _sanitize_error_text(str(exc))
    lower = msg.lower()
    if "api_key_invalid" in lower or "api key not valid" in lower or "401" in lower or "403" in lower:
        record_llm_probe("Offline", "Invalid or unauthorized API key")
        return AssistantProviderError(
            code="API_KEY_INVALID",
            message="Gemini API key was rejected by the provider. Please verify GEMINI_API_KEY in backend/.env.",
            status_code=503,
        )
    if "quota" in lower or "resource_exhausted" in lower or "429" in lower:
        record_llm_probe("Degraded", "Provider quota or rate limit reached")
        return AssistantProviderError(
            code="QUOTA_EXHAUSTED",
            message="Gemini API quota or rate limit reached. Showing verified backend data only.",
            status_code=429,
        )
    if "timeout" in lower or "timed out" in lower or "deadline" in lower:
        record_llm_probe("Degraded", "Provider request timed out")
        return AssistantProviderError(
            code="PROVIDER_TIMEOUT",
            message="Gemini API request timed out. Showing verified backend data only.",
            status_code=504,
        )
    record_llm_probe("Offline", "Provider unavailable")
    return AssistantProviderError(
        code="PROVIDER_UNAVAILABLE",
        message=f"Gemini API is currently unavailable ({msg}).",
        status_code=503,
    )


def generate_assistant_reply(
    *,
    user_id: int,
    system_instruction: str,
    prompt_payload: str,
) -> dict[str, Any]:
    """Call Gemini API with timeout, rate limit, token guard, and controlled retries."""
    if not settings.ai_assistant_enabled:
        record_llm_probe("Offline", "AI_ASSISTANT_ENABLED=false")
        raise AssistantProviderError(
            code="ASSISTANT_DISABLED",
            message="AI Assistant LLM provider is disabled by configuration (AI_ASSISTANT_ENABLED=false).",
            status_code=503,
        )

    if not settings.is_gemini_configured:
        record_llm_probe("Offline", "GEMINI_API_KEY not configured")
        raise AssistantProviderError(
            code="API_KEY_MISSING",
            message="GEMINI_API_KEY is not configured in backend/.env.",
            status_code=503,
        )

    if len(prompt_payload) > MAX_CONTEXT_CHARS:
        raise AssistantProviderError(
            code="TOKEN_LIMIT_EXCEEDED",
            message="Prompt context exceeds safe token limit. Please narrow your question or clear conversation history.",
            status_code=400,
        )

    check_rate_limit(user_id)

    client = genai.Client(
        api_key=settings.gemini_api_key,
        http_options=types.HttpOptions(timeout=REQUEST_TIMEOUT_MS),
    )

    last_err: AssistantProviderError | None = None
    for attempt in range(MAX_RETRIES + 1):
        try:
            response = client.models.generate_content(
                model=settings.gemini_model,
                contents=[prompt_payload],
                config=types.GenerateContentConfig(
                    system_instruction=system_instruction,
                    temperature=0.15,
                    max_output_tokens=800,
                ),
            )
            text = (getattr(response, "text", None) or "").strip()
            if not text:
                record_llm_probe("Degraded", "Malformed empty response")
                raise AssistantProviderError(
                    code="MALFORMED_RESPONSE",
                    message="Gemini returned an empty or malformed response.",
                    status_code=502,
                )
            record_llm_probe("Operational", None)
            return {
                "text": text,
                "model": settings.gemini_model,
                "provider": "gemini",
            }
        except AssistantProviderError as exc:
            last_err = exc
            if exc.code == "MALFORMED_RESPONSE":
                raise
        except Exception as exc:
            classified = _classify_provider_exception(exc)
            last_err = classified
            # Do not retry invalid API key
            if classified.code == "API_KEY_INVALID":
                raise classified from exc

        if attempt < MAX_RETRIES:
            time.sleep(0.35 * (attempt + 1))

    assert last_err is not None
    raise last_err


_last_probe_ts: float = 0.0
_PROBE_TTL_SEC = 300.0


def probe_gemini_connectivity(force: bool = False) -> str:
    """Verify real Gemini API connectivity & model availability; never fakes Operational."""
    global _last_probe_ts
    if not settings.ai_assistant_enabled:
        record_llm_probe("Offline", "AI_ASSISTANT_ENABLED=false")
        return "Offline"
    if not settings.is_gemini_configured:
        record_llm_probe("Offline", "GEMINI_API_KEY not configured")
        return "Offline"

    now = time.time()
    if not force and _last_probe_ts > 0 and (now - _last_probe_ts) < _PROBE_TTL_SEC:
        from ai_assistant.telemetry import _llm_status
        return str(_llm_status.get("state", "Unknown"))

    _last_probe_ts = now
    try:
        client = genai.Client(
            api_key=settings.gemini_api_key,
            http_options=types.HttpOptions(timeout=8_000),
        )
        model_ref = settings.gemini_model
        if not model_ref.startswith("models/"):
            model_ref = f"models/{model_ref}"
        client.models.get(model=model_ref)
        record_llm_probe("Operational", None)
        return "Operational"
    except Exception as exc:
        classified = _classify_provider_exception(exc)
        return "Degraded" if classified.code in ("QUOTA_EXHAUSTED", "PROVIDER_TIMEOUT") else "Offline"
