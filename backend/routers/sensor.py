"""Module 4: Sensor telemetry router (/api/v1/sensor).

Write endpoints require the X-API-Key header when the SENSOR_API_KEY
environment variable is set. When it is not set the API is open (dev mode).
"""

from __future__ import annotations

import hmac
import os
from datetime import datetime

from fastapi import APIRouter, Depends, Header, HTTPException, Query

import database
import sensor_store
from sensor_rules import RULES, SETTINGS
from sensor_schemas import (
    AlertOut,
    AlertVerifyIn,
    AssetIn,
    DetectRunResponse,
    AssetOut,
    IngestResponse,
    MetricIn,
    MetricOut,
    ReadingBatchIn,
    ReadingsResponse,
    SensorAskIn,
    SensorAskResponse,
    SensorDigestResponse,
    SensorHealthResponse,
)

from services.sensor_detect import detect  # noqa: E402
from services.sensor_qa import answer_question, build_digest  # noqa: E402

router = APIRouter(prefix="/api/v1/sensor", tags=["Sensor"])


def _err(status: int, code: str, message: str, **details) -> HTTPException:
    """Same error envelope as main.py: {"error": {"code", "message", "details"}}."""
    return HTTPException(
        status_code=status,
        detail={"error": {"code": code, "message": message, "details": details}},
    )


def require_api_key(x_api_key: str | None = Header(default=None)) -> None:
    expected = os.environ.get("SENSOR_API_KEY")
    if not expected:
        return  # dev mode
    if not x_api_key or not hmac.compare_digest(x_api_key, expected):
        raise _err(401, "INVALID_API_KEY", "Missing or invalid X-API-Key header.")


@router.get("/health", response_model=SensorHealthResponse)
def sensor_health() -> SensorHealthResponse:
    assets, readings = sensor_store.counts()
    auth = "enabled" if os.environ.get("SENSOR_API_KEY") else "disabled"
    return SensorHealthResponse(status="ok", auth=auth, assets=assets, readings=readings)


@router.post("/assets", response_model=AssetOut, status_code=201, dependencies=[Depends(require_api_key)])
def register_asset(body: AssetIn) -> AssetOut:
    row = sensor_store.create_asset(body.asset_id, body.asset_type, body.name, body.location)
    if row is None:
        raise _err(409, "ASSET_EXISTS", "Asset id already registered.", asset_id=body.asset_id)
    return AssetOut(**row)


@router.get("/assets", response_model=list[AssetOut])
def list_assets() -> list[AssetOut]:
    return [AssetOut(**r) for r in sensor_store.list_assets()]


@router.post("/metrics", response_model=MetricOut, status_code=201, dependencies=[Depends(require_api_key)])
def register_metric(body: MetricIn) -> MetricOut:
    row = sensor_store.create_metric(body.name, body.unit, body.description)
    if row is None:
        raise _err(409, "METRIC_EXISTS", "Metric already registered.", metric=body.name)
    return MetricOut(**row)


@router.get("/metrics", response_model=list[MetricOut])
def list_metrics() -> list[MetricOut]:
    return [MetricOut(**r) for r in sensor_store.list_metrics()]


@router.post("/readings", response_model=IngestResponse, status_code=201, dependencies=[Depends(require_api_key)])
def ingest_readings(body: ReadingBatchIn) -> IngestResponse:
    bad_assets = sensor_store.unknown_assets({r.asset_id for r in body.readings})
    if bad_assets:
        raise _err(404, "ASSET_NOT_FOUND", "Unknown asset id in batch; nothing was stored.",
                   asset_ids=bad_assets)
    bad_metrics = sensor_store.unknown_metrics({r.metric for r in body.readings})
    if bad_metrics:
        raise _err(422, "UNKNOWN_METRIC",
                   "Unregistered metric in batch; nothing was stored. Register it with POST /metrics.",
                   metrics=bad_metrics)
    inserted, duplicates = sensor_store.insert_readings([r.model_dump() for r in body.readings])
    return IngestResponse(inserted=inserted, duplicates=duplicates)


