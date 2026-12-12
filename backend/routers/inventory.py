"""Pharmacy & Stores Inventory Router (Receptionist Workspace)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from database import db_session, now_iso
from services.auth_service import record_security_audit, require_roles

router = APIRouter(prefix="/api/v1/inventory", tags=["Pharmacy & Stores Inventory"])


class ProductCreateRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=160)
    category: str = Field(..., min_length=2, max_length=80)
    sku_batch: str = Field(..., min_length=2, max_length=80)
    manufacturer: str = "Generic Pharma"
    supplier: str = "MedSupply Co."
    quantity: int = Field(..., ge=0)
    min_stock: int = Field(default=15, ge=0)
    purchase_price: float = Field(default=0.0, ge=0)
    selling_price: float = Field(default=0.0, ge=0)
    expiry_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    location: str = Field(..., min_length=2, max_length=120)


class ProductUpdateRequest(BaseModel):
    name: str | None = None
    min_stock: int | None = Field(default=None, ge=0)
    selling_price: float | None = Field(default=None, ge=0)
    location: str | None = None
    is_archived: bool | None = None


class StockMoveRequest(BaseModel):
    quantity: int = Field(..., gt=0)
    reason: str = Field(..., min_length=2, max_length=240)
    batch_number: str | None = None


def _compute_alerts(row: dict[str, Any]) -> list[str]:
    alerts: list[str] = []
    qty = int(row["quantity"])
    min_s = int(row["min_stock"])
    if qty == 0:
        alerts.append("OUT OF STOCK")
    elif qty <= min_s:
        alerts.append("LOW STOCK")

    today = datetime.now(timezone.utc).date()
    soon = today + timedelta(days=30)
    try:
        exp = datetime.strptime(str(row["expiry_date"]), "%Y-%m-%d").date()
        if exp < today:
            alerts.append("EXPIRED")
        elif exp <= soon:
            alerts.append("EXPIRING SOON")
    except Exception:
        pass
    return alerts


@router.get("")
def list_inventory(
    q: str = Query(default="", max_length=100),
    category: str | None = None,
    include_archived: bool = False,
    _: dict[str, Any] = Depends(require_roles("RECEPTIONIST", "SUPER_ADMIN")),
) -> list[dict[str, Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    if not include_archived:
        clauses.append("is_archived = 0")
    if q.strip():
        clauses.append("(name LIKE ? OR product_code LIKE ? OR sku_batch LIKE ?)")
        term = f"%{q.strip()}%"
        params.extend([term, term, term])
    if category:
        clauses.append("category = ?")
        params.append(category)
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with db_session() as conn:
        rows = conn.execute(f"SELECT * FROM inventory_products {where_sql} ORDER BY id ASC", tuple(params)).fetchall()
    return [{**dict(r), "is_archived": bool(r["is_archived"]), "alerts": _compute_alerts(dict(r))} for r in rows]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_product(
    payload: ProductCreateRequest,
    current_user: dict[str, Any] = Depends(require_roles("RECEPTIONIST", "SUPER_ADMIN")),
) -> dict[str, Any]:
    with db_session() as conn:
        last = conn.execute("SELECT COALESCE(MAX(id), 0) AS m FROM inventory_products").fetchone()["m"]
        code = f"MED-{int(last) + 1:03d}"
        cur = conn.execute(
            """
            INSERT INTO inventory_products (
                product_code, name, category, sku_batch, manufacturer, supplier,
                quantity, min_stock, purchase_price, selling_price, expiry_date, location
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                code, payload.name, payload.category, payload.sku_batch, payload.manufacturer,
                payload.supplier, payload.quantity, payload.min_stock, payload.purchase_price,
                payload.selling_price, payload.expiry_date, payload.location,
            ),
        )
        pid = cur.lastrowid
        conn.execute(
            "INSERT INTO inventory_movements (product_id, action, quantity_delta, actor_name, reason) VALUES (?, 'STOCK_IN', ?, ?, 'Initial stock entry')",
            (pid, payload.quantity, current_user["username"]),
        )
        row = conn.execute("SELECT * FROM inventory_products WHERE id = ?", (pid,)).fetchone()
    record_security_audit(current_user["full_name"], "INVENTORY_PRODUCT_ADDED", code, payload.name)
    return {**dict(row), "is_archived": bool(row["is_archived"]), "alerts": _compute_alerts(dict(row))}


