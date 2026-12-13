# HOSPIQ AI Assistant — Diagnostic Report

## 1. Reproduced Failure
- **Symptom**: Sending `"Summarize today's operational status"` returned `HTTP 500 Internal Server Error` (`Assistant request failed: Internal Server Error`), and `/api/v1/assistant/telemetry` displayed Gemini status as `Unknown`.
- **Reproduced Exception**:
  ```text
  File "backend/ai_assistant/tools.py", line 382, in tool_get_admin_operational_summary
    pending_triage = conn.execute(...)
  sqlite3.OperationalError: no such column: verification_status
  ```

## 2. Root Causes Identified
1. **Schema Column Mismatches in `backend/ai_assistant/tools.py`**:
   - `triage_events` uses column `status` (not `verification_status`).
   - `sensor_alerts` uses foreign key `sensor_id` (not `device_id`).
   - `sensor_devices` does not store `latest_value`; latest readings live in `sensor_readings`.
   - `payments` uses `paid_at` (not `created_at`).
   - `fetch_queue_rows()` returned nested structures incompatible with `.get()` in `tool_get_triage_queue`.
2. **Gemini Model Compatibility**:
   - `models/gemini-2.5-flash` returned `404 NOT_FOUND` on the configured API account; `client.models.list()` verified `gemini-3.1-flash-lite` as an active supported model.
3. **Missing Startup / Telemetry Health Probe**:
   - `telemetry.py` initialized `_llm_status["state"]` to `"Unknown"` until the first chat call, so the drawer displayed `Gemini: Unknown` on load.
4. **Unhandled Tool Exception Propagation**:
   - Uncaught `sqlite3.OperationalError` inside `try_tool()` propagated to FastAPI as an unhandled HTTP 500 instead of returning a graceful unavailable-data notice.

## 3. Resolution Applied
- Updated all SQL queries in `backend/ai_assistant/tools.py` to match `schema.sql` exactly.
- Configured `GEMINI_MODEL=gemini-3.1-flash-lite` in `backend/.env`, `backend/config.py`, and `.env.example`.
- Added `probe_gemini_connectivity()` in `backend/ai_assistant/provider.py` (invoked on FastAPI `lifespan` startup and `/api/v1/assistant/telemetry` with 5-minute caching).
- Wrapped tool execution in `try_tool()` with safe exception handling so database outages never leak raw tracebacks or return HTTP 500.
