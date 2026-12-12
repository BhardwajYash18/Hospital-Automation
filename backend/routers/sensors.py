"""Sensor Intelligence Router (Synthetic & Future IoT Telemetry)."""

from __future__ import annotations

import random
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from database import db_session, now_iso
from services.auth_service import record_security_audit, require_roles

router = APIRouter(prefix="/api/v1/sensors", tags=["Sensor Intelligence"])


class SensorCreateRequest(BaseModel):
    sensor_code: str = Field(..., min_length=2, max_length=40)
    name: str = Field(..., min_length=2, max_length=120)
    sensor_type: str = "COLD_CHAIN"
    location_name: str
    department_name: str = "General Medicine"
    metric_name: str = "temperature_c"
    unit: str = "C"
    min_threshold: float | None = 2.0
    max_threshold: float | None = 8.0


@router.get("")
def list_sensors(_: dict[str, Any] = Depends(require_roles("RECEPTIONIST", "SUPER_ADMIN"))) -> list[dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT d.*,
                   (SELECT value FROM sensor_readings r WHERE r.sensor_id = d.id ORDER BY r.id DESC LIMIT 1) AS latest_value,
                   (SELECT recorded_at FROM sensor_readings r WHERE r.sensor_id = d.id ORDER BY r.id DESC LIMIT 1) AS latest_recorded_at
            FROM sensor_devices d
            ORDER BY d.id ASC
            """
        ).fetchall()
    return [{**dict(r), "is_simulated": bool(r["is_simulated"])} for r in rows]


@router.post("", status_code=status.HTTP_201_CREATED)
def register_sensor(
    payload: SensorCreateRequest,
    current_user: dict[str, Any] = Depends(require_roles("RECEPTIONIST", "SUPER_ADMIN")),
) -> dict[str, Any]:
    with db_session() as conn:
        cur = conn.execute(
            """
            INSERT INTO sensor_devices (
                sensor_code, name, sensor_type, location_name, department_name,
                metric_name, unit, min_threshold, max_threshold, status, is_simulated, last_updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'NORMAL', 1, ?)
            """,
            (
                payload.sensor_code, payload.name, payload.sensor_type, payload.location_name,
                payload.department_name, payload.metric_name, payload.unit,
                payload.min_threshold, payload.max_threshold, now_iso(),
            ),
        )
        row = conn.execute("SELECT * FROM sensor_devices WHERE id = ?", (cur.lastrowid,)).fetchone()
    record_security_audit(current_user["full_name"], "SENSOR_REGISTERED", payload.sensor_code, payload.name)
    return {**dict(row), "is_simulated": True}


@router.post("/simulate")
def simulate_sensor_tick(
    current_user: dict[str, Any] = Depends(require_roles("RECEPTIONIST", "SUPER_ADMIN")),
) -> dict[str, Any]:
    """Generate clearly labeled simulated telemetry readings and evaluate threshold alerts."""
    with db_session() as conn:
        devices = conn.execute("SELECT * FROM sensor_devices").fetchall()
        alerts_created = 0
        for d in devices:
            mn = float(d["min_threshold"]) if d["min_threshold"] is not None else 0.0
            mx = float(d["max_threshold"]) if d["max_threshold"] is not None else 100.0
            span = max(mx - mn, 1.0)
            val = round(random.uniform(mn + 0.1 * span, mx + 0.22 * span), 2)
            st = "NORMAL"
            if val > mx * 1.1 or val < mn * 0.8:
                st = "CRITICAL"
            elif val > mx or val < mn:
                st = "WARNING"
            ts = now_iso()
            conn.execute(
                "INSERT INTO sensor_readings (sensor_id, value, status, is_simulated, recorded_at) VALUES (?, ?, ?, 1, ?)",
                (d["id"], val, st, ts),
            )
            conn.execute(
                "UPDATE sensor_devices SET status = ?, last_updated_at = ? WHERE id = ?",
                (st, ts, d["id"]),
            )
            if st in ("WARNING", "CRITICAL"):
                alerts_created += 1
                conn.execute(
                    "INSERT INTO sensor_alerts (sensor_id, severity, message) VALUES (?, ?, ?)",
                    (d["id"], st, f"Simulated {d['name']} reading {val}{d['unit']} outside [{mn}, {mx}]."),
                )
    record_security_audit(current_user["full_name"], "SENSOR_SIMULATED", "sensors", f"alerts={alerts_created}")
    return {"simulated_devices": len(devices), "alerts_created": alerts_created, "is_simulated": True}


@router.get("/readings")
def get_sensor_readings(
    sensor_id: int | None = None,
    _: dict[str, Any] = Depends(require_roles("RECEPTIONIST", "SUPER_ADMIN")),
) -> list[dict[str, Any]]:
    with db_session() as conn:
        if sensor_id is not None:
            rows = conn.execute(
                """
                SELECT r.*, d.sensor_code, d.name AS sensor_name, d.metric_name, d.unit
                FROM sensor_readings r
                JOIN sensor_devices d ON d.id = r.sensor_id
                WHERE r.sensor_id = ?
                ORDER BY r.id DESC LIMIT 60
                """,
                (sensor_id,),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT r.*, d.sensor_code, d.name AS sensor_name, d.metric_name, d.unit
                FROM sensor_readings r
                JOIN sensor_devices d ON d.id = r.sensor_id
                ORDER BY r.id DESC LIMIT 80
                """
            ).fetchall()
    return [{**dict(r), "is_simulated": bool(r["is_simulated"])} for r in rows]


@router.get("/alerts")
def get_sensor_alerts(
    _: dict[str, Any] = Depends(require_roles("RECEPTIONIST", "SUPER_ADMIN")),
) -> list[dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT a.*, d.sensor_code, d.name AS sensor_name, d.location_name
            FROM sensor_alerts a
            JOIN sensor_devices d ON d.id = a.sensor_id
            ORDER BY a.id DESC LIMIT 50
            """
        ).fetchall()
    return [{**dict(r), "acknowledged": bool(r["acknowledged"])} for r in rows]


@router.patch("/alerts/{alert_id}/ack")
def acknowledge_sensor_alert(
    alert_id: int,
    current_user: dict[str, Any] = Depends(require_roles("RECEPTIONIST", "SUPER_ADMIN")),
) -> dict[str, Any]:
    with db_session() as conn:
        row = conn.execute("SELECT * FROM sensor_alerts WHERE id = ?", (alert_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Alert not found")
        conn.execute(
            "UPDATE sensor_alerts SET acknowledged = 1, acknowledged_by = ? WHERE id = ?",
            (current_user["full_name"], alert_id),
        )
        updated = conn.execute("SELECT * FROM sensor_alerts WHERE id = ?", (alert_id,)).fetchone()
    record_security_audit(current_user["full_name"], "SENSOR_ALERT_ACK", f"alert:{alert_id}", "")
    return {**dict(updated), "acknowledged": True}
