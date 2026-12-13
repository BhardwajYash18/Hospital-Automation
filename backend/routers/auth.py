"""Authentication Router (4 Roles: RECEPTIONIST, NURSE, DOCTOR, PATIENT)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from config import settings
from database import db_session, now_iso
from services.auth_service import (
    ALL_ROLES,
    ROLE_LABELS,
    ROLE_PERMISSIONS,
    create_access_token,
    get_current_user,
    record_security_audit,
    revoke_session,
    verify_password,
)

router = APIRouter(prefix="/api/v1/auth", tags=["Authentication"])


class LoginRequest(BaseModel):
    identifier: str = Field(..., min_length=2, max_length=120)
    password: str = Field(..., min_length=4, max_length=128)
    role: str | None = Field(default=None, description="Selected role card on login UI")
    remember_me: bool = False


class ForgotPasswordRequest(BaseModel):
    identifier: str = Field(..., min_length=2, max_length=120)
    role: str | None = None


@router.post("/login")
def login(payload: LoginRequest) -> dict[str, Any]:
    """Authenticate user and verify database role matches requested login role."""
    ident = payload.identifier.strip().lower()
    if payload.role is not None and payload.role not in ALL_ROLES:
        raise HTTPException(status_code=400, detail="Invalid role selection.")

    with db_session() as conn:
        row = conn.execute(
            """
            SELECT u.*, d.name AS department_name
            FROM users u
            LEFT JOIN departments d ON d.id = u.department_id
            WHERE lower(u.username) = ? OR lower(u.email) = ?
            """,
            (ident, ident),
        ).fetchone()

    if row is None or not verify_password(payload.password, row["password_hash"]):
        record_security_audit(ident, "LOGIN_FAILED", "auth", "Invalid credentials")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "error": {
                    "code": "INVALID_CREDENTIALS",
                    "message": "Invalid username/email or password.",
                    "details": {},
                }
            },
        )

    if payload.role is not None and row["role"] != payload.role:
        record_security_audit(
            row["username"],
            "LOGIN_ROLE_MISMATCH",
            f"user:{row['id']}",
            f"Requested={payload.role}, Actual={row['role']}",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "error": {
                    "code": "ROLE_MISMATCH",
                    "message": f"Account is not registered under the {ROLE_LABELS.get(payload.role, payload.role)} role.",
                    "details": {},
                }
            },
        )

    if not bool(row["is_active"]):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "error": {
                    "code": "ACCOUNT_DISABLED",
                    "message": "Account is disabled.",
                    "details": {},
                }
            },
        )

    with db_session() as conn:
        conn.execute("UPDATE users SET last_login_at = ? WHERE id = ?", (now_iso(), row["id"]))

    token, expires_in, _ = create_access_token(
        user_id=int(row["id"]),
        username=row["username"],
        role=row["role"],
        full_name=row["full_name"],
        remember_me=payload.remember_me,
    )
    record_security_audit(row["full_name"], "LOGIN_SUCCESS", f"user:{row['id']}", f"Role={row['role']}")

    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_in": expires_in,
        "user": {
            "id": int(row["id"]),
            "username": row["username"],
            "email": row["email"],
            "full_name": row["full_name"],
            "role": row["role"],
            "role_label": ROLE_LABELS.get(row["role"], row["role"]),
            "department_id": row["department_id"],
            "department_name": row["department_name"],
            "permissions": ROLE_PERMISSIONS.get(row["role"], []),
        },
    }


@router.post("/refresh")
def refresh_session(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Issue a fresh access token and revoke the previous session jti."""
    revoke_session(current_user.get("jti", ""))
    token, expires_in, _ = create_access_token(
        user_id=int(current_user["id"]),
        username=current_user["username"],
        role=current_user["role"],
        full_name=current_user["full_name"],
        remember_me=False,
    )
    return {"access_token": token, "token_type": "bearer", "expires_in": expires_in}


@router.post("/logout")
def logout(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Revoke current session and log security audit."""
    revoke_session(current_user.get("jti", ""))
    record_security_audit(current_user["full_name"], "LOGOUT", f"user:{current_user['id']}", f"Role={current_user['role']}")
    return {"status": "logged_out"}


@router.get("/me")
def get_me(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {k: v for k, v in current_user.items() if k != "jti"}


@router.post("/forgot-password")
def forgot_password(payload: ForgotPasswordRequest) -> dict[str, Any]:
    ident = payload.identifier.strip()
    record_security_audit(ident, "PASSWORD_RESET_REQUESTED", "auth", f"role={payload.role or 'unspecified'}")
    return {
        "status": "requested",
        "message": "Password reset request has been logged for hospital IT administration.",
    }


@router.get("/demo-config")
def get_demo_config() -> dict[str, Any]:
    """Return demo mode status and preconfigured synthetic demo accounts when DEMO_MODE=true."""
    if not settings.demo_mode:
        return {"demo_mode": False, "accounts": []}
    from services.seed_data import DEFAULT_DEMO_PASSWORD

    return {
        "demo_mode": True,
        "accounts": [
            {
                "role": "SUPER_ADMIN",
                "role_label": "Super Admin",
                "description": "Full system oversight, audit logs, ML models & user management",
                "username": "superadmin",
                "password": DEFAULT_DEMO_PASSWORD,
            },
            {
                "role": "RECEPTIONIST",
                "role_label": "Receptionist",
                "description": "Patient registration, slots, video/sensors & pharmacy",
                "username": "reception",
                "password": DEFAULT_DEMO_PASSWORD,
            },
            {
                "role": "NURSE",
                "role_label": "Nurse",
                "description": "Voice & image clinical intake preparation",
                "username": "nurse.patel",
                "password": DEFAULT_DEMO_PASSWORD,
            },
            {
                "role": "DOCTOR",
                "role_label": "Doctor",
                "description": "Clinical triage HITL verification, voice & image review",
                "username": "dr.sharma",
                "password": DEFAULT_DEMO_PASSWORD,
            },
            {
                "role": "PATIENT",
                "role_label": "Patient",
                "description": "Book appointments, demo payments & view receipts",
                "username": "patient.demo",
                "password": DEFAULT_DEMO_PASSWORD,
            },
        ],
    }
