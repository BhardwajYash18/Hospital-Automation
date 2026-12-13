"""Authentication, PBKDF2 password hashing, HS256 JWT tokens, and 4-Role RBAC."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from config import settings
from database import db_session, now_iso

ALL_ROLES = ("SUPER_ADMIN", "RECEPTIONIST", "NURSE", "DOCTOR", "PATIENT")

ROLE_LABELS: dict[str, str] = {
    "SUPER_ADMIN": "Super Administrator",
    "RECEPTIONIST": "Receptionist",
    "NURSE": "Nurse",
    "DOCTOR": "Doctor",
    "PATIENT": "Patient",
}

ROLE_PERMISSIONS: dict[str, list[str]] = {
    "SUPER_ADMIN": [
        "admin:overview",
        "admin:users",
        "admin:ml_audit",
        "patients:manage",
        "appointments:manage",
        "payments:manage",
        "inventory:manage",
        "triage:prepare",
        "triage:verify",
        "voice:use",
        "image:use",
        "video:use",
        "sensors:use",
    ],
    "RECEPTIONIST": [
        "patients:manage",
        "appointments:manage",
        "payments:manage",
        "inventory:manage",
        "image:use",
        "video:use",
        "sensors:use",
    ],
    "NURSE": [
        "triage:prepare",
        "voice:use",
        "image:use",
    ],
    "DOCTOR": [
        "patients:view",
        "appointments:view",
        "triage:prepare",
        "triage:verify",
        "voice:use",
        "image:use",
        "audit:view",
    ],
    "PATIENT": [
        "self:profile",
        "self:appointments",
        "self:payments",
    ],
}

_bearer_scheme = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    """Hash password with PBKDF2-HMAC-SHA256 and a random 16-byte salt."""
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return f"pbkdf2_sha256$120000${salt}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Constant-time verification against a stored PBKDF2 hash."""
    try:
        scheme, iters_s, salt, digest_hex = stored_hash.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iters = int(iters_s)
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), iters)
        return hmac.compare_digest(dk.hex(), digest_hex)
    except Exception:
        return False


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


def create_access_token(
    *,
    user_id: int,
    username: str,
    role: str,
    full_name: str,
    remember_me: bool = False,
) -> tuple[str, int, str]:
    """Generate an HS256 JWT token, record session jti, and return (token, expires_in, jti)."""
    ttl_minutes = settings.jwt_expire_minutes * (7 if remember_me else 1)
    ttl_seconds = ttl_minutes * 60
    now_ts = int(time.time())
    jti = secrets.token_hex(16)
    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "sub": str(user_id),
        "jti": jti,
        "username": username,
        "role": role,
        "full_name": full_name,
        "iat": now_ts,
        "exp": now_ts + ttl_seconds,
    }
    signing_input = (
        f"{_b64url_encode(json.dumps(header, separators=(',', ':')).encode('utf-8'))}."
        f"{_b64url_encode(json.dumps(payload, separators=(',', ':')).encode('utf-8'))}"
    )
    sig = hmac.new(
        settings.jwt_secret_key.encode("utf-8"),
        signing_input.encode("ascii"),
        hashlib.sha256,
    ).digest()

    exp_iso = (datetime.now(timezone.utc) + timedelta(seconds=ttl_seconds)).strftime("%Y-%m-%dT%H:%M:%SZ")
    with db_session() as conn:
        conn.execute(
            "INSERT INTO user_sessions (user_id, token_jti, expires_at, revoked) VALUES (?, ?, ?, 0)",
            (user_id, jti, exp_iso),
        )

    return f"{signing_input}.{_b64url_encode(sig)}", ttl_seconds, jti


def decode_access_token(token: str) -> dict[str, Any]:
    """Validate HS256 JWT signature and expiration."""
    try:
        parts = token.split(".")
        if len(parts) != 3:
            raise ValueError("Malformed token")
        signing_input = f"{parts[0]}.{parts[1]}"
        expected_sig = hmac.new(
            settings.jwt_secret_key.encode("utf-8"),
            signing_input.encode("ascii"),
            hashlib.sha256,
        ).digest()
        actual_sig = _b64url_decode(parts[2])
        if not hmac.compare_digest(expected_sig, actual_sig):
            raise ValueError("Invalid token signature")
        payload = json.loads(_b64url_decode(parts[1]).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            raise ValueError("Session expired")
        return payload
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError("Invalid authentication token") from exc


def revoke_session(jti: str) -> None:
    if not jti:
        return
    with db_session() as conn:
        conn.execute("UPDATE user_sessions SET revoked = 1 WHERE token_jti = ?", (jti,))


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
) -> dict[str, Any]:
    """FastAPI dependency: verify Bearer JWT, session revocation, and load user."""
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "error": {
                    "code": "UNAUTHORIZED",
                    "message": "Authentication required. Please sign in to HOSPIQ AI.",
                    "details": {},
                }
            },
        )
    try:
        payload = decode_access_token(credentials.credentials)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "error": {
                    "code": "INVALID_TOKEN",
                    "message": str(exc),
                    "details": {},
                }
            },
        ) from exc

    user_id = int(payload["sub"])
    jti = str(payload.get("jti", ""))
    with db_session() as conn:
        if jti:
            sess = conn.execute(
                "SELECT revoked FROM user_sessions WHERE token_jti = ?",
                (jti,),
            ).fetchone()
            if sess is not None and bool(sess["revoked"]):
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail={
                        "error": {
                            "code": "SESSION_REVOKED",
                            "message": "Session has been logged out. Please sign in again.",
                            "details": {},
                        }
                    },
                )
        row = conn.execute(
            """
            SELECT u.id, u.username, u.email, u.full_name, u.role, u.department_id,
                   u.is_active, u.last_login_at, d.name AS department_name
            FROM users u
            LEFT JOIN departments d ON d.id = u.department_id
            WHERE u.id = ?
            """,
            (user_id,),
        ).fetchone()

    if row is None or not bool(row["is_active"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "error": {
                    "code": "ACCOUNT_INACTIVE",
                    "message": "User account is disabled or does not exist.",
                    "details": {},
                }
            },
        )

    user_dict = dict(row)
    user_dict["jti"] = jti
    user_dict["role_label"] = ROLE_LABELS.get(user_dict["role"], user_dict["role"])
    user_dict["permissions"] = ROLE_PERMISSIONS.get(user_dict["role"], [])
    return user_dict


def require_roles(*allowed_roles: str):
    """FastAPI dependency factory enforcing RBAC on backend endpoints."""

    def _checker(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
        if current_user["role"] not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={
                    "error": {
                        "code": "FORBIDDEN",
                        "message": f"Role '{current_user['role']}' is not authorized for this operation.",
                        "details": {"required_roles": list(allowed_roles)},
                    }
                },
            )
        return current_user

    return _checker


def record_security_audit(staff_name: str, action: str, target_id: str, notes: str = "") -> None:
    """Persist security and operational audit log entries."""
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO audit_logs (staff_name, action, target_id, notes, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (staff_name, action, target_id, notes, now_iso()),
        )
