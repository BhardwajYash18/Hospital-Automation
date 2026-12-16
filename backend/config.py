"""Centralized configuration for HOSPIQ AI Triage backend."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BACKEND_DIR.parent

load_dotenv(PROJECT_ROOT / ".env")
load_dotenv(BACKEND_DIR / ".env", override=True)


class Settings:
    """Environment-backed runtime settings (Gemini 2.5 Flash + local Whisper LoRA)."""

    def __init__(self) -> None:
        self.model_provider: str = os.getenv("MODEL_PROVIDER", "gemini").strip().lower() or "gemini"
        self.gemini_api_key: str = os.getenv("GEMINI_API_KEY", "").strip()
        self.gemini_model: str = os.getenv("GEMINI_MODEL", "gemini-3.1-flash-lite").strip() or "gemini-3.1-flash-lite"
        self.ai_assistant_enabled: bool = os.getenv("AI_ASSISTANT_ENABLED", "true").strip().lower() in ("1", "true", "yes")
        self.hospital_timezone: str = os.getenv("HOSPITAL_TIMEZONE", "Asia/Kolkata").strip() or "Asia/Kolkata"
        raw_voice_url = (
            os.getenv("VOICE_SERVER_URL", "").strip()
            or os.getenv("DGX_VOICE_URL", "http://127.0.0.1:8001/transcribe").strip()
        )
        if raw_voice_url and not raw_voice_url.rstrip("/").endswith("/transcribe"):
            raw_voice_url = f"{raw_voice_url.rstrip('/')}/transcribe"
        self.dgx_voice_url: str = raw_voice_url
        raw_adapter = os.getenv("WHISPER_ADAPTER_PATH", "").strip()
        adapter_candidate = Path(raw_adapter) if raw_adapter else (PROJECT_ROOT / "models" / "whisper-small-hospiq-lora")
        if not adapter_candidate.is_absolute():
            adapter_candidate = (PROJECT_ROOT / adapter_candidate).resolve()
        self.whisper_adapter_path: Path = adapter_candidate
        self.sensor_api_key: str = os.getenv("SENSOR_API_KEY", "").strip()
        self.database_url: str = os.getenv("DATABASE_URL", "sqlite:///./hospiq.db").strip()
        self.supabase_url: str = os.getenv("SUPABASE_URL", "").strip()
        self.supabase_service_role_key: str = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
        self.upload_dir: str = os.getenv("UPLOAD_DIR", "./uploads").strip()
        self.surge_threshold_pct: int = int(os.getenv("SURGE_THRESHOLD_PCT", "85"))
        self.jwt_secret_key: str = os.getenv(
            "JWT_SECRET_KEY", "hospiq-dev-secret-change-in-production-2026"
        ).strip()
        self.jwt_expire_minutes: int = int(os.getenv("JWT_EXPIRE_MINUTES", "480"))
        self.demo_mode: bool = os.getenv("DEMO_MODE", "true").strip().lower() in ("1", "true", "yes")
        self.cors_origins_raw: str = os.getenv(
            "CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
        )

    @property
    def is_gemini_configured(self) -> bool:
        return bool(self.gemini_api_key) and self.gemini_api_key != "your_gemini_api_key_here"

    @property
    def is_supabase_configured(self) -> bool:
        return bool(self.supabase_url and self.supabase_service_role_key)

    def get_readiness_warnings(self) -> list[str]:
        """Return non-fatal startup warnings for missing optional API keys, DB, or LoRA adapter."""
        warnings: list[str] = []
        if not self.is_gemini_configured:
            warnings.append(
                "GEMINI_API_KEY is unset or placeholder; deterministic offline fallbacks will handle image/video/triage inference."
            )
        if not self.is_supabase_configured:
            warnings.append(
                f"SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not configured; using local SQLite persistence ({self.database_url})."
            )
        if not self.whisper_adapter_path.exists():
            warnings.append(
                f"Local Whisper LoRA adapter directory not found at {self.whisper_adapter_path}; voice routes will fall back to Gemini or offline mock."
            )
        return warnings

    @property
    def cors_origins(self) -> list[str]:
        origins = [o.strip() for o in self.cors_origins_raw.split(",") if o.strip()]
        return origins or ["http://localhost:5173", "http://127.0.0.1:5173"]


settings = Settings()
