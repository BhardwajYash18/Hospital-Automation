"""Shared media upload validation, temporary storage, and audit logging helpers."""

from __future__ import annotations

import sqlite3
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from fastapi import HTTPException, UploadFile

from database import get_uploads_dir

AUDIO_MIME_TYPES = {
    "audio/wav",
    "audio/x-wav",
    "audio/mpeg",
    "audio/mp3",
    "audio/mp4",
    "audio/x-m4a",
    "audio/ogg",
    "audio/webm",
    "video/webm",
    "audio/aac",
    "audio/flac",
}
IMAGE_MIME_TYPES = {"image/jpeg", "image/jpg", "image/png", "image/webp"}
VIDEO_MIME_TYPES = {"video/mp4", "video/webm", "video/quicktime"}

AUDIO_EXT_MIME = {
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".ogg": "audio/ogg",
    ".webm": "audio/webm",
}
IMAGE_EXT_MIME = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}
VIDEO_EXT_MIME = {
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
}

MAX_AUDIO_BYTES = 15 * 1024 * 1024
MAX_IMAGE_BYTES = 10 * 1024 * 1024
MAX_VIDEO_BYTES = 30 * 1024 * 1024


def raise_api_error(
    status_code: int,
    code: str,
    message: str,
    field: str | None = None,
) -> None:
    """Raise an HTTPException with uniform JSON error structure."""
    details = {"field": field} if field else {}
    raise HTTPException(
        status_code=status_code,
        detail={"error": {"code": code, "message": message, "details": details}},
    )


def _infer_mime(upload: UploadFile, ext_map: dict[str, str]) -> str:
    content_type = (upload.content_type or "").split(";")[0].strip().lower()
    if content_type and content_type != "application/octet-stream":
        if content_type == "image/jpg":
            return "image/jpeg"
        if content_type == "audio/mp3":
            return "audio/mpeg"
        return content_type
    suffix = Path(upload.filename or "").suffix.lower()
    return ext_map.get(suffix, content_type)


def _validate_and_read_upload(
    upload: UploadFile,
    allowed_mimes: set[str],
    ext_map: dict[str, str],
    max_bytes: int,
    field_name: str,
) -> tuple[bytes, str, str]:
    mime_type = _infer_mime(upload, ext_map)
    if mime_type not in allowed_mimes:
        raise_api_error(
            400,
            "UNSUPPORTED_MEDIA_TYPE",
            f"Unsupported MIME type '{mime_type}' for {field_name}.",
            field=field_name,
        )
    if allowed_mimes is AUDIO_MIME_TYPES and mime_type == "video/webm":
        mime_type = "audio/webm"

    raw_bytes = upload.file.read(max_bytes + 1)
    if len(raw_bytes) == 0:
        raise_api_error(400, "EMPTY_FILE", f"Uploaded file '{field_name}' is empty.", field=field_name)
    if len(raw_bytes) > max_bytes:
        limit_mb = max_bytes // (1024 * 1024)
        raise_api_error(
            400,
            "FILE_TOO_LARGE",
            f"Uploaded file '{field_name}' exceeds {limit_mb} MB limit.",
            field=field_name,
        )
    safe_name = Path(upload.filename or f"{field_name}.bin").name
    return raw_bytes, mime_type, safe_name


@contextmanager
def resolve_media_input(
    *,
    upload: UploadFile | None,
    allowed_mimes: set[str],
    ext_map: dict[str, str],
    max_bytes: int,
    field_name: str,
    required: bool = True,
    persist: bool = False,
) -> Iterator[tuple[Path | None, str | None, str | None]]:
    """Validate uploaded media; optionally persist inside backend/uploads/."""
    if upload is None:
        if required:
            raise_api_error(
                400,
                "MEDIA_REQUIRED",
                f"Upload file '{field_name}' is required.",
                field=field_name,
            )
        yield None, None, None
        return

    raw_bytes, mime_type, safe_name = _validate_and_read_upload(
        upload, allowed_mimes, ext_map, max_bytes, field_name
    )
    stored_name = f"{uuid.uuid4().hex[:10]}_{safe_name}"
    dest_path = get_uploads_dir() / stored_name
    dest_path.write_bytes(raw_bytes)
    try:
        yield dest_path, mime_type, f"uploads/{stored_name}"
    finally:
        if not persist and dest_path.exists():
            try:
                dest_path.unlink()
            except OSError:
                pass


def generate_code(conn: sqlite3.Connection, table: str, prefix: str) -> str:
    """Generate sequential code like TRG-2026-0001 or PT-2026-0001."""
    row = conn.execute(f"SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM {table}").fetchone()
    next_id = int(row["next_id"]) if row else 1
    return f"{prefix}-2026-{next_id:04d}"


def record_audit_log(
    conn: sqlite3.Connection,
    *,
    staff_name: str,
    action: str,
    target_id: str,
    notes: str | None = None,
) -> int:
    """Insert an audit_logs entry for clinician actions and triage transitions."""
    cur = conn.execute(
        """
        INSERT INTO audit_logs (staff_name, action, target_id, notes)
        VALUES (?, ?, ?, ?)
        """,
        (staff_name, action, target_id, notes),
    )
    return int(cur.lastrowid)
