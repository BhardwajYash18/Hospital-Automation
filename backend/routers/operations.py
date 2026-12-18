"""Role Operations: Tasks/Handoffs, Lab Requests, Pharmacy Inventory, Maintenance Tickets."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from database import db_session, now_iso
from schemas import RoleKpisResponse
from services.auth_service import get_current_user, record_security_audit, require_roles
from services.kpi_service import build_role_kpis

router = APIRouter(prefix="/api/v1", tags=["Operations & Departments"])
kpi_router = APIRouter(prefix="/api/v1/operations", tags=["Operations KPIs"])

_ALLOWED_KPI_ROLES = ("DOCTOR", "NURSE", "PHARMACIST", "RECEPTIONIST", "ADMIN")


@kpi_router.get("/kpis", response_model=RoleKpisResponse)
def get_role_kpis(
    role: str | None = Query(default=None),
    current_user: dict[str, Any] = Depends(get_current_user),
) -> RoleKpisResponse:
    """Return live database-backed KPI metrics scoped to the caller's RBAC role."""
    caller_role = str(current_user.get("role", "")).upper()
    if caller_role == "PATIENT":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Role not authorized for operational KPIs.",
        )

    default_role = "ADMIN" if caller_role == "SUPER_ADMIN" else caller_role
    raw_target = (role or default_role).strip().upper()
    target_role = "ADMIN" if raw_target == "SUPER_ADMIN" else raw_target

    if target_role not in _ALLOWED_KPI_ROLES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported KPI role '{raw_target}'. Allowed: {', '.join(_ALLOWED_KPI_ROLES)}.",
        )

    if caller_role != "SUPER_ADMIN":
        allowed_for_caller = (
            {"RECEPTIONIST", "PHARMACIST"} if caller_role == "RECEPTIONIST" else {caller_role}
        )
        if target_role not in allowed_for_caller:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Role '{caller_role}' cannot query KPIs for '{target_role}'.",
            )

    return build_role_kpis(target_role)  # type: ignore[arg-type]


class TaskCreateRequest(BaseModel):
    title: str = Field(..., min_length=3, max_length=160)
    description: str = Field(default="", max_length=1000)
    department_name: str = Field(default="General Medicine", max_length=80)
    responsible_role: str = Field(default="NURSE", max_length=40)
    priority: str = Field(default="MEDIUM")
    due_at: str | None = None
    source_modality: str = Field(default="MANUAL", max_length=32)
    source_ref: str | None = None


class TaskStatusUpdate(BaseModel):
    status: str


class LabRequestCreate(BaseModel):
    patient_id: int | None = None
    patient_name: str = Field(..., min_length=2, max_length=120)
    test_name: str = Field(..., min_length=2, max_length=160)
    priority: str = "ROUTINE"
    notes: str = ""


class LabStatusUpdate(BaseModel):
    sample_status: str
    notes: str | None = None


class InventoryCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=160)
    category: str = Field(..., min_length=2, max_length=80)
    quantity: int = Field(..., ge=0)
    unit: str = "units"
    min_stock: int = Field(default=10, ge=0)
    expiry_date: str | None = None
    location: str = Field(..., min_length=2, max_length=120)


class InventoryAdjustRequest(BaseModel):
    delta: int
    reason: str = Field(default="Manual stock movement", max_length=240)


class MaintenanceCreate(BaseModel):
    equipment_name: str = Field(..., min_length=2, max_length=160)
    location_name: str = Field(..., min_length=2, max_length=120)
    department_name: str = Field(default="General Medicine", max_length=80)
    issue_summary: str = Field(..., min_length=4, max_length=600)
    priority: str = "MEDIUM"
    sensor_ref: str | None = None


class MaintenanceStatusUpdate(BaseModel):
    status: str


# ---------------------------------------------------------------------------
# Operational Tasks & Handoffs
# ---------------------------------------------------------------------------
@router.get("/tasks")
def list_tasks(current_user: dict[str, Any] = Depends(get_current_user)) -> list[dict[str, Any]]:
    with db_session() as conn:
        if current_user["role"] in ("SUPER_ADMIN", "HOSPITAL_ADMIN"):
            rows = conn.execute("SELECT * FROM operational_tasks ORDER BY id DESC LIMIT 100").fetchall()
        else:
            rows = conn.execute(
                """
                SELECT * FROM operational_tasks
                WHERE responsible_role = ? OR assigned_to = ?
                ORDER BY id DESC LIMIT 100
                """,
                (current_user["role"], current_user["username"]),
            ).fetchall()
    return [dict(r) for r in rows]


