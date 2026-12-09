"""Role-Based Access Control (5 roles: Doctor, Nurse, Pharmacist, Receptionist, Admin)."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import sqlite3
from typing import Callable

from fastapi import APIRouter, Depends, Header

from config import settings
from database import get_db
from schemas import LoginRequest, LoginResponse, UserInfo
from services.media_utils import raise_api_error, record_audit_log

router = APIRouter(prefix="/api/v1/auth", tags=["Auth & RBAC"])

ROLE_PERMISSIONS: dict[str, list[str]] = {
    "Doctor": ["overview", "voice", "image", "tasks", "alerts", "assistant", "verify"],
    "Nurse": ["overview", "voice", "image", "tasks", "alerts", "assistant", "verify"],
    "Pharmacist": ["overview", "image", "voice", "correlations", "tasks", "alerts", "assistant", "verify"],
    "Receptionist": ["overview", "video", "voice", "image", "beds", "tasks", "alerts", "assistant", "verify"],
    "Admin": ["overview", "voice", "image", "video", "beds", "correlations", "tasks", "alerts", "assistant", "audit", "verify"],
}


def _sign_token(payload: dict[str, str]) -> str:
    body = base64.urlsafe_b64encode(json.dumps(payload).encode("utf-8")).decode("ascii")
    sig = hmac.new(settings.auth_secret.encode("utf-8"), body.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"hospiq.{body}.{sig}"


def _verify_token(token: str) -> dict[str, str] | None:
    parts = token.split(".")
    if len(parts) != 3 or parts[0] != "hospiq":
        return None
    _, body, sig = parts
    expected = hmac.new(settings.auth_secret.encode("utf-8"), body.encode("utf-8"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        return json.loads(base64.urlsafe_b64decode(body.encode("ascii")).decode("utf-8"))
    except Exception:
        return None


def _load_user_by_role(conn: sqlite3.Connection, role: str, username: str | None = None) -> UserInfo:
    if username:
        row = conn.execute(
            "SELECT * FROM users WHERE username = ? AND role = ? AND is_active = 1 LIMIT 1",
            (username.strip(), role),
        ).fetchone()
    else:
        row = conn.execute(
            "SELECT * FROM users WHERE role = ? AND is_active = 1 ORDER BY id ASC LIMIT 1",
            (role,),
        ).fetchone()

    if row is None:
        raise_api_error(404, "USER_NOT_FOUND", f"No active synthetic user for role '{role}'.")

    return UserInfo(
        id=row["id"],
        username=row["username"],
        full_name=row["full_name"],
        role=row["role"],
        department=row["department"],
        permissions=ROLE_PERMISSIONS.get(row["role"], []),
    )


def get_current_user(
    authorization: str | None = Header(default=None),
    x_hospiq_role: str | None = Header(default=None),
    conn: sqlite3.Connection = Depends(get_db),
) -> UserInfo:
    """Resolve current user via Bearer token or X-HOSPIQ-Role header (defaults to Admin)."""
    if authorization and authorization.lower().startswith("bearer "):
        claims = _verify_token(authorization[7:].strip())
        if claims is None:
            raise_api_error(401, "INVALID_TOKEN", "Invalid or expired HOSPIQ access token.")
        return _load_user_by_role(conn, claims["role"], claims.get("username"))

    if x_hospiq_role:
        role_clean = x_hospiq_role.strip()
        if role_clean not in ROLE_PERMISSIONS:
            raise_api_error(403, "INVALID_ROLE", f"Unknown role '{role_clean}'.")
        return _load_user_by_role(conn, role_clean)

    return _load_user_by_role(conn, "Admin")


def require_permission(permission: str) -> Callable[[UserInfo], UserInfo]:
    """Enforce role-based permission checks on protected routes."""

    def _checker(user: UserInfo = Depends(get_current_user)) -> UserInfo:
        if user.role != "Admin" and permission not in user.permissions:
            raise_api_error(
                403,
                "FORBIDDEN_ROLE",
                f"Role '{user.role}' does not have '{permission}' permission.",
            )
        return user

    return _checker


@router.post("/login", response_model=LoginResponse)
def login(
    payload: LoginRequest,
    conn: sqlite3.Connection = Depends(get_db),
) -> LoginResponse:
    """Switch/authenticate active role (Doctor, Nurse, Pharmacist, Receptionist, Admin)."""
    user = _load_user_by_role(conn, payload.role, payload.username)
    token = _sign_token({"username": user.username, "role": user.role})
    record_audit_log(
        conn,
        user_role=user.role,
        action="ROLE_LOGIN",
        target_type="user",
        target_id=str(user.id),
        notes=f"Switched active session to {user.role} ({user.full_name})",
    )
    conn.commit()
    return LoginResponse(access_token=token, user=user)


@router.get("/me", response_model=UserInfo)
def whoami(user: UserInfo = Depends(get_current_user)) -> UserInfo:
    return user