@router.patch("/{product_id}")
def update_product(
    product_id: int,
    payload: ProductUpdateRequest,
    current_user: dict[str, Any] = Depends(require_roles("RECEPTIONIST", "SUPER_ADMIN")),
) -> dict[str, Any]:
    with db_session() as conn:
        row = conn.execute("SELECT * FROM inventory_products WHERE id = ?", (product_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Product not found")
        arch = (1 if payload.is_archived else 0) if payload.is_archived is not None else row["is_archived"]
        conn.execute(
            """
            UPDATE inventory_products
            SET name = COALESCE(?, name),
                min_stock = COALESCE(?, min_stock),
                selling_price = COALESCE(?, selling_price),
                location = COALESCE(?, location),
                is_archived = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (payload.name, payload.min_stock, payload.selling_price, payload.location, arch, now_iso(), product_id),
        )
        updated = conn.execute("SELECT * FROM inventory_products WHERE id = ?", (product_id,)).fetchone()
    record_security_audit(current_user["full_name"], "INVENTORY_UPDATED", row["product_code"], "")
    return {**dict(updated), "is_archived": bool(updated["is_archived"]), "alerts": _compute_alerts(dict(updated))}


@router.post("/{product_id}/stock-in")
def stock_in(
    product_id: int,
    payload: StockMoveRequest,
    current_user: dict[str, Any] = Depends(require_roles("RECEPTIONIST", "SUPER_ADMIN")),
) -> dict[str, Any]:
    with db_session() as conn:
        row = conn.execute("SELECT * FROM inventory_products WHERE id = ?", (product_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Product not found")
        new_qty = int(row["quantity"]) + payload.quantity
        conn.execute(
            "UPDATE inventory_products SET quantity = ?, updated_at = ? WHERE id = ?",
            (new_qty, now_iso(), product_id),
        )
        conn.execute(
            "INSERT INTO inventory_movements (product_id, action, quantity_delta, actor_name, reason) VALUES (?, 'STOCK_IN', ?, ?, ?)",
            (product_id, payload.quantity, current_user["username"], payload.reason),
        )
        updated = conn.execute("SELECT * FROM inventory_products WHERE id = ?", (product_id,)).fetchone()
    record_security_audit(current_user["full_name"], "INVENTORY_STOCK_IN", row["product_code"], f"+{payload.quantity}")
    return {**dict(updated), "alerts": _compute_alerts(dict(updated))}


@router.post("/{product_id}/stock-out")
def stock_out(
    product_id: int,
    payload: StockMoveRequest,
    current_user: dict[str, Any] = Depends(require_roles("RECEPTIONIST", "SUPER_ADMIN")),
) -> dict[str, Any]:
    """Issue stock; strictly blocks negative stock and issuing EXPIRED products."""
    with db_session() as conn:
        row = conn.execute("SELECT * FROM inventory_products WHERE id = ?", (product_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Product not found")

        alerts = _compute_alerts(dict(row))
        if "EXPIRED" in alerts:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={
                    "error": {
                        "code": "EXPIRED_PRODUCT_BLOCKED",
                        "message": f"Cannot issue expired product {row['product_code']} (expired {row['expiry_date']}).",
                        "details": {},
                    }
                },
            )
        if int(row["quantity"]) < payload.quantity:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={
                    "error": {
                        "code": "INSUFFICIENT_STOCK",
                        "message": f"Requested {payload.quantity} units, but only {row['quantity']} available.",
                        "details": {},
                    }
                },
            )

        new_qty = int(row["quantity"]) - payload.quantity
        conn.execute(
            "UPDATE inventory_products SET quantity = ?, updated_at = ? WHERE id = ?",
            (new_qty, now_iso(), product_id),
        )
        conn.execute(
            "INSERT INTO inventory_movements (product_id, action, quantity_delta, actor_name, reason) VALUES (?, 'STOCK_OUT', ?, ?, ?)",
            (product_id, -payload.quantity, current_user["username"], payload.reason),
        )
        updated = conn.execute("SELECT * FROM inventory_products WHERE id = ?", (product_id,)).fetchone()
    record_security_audit(current_user["full_name"], "INVENTORY_STOCK_OUT", row["product_code"], f"-{payload.quantity}")
    return {**dict(updated), "alerts": _compute_alerts(dict(updated))}


@router.get("/alerts")
def inventory_alerts(_: dict[str, Any] = Depends(require_roles("RECEPTIONIST", "SUPER_ADMIN"))) -> list[dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM inventory_products WHERE is_archived = 0").fetchall()
    flagged = []
    for r in rows:
        d = dict(r)
        al = _compute_alerts(d)
        if al:
            flagged.append({**d, "alerts": al})
    return flagged


@router.get("/movements")
def inventory_movements(_: dict[str, Any] = Depends(require_roles("RECEPTIONIST", "SUPER_ADMIN"))) -> list[dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT m.*, p.product_code, p.name AS product_name
            FROM inventory_movements m
            JOIN inventory_products p ON p.id = m.product_id
            ORDER BY m.id DESC LIMIT 100
            """
        ).fetchall()
    return [dict(r) for r in rows]