@router.post("/tasks", status_code=status.HTTP_201_CREATED)
def create_task(
    payload: TaskCreateRequest,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    with db_session() as conn:
        last = conn.execute("SELECT COALESCE(MAX(id), 100) AS m FROM operational_tasks").fetchone()["m"]
        code = f"TSK-{int(last) + 101}"
        cur = conn.execute(
            """
            INSERT INTO operational_tasks (
                task_code, title, description, department_name, responsible_role,
                priority, status, due_at, source_modality, source_ref, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?)
            """,
            (
                code,
                payload.title,
                payload.description,
                payload.department_name,
                payload.responsible_role,
                payload.priority,
                payload.due_at,
                payload.source_modality,
                payload.source_ref,
                current_user["username"],
            ),
        )
        row = conn.execute("SELECT * FROM operational_tasks WHERE id = ?", (cur.lastrowid,)).fetchone()
    record_security_audit(current_user["full_name"], "TASK_CREATED", code, payload.title)
    return dict(row)


@router.patch("/tasks/{task_id}")
def update_task_status(
    task_id: int,
    payload: TaskStatusUpdate,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    if payload.status not in ("PENDING", "IN_PROGRESS", "COMPLETED", "ESCALATED"):
        raise HTTPException(status_code=400, detail="Invalid task status")
    with db_session() as conn:
        row = conn.execute("SELECT * FROM operational_tasks WHERE id = ?", (task_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Task not found")
        conn.execute(
            "UPDATE operational_tasks SET status = ?, updated_at = ? WHERE id = ?",
            (payload.status, now_iso(), task_id),
        )
        updated = conn.execute("SELECT * FROM operational_tasks WHERE id = ?", (task_id,)).fetchone()
    record_security_audit(current_user["full_name"], f"TASK_{payload.status}", row["task_code"], "")
    return dict(updated)


# ---------------------------------------------------------------------------
# Laboratory Requests
# ---------------------------------------------------------------------------
@router.get("/lab-requests")
def list_lab_requests(
    _: dict[str, Any] = Depends(
        require_roles("SUPER_ADMIN", "HOSPITAL_ADMIN", "DOCTOR", "NURSE", "LAB_STAFF")
    ),
) -> list[dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM lab_requests ORDER BY id DESC LIMIT 100").fetchall()
    return [dict(r) for r in rows]


@router.post("/lab-requests", status_code=status.HTTP_201_CREATED)
def create_lab_request(
    payload: LabRequestCreate,
    current_user: dict[str, Any] = Depends(require_roles("SUPER_ADMIN", "DOCTOR", "NURSE", "LAB_STAFF")),
) -> dict[str, Any]:
    with db_session() as conn:
        last = conn.execute("SELECT COALESCE(MAX(id), 300) AS m FROM lab_requests").fetchone()["m"]
        code = f"LAB-{int(last) + 301}"
        cur = conn.execute(
            """
            INSERT INTO lab_requests (request_code, patient_id, patient_name, doctor_name, test_name, priority, sample_status, notes)
            VALUES (?, ?, ?, ?, ?, ?, 'PENDING_COLLECTION', ?)
            """,
            (code, payload.patient_id, payload.patient_name, current_user["full_name"], payload.test_name, payload.priority, payload.notes),
        )
        row = conn.execute("SELECT * FROM lab_requests WHERE id = ?", (cur.lastrowid,)).fetchone()
    record_security_audit(current_user["full_name"], "LAB_REQUEST_CREATED", code, payload.test_name)
    return dict(row)


@router.patch("/lab-requests/{request_id}")
def update_lab_status(
    request_id: int,
    payload: LabStatusUpdate,
    current_user: dict[str, Any] = Depends(require_roles("SUPER_ADMIN", "LAB_STAFF")),
) -> dict[str, Any]:
    if payload.sample_status not in ("PENDING_COLLECTION", "COLLECTED", "IN_LAB", "COMPLETED"):
        raise HTTPException(status_code=400, detail="Invalid sample status")
    with db_session() as conn:
        row = conn.execute("SELECT * FROM lab_requests WHERE id = ?", (request_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Lab request not found")
        conn.execute(
            "UPDATE lab_requests SET sample_status = ?, notes = COALESCE(?, notes), updated_at = ? WHERE id = ?",
            (payload.sample_status, payload.notes, now_iso(), request_id),
        )
        updated = conn.execute("SELECT * FROM lab_requests WHERE id = ?", (request_id,)).fetchone()
    record_security_audit(current_user["full_name"], f"LAB_{payload.sample_status}", row["request_code"], "")
    return dict(updated)


# ---------------------------------------------------------------------------
# Pharmacy & Stores Inventory
# ---------------------------------------------------------------------------
@router.get("/inventory")
def list_inventory(
    _: dict[str, Any] = Depends(
        require_roles("SUPER_ADMIN", "HOSPITAL_ADMIN", "PHARMACY_STAFF", "NURSE", "LAB_STAFF")
    ),
) -> list[dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM inventory_items ORDER BY id ASC").fetchall()
    return [dict(r) for r in rows]


@router.post("/inventory", status_code=status.HTTP_201_CREATED)
def add_inventory_item(
    payload: InventoryCreate,
    current_user: dict[str, Any] = Depends(require_roles("SUPER_ADMIN", "PHARMACY_STAFF")),
) -> dict[str, Any]:
    with db_session() as conn:
        last = conn.execute("SELECT COALESCE(MAX(id), 0) AS m FROM inventory_items").fetchone()["m"]
        code = f"INV-{int(last) + 1:03d}"
        cur = conn.execute(
            """
            INSERT INTO inventory_items (item_code, name, category, quantity, unit, min_stock, expiry_date, location, last_verified_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (code, payload.name, payload.category, payload.quantity, payload.unit, payload.min_stock, payload.expiry_date, payload.location, now_iso()),
        )
        row = conn.execute("SELECT * FROM inventory_items WHERE id = ?", (cur.lastrowid,)).fetchone()
    record_security_audit(current_user["full_name"], "INVENTORY_ADDED", code, payload.name)
    return dict(row)


@router.patch("/inventory/{item_id}/adjust")
def adjust_inventory(
    item_id: int,
    payload: InventoryAdjustRequest,
    current_user: dict[str, Any] = Depends(require_roles("SUPER_ADMIN", "PHARMACY_STAFF")),
) -> dict[str, Any]:
    with db_session() as conn:
        row = conn.execute("SELECT * FROM inventory_items WHERE id = ?", (item_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Inventory item not found")
        new_qty = max(0, int(row["quantity"]) + payload.delta)
        conn.execute(
            "UPDATE inventory_items SET quantity = ?, last_verified_at = ?, updated_at = ? WHERE id = ?",
            (new_qty, now_iso(), now_iso(), item_id),
        )
        updated = conn.execute("SELECT * FROM inventory_items WHERE id = ?", (item_id,)).fetchone()
    record_security_audit(current_user["full_name"], "INVENTORY_ADJUSTED", row["item_code"], f"delta={payload.delta}: {payload.reason}")
    return dict(updated)


# ---------------------------------------------------------------------------
# Facility Maintenance Tickets
# ---------------------------------------------------------------------------
@router.get("/maintenance-tickets")
def list_maintenance_tickets(
    _: dict[str, Any] = Depends(
        require_roles("SUPER_ADMIN", "HOSPITAL_ADMIN", "FACILITY_STAFF", "PHARMACY_STAFF")
    ),
) -> list[dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM maintenance_tickets ORDER BY id DESC LIMIT 100").fetchall()
    return [dict(r) for r in rows]


@router.post("/maintenance-tickets", status_code=status.HTTP_201_CREATED)
def create_maintenance_ticket(
    payload: MaintenanceCreate,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    with db_session() as conn:
        last = conn.execute("SELECT COALESCE(MAX(id), 400) AS m FROM maintenance_tickets").fetchone()["m"]
        code = f"MNT-{int(last) + 401}"
        cur = conn.execute(
            """
            INSERT INTO maintenance_tickets (ticket_code, equipment_name, location_name, department_name, issue_summary, priority, status, assigned_to, sensor_ref, created_by)
            VALUES (?, ?, ?, ?, ?, ?, 'OPEN', 'facility', ?, ?)
            """,
            (code, payload.equipment_name, payload.location_name, payload.department_name, payload.issue_summary, payload.priority, payload.sensor_ref, current_user["username"]),
        )
        row = conn.execute("SELECT * FROM maintenance_tickets WHERE id = ?", (cur.lastrowid,)).fetchone()
    record_security_audit(current_user["full_name"], "MAINTENANCE_TICKET_CREATED", code, payload.equipment_name)
    return dict(row)


@router.patch("/maintenance-tickets/{ticket_id}")
def update_maintenance_status(
    ticket_id: int,
    payload: MaintenanceStatusUpdate,
    current_user: dict[str, Any] = Depends(require_roles("SUPER_ADMIN", "HOSPITAL_ADMIN", "FACILITY_STAFF")),
) -> dict[str, Any]:
    if payload.status not in ("OPEN", "IN_PROGRESS", "RESOLVED"):
        raise HTTPException(status_code=400, detail="Invalid ticket status")
    with db_session() as conn:
        row = conn.execute("SELECT * FROM maintenance_tickets WHERE id = ?", (ticket_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Ticket not found")
        conn.execute(
            "UPDATE maintenance_tickets SET status = ?, updated_at = ? WHERE id = ?",
            (payload.status, now_iso(), ticket_id),
        )
        updated = conn.execute("SELECT * FROM maintenance_tickets WHERE id = ?", (ticket_id,)).fetchone()
    record_security_audit(current_user["full_name"], f"MAINTENANCE_{payload.status}", row["ticket_code"], "")
    return dict(updated)
