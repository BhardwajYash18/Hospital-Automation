"""ML Model Registry, Training Trigger, and Real Checkpoint Inference API."""

from __future__ import annotations

import json
import pickle
from pathlib import Path
from typing import Any

import numpy as np
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from database import db_session
from ml.train_models import CHECKPOINT_DIR, get_device_info, run_all_training_and_persist
from services.auth_service import get_current_user, record_security_audit, require_roles

router = APIRouter(prefix="/api/v1/ml", tags=["Machine Learning & MLOps"])


class SensorPredictRequest(BaseModel):
    temperature_c: float
    humidity_pct: float
    delta_temp: float = 0.1
    runtime_pct: float = 65.0
    door_open_sec: float = 5.0


@router.get("/models")
def list_ml_models(_: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Return hardware info, registered ML models, and full comparison metrics."""
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM ml_models ORDER BY id ASC").fetchall()
    models = []
    for r in rows:
        models.append({
            "id": r["id"],
            "model_key": r["model_key"],
            "modality": r["modality"],
            "algorithm": r["algorithm"],
            "dataset_name": r["dataset_name"],
            "sample_count": r["sample_count"],
            "checkpoint_path": r["checkpoint_path"],
            "device": r["device"],
            "trained_at": r["trained_at"],
            "details": json.loads(r["metrics_json"] or "{}"),
        })
    return {"hardware": get_device_info(), "models": models}


@router.post("/train")
def trigger_training(
    current_user: dict[str, Any] = Depends(require_roles("SUPER_ADMIN", "HOSPITAL_ADMIN")),
) -> dict[str, Any]:
    """Run ML training & algorithm comparison pipeline and persist checkpoints."""
    summary = run_all_training_and_persist()
    record_security_audit(current_user["full_name"], "ML_TRAINING_RUN", "ml_models", f"device={summary['hardware']['device']}")
    return summary


@router.post("/predict/sensor")
def predict_sensor_anomaly(
    payload: SensorPredictRequest,
    _: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Run real inference using the saved sensor_anomaly_best.pkl checkpoint."""
    ckpt = CHECKPOINT_DIR / "sensor_anomaly_best.pkl"
    if not ckpt.exists():
        raise HTTPException(status_code=404, detail="Sensor model checkpoint not trained yet.")
    with open(ckpt, "rb") as f:
        bundle = pickle.load(f)
    scaler = bundle["scaler"]
    model = bundle["model"]
    features = np.array(
        [[payload.temperature_c, payload.humidity_pct, payload.delta_temp, payload.runtime_pct, payload.door_open_sec]],
        dtype=np.float32,
    )
    scaled = scaler.transform(features)
    pred = int(model.predict(scaled)[0])
    prob = float(model.predict_proba(scaled)[0, 1]) if hasattr(model, "predict_proba") else float(pred)
    return {
        "is_anomaly": bool(pred == 1),
        "anomaly_probability": round(prob, 4),
        "algorithm": bundle["algorithm"],
        "disclaimer": "Anomaly score indicates drift for facility inspection, not certain hardware failure.",
    }
