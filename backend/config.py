"""Centralized configuration for HOSPIQ AI backend."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BACKEND_DIR.parent

load_dotenv(PROJECT_ROOT / ".env")
load_dotenv(BACKEND_DIR / ".env", override=True)


class Settings:
    """Environment-backed runtime settings (Gemini default, optional DGX endpoint)."""

    def __init__(self) -> None:
        self.model_provider: str = os.getenv("MODEL_PROVIDER", "gemini").strip().lower() or "gemini"
        self.gemini_api_key: str = os.getenv("GEMINI_API_KEY", "").strip()
        self.gemini_model: str = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
        self.dgx_base_url: str = os.getenv("DGX_BASE_URL", "http://localhost:9000").strip()
        self.dgx_voice_url: str = os.getenv("DGX_VOICE_URL", "").strip()
        self.database_url: str = os.getenv("DATABASE_URL", "sqlite:///./hospiq.db").strip()
        self.upload_dir: str = os.getenv("UPLOAD_DIR", "./uploads").strip()
        self.auth_secret: str = os.getenv("HOSPIQ_AUTH_SECRET", "hospiq-synthetic-dev-secret").strip()
        self.cors_origins_raw: str = os.getenv(
            "CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
        )

    @property
    def is_gemini_configured(self) -> bool:
        return bool(self.gemini_api_key) and self.gemini_api_key != "your_gemini_api_key_here"

    @property
    def cors_origins(self) -> list[str]:
        origins = [o.strip() for o in self.cors_origins_raw.split(",") if o.strip()]
        return origins or ["http://localhost:5173", "http://127.0.0.1:5173"]


settings = Settings()
