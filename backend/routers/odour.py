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
