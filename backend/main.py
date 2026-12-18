"""FastAPI entry point for HOSPIQ AI Clinical Triage Command Center (/api/v1/*)."""

from __future__ import annotations

import logging
import sys
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from config import settings  # noqa: E402
from database import check_db_health, get_uploads_dir, init_db  # noqa: E402
from routers import admin_ops, appointments, assistant, auth, image, inventory, operations, patients, payments, sensor, sensors, triage, video, voice
from schemas import HealthResponse  # noqa: E402


@asynccontextmanager
async def lifespan(_: FastAPI):
    """Initialize SQLite triage schema, baseline departments, and uploads folder."""
    init_db()
    get_uploads_dir()
    startup_logger = logging.getLogger("hospiq.startup")
    for warn in settings.get_readiness_warnings():
        startup_logger.warning("[HOSPIQ Readiness] %s", warn)
    try:
        from ai_assistant.provider import probe_gemini_connectivity
        probe_gemini_connectivity(force=False)
    except Exception:
        pass
    yield


app = FastAPI(
    title="HOSPIQ AI — Multimodal Clinical Triage Command Center",
    description=(
        "Unified Multimodal Clinical Triage (Local Whisper LoRA Voice + Gemini Structured "
        "Vision/Video/Synthesis + HITL Verification Queue)"
    ),
    version="3.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(HTTPException)
async def http_exception_handler(_: Request, exc: HTTPException) -> JSONResponse:
    """Emit uniform error JSON envelope."""
    if isinstance(exc.detail, dict) and "error" in exc.detail:
        return JSONResponse(status_code=exc.status_code, content=exc.detail)
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "error": {
                "code": "HTTP_ERROR",
                "message": str(exc.detail),
                "details": {},
            }
        },
    )


@app.get("/api/v1/health", response_model=HealthResponse, tags=["Health"])
def health_check() -> HealthResponse:
    """Verify FastAPI, Supabase/SQLite connectivity, Gemini configuration, and voice endpoint."""
    db_status = "connected" if check_db_health() == "connected" else "error"

    return HealthResponse(
        status="ok" if db_status == "connected" else "degraded",
        model_provider=settings.model_provider,
        gemini_model=settings.gemini_model,
        gemini_configured=settings.is_gemini_configured,
        voice_server_url=settings.dgx_voice_url,
        database=db_status,
    )


from routers import odour
app.include_router(auth.router)
app.include_router(odour.router)
app.include_router(admin_ops.router)
app.include_router(patients.router)
app.include_router(appointments.router)
app.include_router(payments.router)
app.include_router(inventory.router)
app.include_router(sensors.router)
app.include_router(sensor.router)
app.include_router(voice.router)
app.include_router(image.router)
app.include_router(video.router)
app.include_router(triage.router)
app.include_router(operations.kpi_router)
app.include_router(assistant.router)