@router.get("/assets/{asset_id}/readings", response_model=ReadingsResponse)
def asset_readings(
    asset_id: str,
    metric: str | None = None,
    since: datetime | None = None,
    limit: int = Query(default=100, ge=1, le=1000),
) -> ReadingsResponse:
    if not sensor_store.asset_exists(asset_id):
        raise _err(404, "ASSET_NOT_FOUND", "Unknown asset id.", asset_id=asset_id)
    since_iso = sensor_store.to_iso(since) if since else None
    rows = sensor_store.get_readings(asset_id, metric, since_iso, limit)
    return ReadingsResponse(asset_id=asset_id, count=len(rows), readings=rows)


@router.get("/rules")
def get_rules() -> dict:
    """The limits currently used by the detectors (edit backend/sensor_rules.py to change them)."""
    return {"settings": SETTINGS, "rules": RULES}


@router.post("/detect/run", response_model=DetectRunResponse, dependencies=[Depends(require_api_key)])
def run_detection(hours: int | None = Query(default=None, ge=1, le=720,
                                            description="Only look at the last N hours of data")) -> DetectRunResponse:
    series, types, now, n = sensor_store.fetch_series(hours)
    alerts = detect(series, types, now)
    new, updated = sensor_store.upsert_alerts(alerts)
    return DetectRunResponse(series_checked=len(series), readings_examined=n,
                             alerts_found=len(alerts), new=new, updated=updated)


@router.get("/alerts", response_model=list[AlertOut])
def list_alerts(
    asset_id: str | None = None,
    status: str | None = Query(default=None, pattern="^(open|approved|dismissed)$"),
    rule: str | None = None,
    limit: int = Query(default=100, ge=1, le=1000),
) -> list[AlertOut]:
    return [AlertOut(**a) for a in sensor_store.list_alerts(asset_id, status, rule, limit)]


class _AuditError(Exception):
    pass


@router.patch("/alerts/{alert_id}/verify", response_model=AlertOut, dependencies=[Depends(require_api_key)])
def verify_alert(alert_id: int, body: AlertVerifyIn) -> AlertOut:
    """HITL gate for sensor alerts: open -> approved | dismissed, recorded in audit_logs."""
    new_status = "approved" if body.action == "approve" else "dismissed"
    audit_action = "SENSOR_ALERT_APPROVED" if body.action == "approve" else "SENSOR_ALERT_DISMISSED"
    target_id = f"SENSOR-ALERT-{alert_id}"

    def _audit(alert: dict) -> None:
        summary = f"{alert['asset_id']} {alert['metric']} ({alert['rule']}, {alert['triage_level']})"
        audit_notes = f"{summary} | {body.notes}" if body.notes else summary
        try:
            database.record_audit_entry(
                staff_name=body.staff_name,
                action=audit_action,
                target_id=target_id,
                notes=audit_notes,
            )
        except Exception as exc:
            raise _AuditError(str(exc)) from exc

    try:
        outcome, payload = sensor_store.verify_alert(
            alert_id=alert_id,
            status=new_status,
            staff_name=body.staff_name,
            notes=body.notes,
            on_verified=_audit,
        )
    except _AuditError as exc:
        raise _err(
            500,
            "AUDIT_LOG_FAILED",
            "Failed to record audit entry; alert status change was rolled back.",
            alert_id=alert_id,
            detail=str(exc),
        ) from exc

    if outcome == "not_found":
        raise _err(404, "ALERT_NOT_FOUND", "Unknown alert id.", alert_id=alert_id)
    if outcome == "conflict":
        raise _err(
            409,
            "INVALID_STATE_TRANSITION",
            f"Alert {alert_id} is already {payload}.",
            alert_id=alert_id,
            current_status=payload,
        )
    return AlertOut(**payload)


@router.post("/ask", response_model=SensorAskResponse)
def ask_sensor_qa(body: SensorAskIn) -> SensorAskResponse:
    """Answer facility telemetry questions using a structured query plan over stored sensor data."""
    return answer_question(body.question, window_hours_override=body.window_hours)


@router.get("/digest", response_model=SensorDigestResponse)
def get_sensor_digest(hours: int = Query(default=24, ge=1, le=720)) -> SensorDigestResponse:
    """Return a facility telemetry digest covering assets, readings, and open alerts."""
    return build_digest(hours)
