from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import Optional
from services.odour_service import (
    get_odour_dashboard,
    query_odour_logs,
    simulate_odour_event,
    reset_odour_simulation,
)

router = APIRouter(prefix="/api/v1/odour", tags=["Odour & Air Quality Management"])


class OdourRequest(BaseModel):
    question: Optional[str] = None
    equipment_id: Optional[str] = "Mortuary_ColdRoom_01"
    api_key: Optional[str] = None


@router.post("/dashboard")
def odour_dashboard(req: OdourRequest):
    try:
        return get_odour_dashboard(req.api_key)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/qa")
def odour_qa(req: OdourRequest):
    if not req.question:
        raise HTTPException(status_code=400, detail="Question is required.")
    try:
        return query_odour_logs(req.question, req.api_key)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/simulate")
def odour_simulate(req: OdourRequest):
    try:
        return simulate_odour_event(req.equipment_id or "Mortuary_ColdRoom_01")
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/reset")
def odour_reset():
    try:
        return reset_odour_simulation()
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

from fastapi import UploadFile, File
import io, os, pandas as pd

@router.post("/upload-csv")
async def upload_odour_csv(file: UploadFile = File(...)):
    contents = await file.read()
    raw = pd.read_csv(io.BytesIO(contents))
    cols = {c.lower().strip(): c for c in raw.columns}

    def pick(candidates, default=None):
        for k in candidates:
            if k in cols:
                return raw[cols[k]]
        return default

    ts = pick(["timestamp", "date", "datetime", "time"])
    if ts is None:
        ts = pd.date_range(end="2026-12-12 12:00:00", periods=len(raw), freq="15min").strftime("%Y-%m-%d %H:%M:%S")

    h2s = pd.to_numeric(pick(["h2s_ppm", "h2s"], 0.03), errors="coerce").fillna(0.03)
    nh3 = pd.to_numeric(pick(["nh3_ppm", "nh3"], 1.1), errors="coerce").fillna(1.1)
    voc = pd.to_numeric(pick(["voc_ppb", "voc", "tvoc"], 150.0), errors="coerce").fillna(150.0)
    temp = pd.to_numeric(pick(["temperature_c", "temperature", "temp"], 20.0), errors="coerce").fillna(20.0)
    hum = pd.to_numeric(pick(["humidity_pct", "humidity", "rh"], 50.0), errors="coerce").fillna(50.0)

    df = pd.DataFrame({
        "timestamp": pd.to_datetime(ts, errors="coerce").fillna(pd.Timestamp("2026-12-12 12:00:00")).dt.strftime("%Y-%m-%d %H:%M:%S"),
        "equipment_id": pick(["equipment_id", "sensor_id", "room", "location"], "Uploaded_Sensor_Zone_01"),
        "zone": pick(["zone", "area", "department"], "Custom_Uploaded_Zone"),
        "temperature_c": temp.round(2),
        "humidity_pct": hum.round(1),
        "target_min_c": 2.0,
        "target_max_c": 22.0,
        "voc_ppb": voc.round(1),
        "h2s_ppm": h2s.round(3),
        "nh3_ppm": nh3.round(2),
    })

    df["odour_status"] = df.apply(
        lambda r: "ODOUR_ALERT" if (r["h2s_ppm"] > 0.5 or r["nh3_ppm"] > 5.0 or r["voc_ppb"] > 500)
        else ("ELEVATED" if (r["h2s_ppm"] > 0.25 or r["nh3_ppm"] > 3.0 or r["voc_ppb"] > 350) else "FRESH"),
        axis=1,
    )
    csv_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "processed_data", "odour_telemetry.csv")
    df.to_csv(csv_path, index=False)
    return {"status": "uploaded", "rows": len(df), "filename": file.filename}
