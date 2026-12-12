"""Short-term per-user, per-session conversation memory for HOSPIQ AI Assistant."""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field
from typing import Any

MAX_TURNS_PER_SESSION = 12
SESSION_TTL_SECONDS = 3600


@dataclass
class ConversationTurn:
    role: str  # "user" | "assistant"
    content: str
    timestamp: float
    tools_used: list[str] = field(default_factory=list)
    sources: list[str] = field(default_factory=list)


@dataclass
class UserSessionContext:
    user_id: int
    user_role: str
    turns: list[ConversationTurn] = field(default_factory=list)
    last_intent: str | None = None
    last_date_scope: str | None = None
    updated_at: float = field(default_factory=time.time)


class ContextManager:
    """Thread-safe in-memory conversation store isolated by (user_id, session_key)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._sessions: dict[str, UserSessionContext] = {}

    def _make_key(self, user_id: int, user_role: str, session_id: str) -> str:
        # Including user_id and user_role guarantees zero cross-user or cross-role leakage
        return f"{user_id}:{user_role}:{session_id}"

    def _purge_expired(self) -> None:
        now = time.time()
        expired = [k for k, v in self._sessions.items() if now - v.updated_at > SESSION_TTL_SECONDS]
        for k in expired:
            self._sessions.pop(k, None)

    def get_context(self, user_id: int, user_role: str, session_id: str) -> UserSessionContext:
        key = self._make_key(user_id, user_role, session_id)
        with self._lock:
            self._purge_expired()
            ctx = self._sessions.get(key)
            if ctx is None:
                ctx = UserSessionContext(user_id=user_id, user_role=user_role)
                self._sessions[key] = ctx
            return ctx

    def append_turn(
        self,
        *,
        user_id: int,
        user_role: str,
        session_id: str,
        speaker: str,
        content: str,
        tools_used: list[str] | None = None,
        sources: list[str] | None = None,
        intent: str | None = None,
        date_scope: str | None = None,
    ) -> None:
        key = self._make_key(user_id, user_role, session_id)
        with self._lock:
            ctx = self._sessions.get(key)
            if ctx is None:
                ctx = UserSessionContext(user_id=user_id, user_role=user_role)
                self._sessions[key] = ctx
            ctx.turns.append(
                ConversationTurn(
                    role=speaker,
                    content=content,
                    timestamp=time.time(),
                    tools_used=tools_used or [],
                    sources=sources or [],
                )
            )
            if len(ctx.turns) > MAX_TURNS_PER_SESSION * 2:
                ctx.turns = ctx.turns[-(MAX_TURNS_PER_SESSION * 2) :]
            if intent:
                ctx.last_intent = intent
            if date_scope:
                ctx.last_date_scope = date_scope
            ctx.updated_at = time.time()

    def clear_session(self, user_id: int, user_role: str, session_id: str) -> None:
        key = self._make_key(user_id, user_role, session_id)
        with self._lock:
            self._sessions.pop(key, None)

    def get_history_payload(self, user_id: int, user_role: str, session_id: str) -> list[dict[str, Any]]:
        ctx = self.get_context(user_id, user_role, session_id)
        return [
            {
                "sender": t.role,
                "text": t.content,
                "tools_used": t.tools_used,
                "sources": t.sources,
            }
            for t in ctx.turns
        ]


context_manager = ContextManager()
