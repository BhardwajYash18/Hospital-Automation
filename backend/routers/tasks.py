"""Task & Human Approval Management router (/api/v1/tasks/*)."""

from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, Query

from auth import require_permission
from database import get_db
from schemas import (
    TaskCreateRequest,
    TaskItem,
    TasksListResponse,
    TaskVerifyRequest,
    UserInfo,
)
from services.media_utils import raise_api_error, record_audit_log

router = APIRouter(prefix="/api/v1/tasks", tags=["Task Management"])


def _row_to_task(r: sqlite3.Row) -> TaskItem:
    return TaskItem(
        id=r["id"],
        title=r["title"],
        description=r["description"],
        department=r["department"],
        assigned_role=r["assigned_role"],
        priority=r["priority"],
        approval_status=r["approval_status"],
        completion_status=r["completion_status"],
        source_event_id=r["source_event_id"],
        evidence_ref=r["evidence_ref"],
        created_at=r["created_at"],
    )


@router.get("", response_model=TasksListResponse)
def list_tasks(
    department: str | None = Query(default=None),
    approval_status: str | None = Query(default=None),
    completion_status: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    conn: sqlite3.Connection = Depends(get_db),
) -> TasksListResponse:
    """List operational draft and verified tasks."""
    clauses: list[str] = []
    params: list[object] = []
    if department:
        clauses.append("department LIKE ?")
        params.append(f"%{department}%")
    if approval_status:
        clauses.append("approval_status = ?")
        params.append(approval_status)
    if completion_status:
        clauses.append("completion_status = ?")
        params.append(completion_status)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    rows = conn.execute(
        f"""
        SELECT * FROM tasks
        {where_sql}
        ORDER BY CASE completion_status WHEN 'open' THEN 1 ELSE 2 END ASC,
                 CASE priority WHEN 'STAT' THEN 1 WHEN 'High' THEN 2 WHEN 'Medium' THEN 3 ELSE 4 END ASC,
                 id DESC
        LIMIT ?
        """,
        (*params, limit),
    ).fetchall()
    tasks = [_row_to_task(r) for r in rows]
    return TasksListResponse(tasks=tasks, total=len(tasks))


@router.post("", response_model=TaskItem)
def create_task(
    payload: TaskCreateRequest,
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(require_permission("tasks")),
) -> TaskItem:
    """Create a draft task in pending_review state and record audit log."""
    cur = conn.execute(
        """
        INSERT INTO tasks (
            title, description, department, assigned_role, priority,
            approval_status, completion_status, source_event_id, evidence_ref
        ) VALUES (?, ?, ?, ?, ?, 'pending_review', 'open', ?, ?)
        """,
        (
            payload.title,
            payload.description,
            payload.department,
            payload.assigned_role,
            payload.priority,
            payload.source_event_id,
            payload.evidence_ref,
        ),
    )
    task_id = int(cur.lastrowid)
    record_audit_log(
        conn,
        user_role=user.role,
        action="CREATE_TASK",
        target_type="task",
        target_id=str(task_id),
        notes=f"{payload.title} ({payload.department})",
    )
    conn.commit()
    row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
    return _row_to_task(row)


@router.patch("/{task_id}/verify", response_model=TaskItem)
def verify_task(
    task_id: int,
    payload: TaskVerifyRequest,
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(require_permission("verify")),
) -> TaskItem:
    """Human verification of a draft task (pending_review -> verified/rejected) + audit log."""
    row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
    if row is None:
        raise_api_error(404, "TASK_NOT_FOUND", f"Task id={task_id} not found.", field="task_id")

    conn.execute(
        "UPDATE tasks SET approval_status = ? WHERE id = ?",
        (payload.approval_status, task_id),
    )
    if payload.approval_status == "verified" and row["source_event_id"]:
        conn.execute(
            "UPDATE hospital_events SET verification_status = 'verified' WHERE id = ?",
            (row["source_event_id"],),
        )

    record_audit_log(
        conn,
        user_role=user.role,
        action="VERIFY_TASK",
        target_type="task",
        target_id=str(task_id),
        notes=f"Approval -> {payload.approval_status}. {payload.notes or ''}".strip(),
    )
    conn.commit()
    updated = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
    return _row_to_task(updated)


@router.patch("/{task_id}/complete", response_model=TaskItem)
def complete_task(
    task_id: int,
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(require_permission("tasks")),
) -> TaskItem:
    """Mark a task completed and record audit log."""
    row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
    if row is None:
        raise_api_error(404, "TASK_NOT_FOUND", f"Task id={task_id} not found.", field="task_id")

    conn.execute("UPDATE tasks SET completion_status = 'completed' WHERE id = ?", (task_id,))
    record_audit_log(
        conn,
        user_role=user.role,
        action="COMPLETE_TASK",
        target_type="task",
        target_id=str(task_id),
        notes=f"Completed task '{row['title']}'",
    )
    conn.commit()
    updated = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
    return _row_to_task(updated)
