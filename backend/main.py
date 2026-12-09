"""FastAPI entry point for HOSPIQ AI backend (/api/v1/*)."""

from __future__ import annotations

import sys
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import auth  # noqa: E402
from config import settings  # noqa: E402
from database import db_session, get_uploads_dir, init_db  # noqa: E402
from routers import (  # noqa: E402
    alerts,
    assistant,
    beds,
    correlations,
    dashboard,
    image,
    tasks,
    video,
    voice,
)
from schemas import HealthResponse  # noqa: E402


@asynccontextmanager
async def lifespan(_: FastAPI):
    """Initialize SQLite schema and ensure backend/uploads directory exists."""
    init_db()
    get_uploads_dir()
    yield


app = FastAPI(
    title="HOSPIQ AI — Multimodal Hospital Operations API",
    description=(
        "Multimodal Hospital Operations, Triage & Care Coordination Intelligence System "
        "(Voice, Image, Video — Zero Sensors, Synthetic Data MVP)"
    ),
    version="2.0.0",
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
    """Verify FastAPI, SQLite connectivity, and MODEL_PROVIDER configuration."""
    db_status = "connected"
    try:
        with db_session() as conn:
            conn.execute("SELECT 1").fetchone()
    except Exception:
        db_status = "error"

    return HealthResponse(
        status="ok" if db_status == "connected" else "degraded",
        model_provider=settings.model_provider,
        gemini_model=settings.gemini_model,
        gemini_configured=settings.is_gemini_configured,
        database=db_status,
    )


app.include_router(auth.router)
app.include_router(dashboard.router)
app.include_router(voice.router)
app.include_router(image.router)
app.include_router(video.router)
app.include_router(beds.router)
app.include_router(correlations.router)
app.include_router(assistant.router)
app.include_router(tasks.router)
app.include_router(alerts.router)
