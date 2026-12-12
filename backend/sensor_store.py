"""Separate SQLite store for sensor telemetry (sensor.db).

Kept apart from the triage database so reset_schema() there never wipes
sensor data and high-volume readings do not go through the Supabase client.
"""

from __future__ import annotations

import json
import os
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, Iterator

from sensor_rules import TRIAGE_LEVEL

_DEFAULT_PATH = Path(__file__).resolve().parent / "sensor.db"
_lock = threading.Lock()
_ready_for: str | None = None

# Seeded on first start; add more at runtime with POST /api/v1/sensor/metrics.
DEFAULT_METRICS = [
    ("temperature_c", "\u00b0C", "Temperature"),
    ("humidity_pct", "%", "Relative humidity"),
    ("pressure_pa", "Pa", "Differential pressure"),
    ("power_kw", "kW", "Power draw"),
    ("co2_ppm", "ppm", "CO2 concentration"),
    ("door_open", "bool", "Door open (1) or closed (0)"),
    ("occupancy", "count", "People count"),
]

_SCHEMA = """
CREATE TABLE IF NOT EXISTS sensor_assets (
    asset_id TEXT PRIMARY KEY,
    asset_type TEXT NOT NULL,
    name TEXT NOT NULL,
    location TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sensor_metrics (
    name TEXT PRIMARY KEY,
    unit TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS sensor_readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    asset_id TEXT NOT NULL REFERENCES sensor_assets(asset_id),
    metric TEXT NOT NULL,
    value REAL NOT NULL,
    ts TEXT NOT NULL,
    unit TEXT,
    device_id TEXT NOT NULL DEFAULT '',
    quality TEXT NOT NULL DEFAULT 'good',
    source_mode TEXT NOT NULL DEFAULT 'simulated'
);
CREATE INDEX IF NOT EXISTS idx_readings_asset_ts ON sensor_readings(asset_id, ts);
CREATE TABLE IF NOT EXISTS sensor_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    asset_id TEXT NOT NULL,
    metric TEXT NOT NULL,
    rule TEXT NOT NULL,
    severity TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    start_ts TEXT NOT NULL,
    end_ts TEXT,
    detected_ts TEXT NOT NULL,
    peak_value REAL,
    message TEXT NOT NULL,
    evidence TEXT NOT NULL DEFAULT '[]',
    verified_by TEXT,
    verified_at TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(asset_id, metric, rule, start_ts)
);
"""


def _db_path() -> str:
    return os.environ.get("SENSOR_DB_PATH", str(_DEFAULT_PATH))


def _migrate(conn: sqlite3.Connection) -> None:
    """Upgrade an older sensor.db in place, then enforce duplicate protection."""
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(sensor_readings)")}
    for name, ddl in (
        ("unit", "TEXT"),
        ("device_id", "TEXT NOT NULL DEFAULT ''"),
        ("quality", "TEXT NOT NULL DEFAULT 'good'"),
    ):
        if name not in cols:
            conn.execute(f"ALTER TABLE sensor_readings ADD COLUMN {name} {ddl}")
    alert_cols = {r["name"] for r in conn.execute("PRAGMA table_info(sensor_alerts)")}
    for name, ddl in (
        ("verified_by", "TEXT"),
        ("verified_at", "TEXT"),
        ("notes", "TEXT"),
    ):
        if name not in alert_cols:
            conn.execute(f"ALTER TABLE sensor_alerts ADD COLUMN {name} {ddl}")
    try:
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_reading "
            "ON sensor_readings(asset_id, metric, ts, device_id)"
        )
    except sqlite3.IntegrityError:
        pass  # old dev data already holds duplicates; delete sensor.db to enforce


@contextmanager
def _conn() -> Iterator[sqlite3.Connection]:
    global _ready_for
    path = _db_path()
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        with _lock:
            if _ready_for != path:
                conn.executescript(_SCHEMA)
                _migrate(conn)
                conn.executemany("INSERT OR IGNORE INTO sensor_metrics VALUES (?,?,?)", DEFAULT_METRICS)
                conn.commit()
                _ready_for = path
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def to_iso(dt: datetime | None) -> str:
    dt = dt or datetime.now(timezone.utc)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat()


# ---- assets -----------------------------------------------------------------

def create_asset(asset_id: str, asset_type: str, name: str, location: str) -> dict | None:
    """Insert an asset. Returns None if the id already exists."""
    created = to_iso(None)
    with _conn() as c:
        try:
            c.execute("INSERT INTO sensor_assets VALUES (?,?,?,?,?)",
                      (asset_id, asset_type, name, location, created))
        except sqlite3.IntegrityError:
            return None
    return {"asset_id": asset_id, "asset_type": asset_type, "name": name,
            "location": location, "created_at": created}


def list_assets() -> list[dict]:
    with _conn() as c:
        return [dict(r) for r in c.execute("SELECT * FROM sensor_assets ORDER BY asset_id")]


def list_asset_statuses() -> list[dict]:
    """Return each registered asset with its latest reading(s), open alert count, and status."""
    with _conn() as c:
        assets = [dict(r) for r in c.execute("SELECT * FROM sensor_assets ORDER BY asset_id")]
        reading_rows = [
            dict(r)
            for r in c.execute(
                "SELECT asset_id, metric, value, ts, unit, quality "
                "FROM sensor_readings WHERE quality != 'missing' ORDER BY ts ASC, id ASC"
            )
        ]
        open_rows = [
            dict(r)
            for r in c.execute(
                "SELECT asset_id, severity FROM sensor_alerts WHERE status = 'open'"
            )
        ]

    latest_by_asset_metric: dict[str, dict[str, dict]] = {}
    latest_overall: dict[str, dict] = {}
    for r in reading_rows:
        aid = r["asset_id"]
        item = {
            "metric": r["metric"],
            "value": r["value"],
            "ts": r["ts"],
            "unit": r["unit"],
            "quality": r["quality"],
        }
        latest_by_asset_metric.setdefault(aid, {})[r["metric"]] = item
        latest_overall[aid] = item

    open_counts: dict[str, int] = {}
    has_critical: set[str] = set()
    for a in open_rows:
        aid = a["asset_id"]
        open_counts[aid] = open_counts.get(aid, 0) + 1
        if a["severity"] == "CRITICAL":
            has_critical.add(aid)

    out = []
    for a in assets:
        aid = a["asset_id"]
        n_open = open_counts.get(aid, 0)
        latest = latest_overall.get(aid)
        if latest is None:
            status = "NO_DATA"
        elif aid in has_critical:
            status = "CRITICAL"
        elif n_open > 0:
            status = "WARNING"
        else:
            status = "OK"
        out.append(
            {
                "asset_id": aid,
                "asset_type": a["asset_type"],
                "name": a["name"],
                "location": a["location"],
                "status": status,
                "open_alerts": n_open,
                "latest_reading": latest,
                "latest_readings": latest_by_asset_metric.get(aid, {}),
            }
        )
    return out


def unknown_assets(ids: set[str]) -> list[str]:
    with _conn() as c:
        known = {r[0] for r in c.execute("SELECT asset_id FROM sensor_assets")}
    return sorted(ids - known)


# ---- metrics ----------------------------------------------------------------

def list_metrics() -> list[dict]:
    with _conn() as c:
        return [dict(r) for r in c.execute("SELECT name, unit, description FROM sensor_metrics ORDER BY name")]


def create_metric(name: str, unit: str, description: str) -> dict | None:
    with _conn() as c:
        try:
            c.execute("INSERT INTO sensor_metrics VALUES (?,?,?)", (name, unit, description))
        except sqlite3.IntegrityError:
            return None
    return {"name": name, "unit": unit, "description": description}


def unknown_metrics(names: set[str]) -> list[str]:
    with _conn() as c:
        known = {r[0] for r in c.execute("SELECT name FROM sensor_metrics")}
    return sorted(names - known)


# ---- readings ---------------------------------------------------------------

def insert_readings(rows: list[dict]) -> tuple[int, int]:
    """Insert readings atomically, skipping duplicates.

    A duplicate is the same (asset_id, metric, ts, device_id), e.g. a device
    resending after a network drop. Returns (inserted, duplicates).
    """
    with _conn() as c:
        units = {r["name"]: r["unit"] for r in c.execute("SELECT name, unit FROM sensor_metrics")}
        data = [
            (r["asset_id"], r["metric"], r["value"], to_iso(r.get("ts")),
             r.get("unit") or units.get(r["metric"]), r.get("device_id") or "",
             r.get("quality", "good"), r["source_mode"])
            for r in rows
        ]
        before = c.total_changes
        c.executemany(
            "INSERT OR IGNORE INTO sensor_readings "
            "(asset_id, metric, value, ts, unit, device_id, quality, source_mode) "
            "VALUES (?,?,?,?,?,?,?,?)",
            data,
        )
        inserted = c.total_changes - before
    return inserted, len(data) - inserted


def get_readings(asset_id: str, metric: str | None, since: str | None, limit: int) -> list[dict]:
    sql = ("SELECT asset_id, metric, value, ts, unit, device_id, quality, source_mode "
           "FROM sensor_readings WHERE asset_id=?")
    args: list = [asset_id]
    if metric:
        sql += " AND metric=?"
        args.append(metric)
    if since:
        sql += " AND ts>=?"
        args.append(since)
    sql += " ORDER BY ts DESC LIMIT ?"
    args.append(limit)
    with _conn() as c:
        rows = [dict(r) for r in c.execute(sql, args)]
    for r in rows:
        r["device_id"] = r["device_id"] or None
    return rows


def asset_exists(asset_id: str) -> bool:
    return not unknown_assets({asset_id})


def counts() -> tuple[int, int]:
    with _conn() as c:
        a = c.execute("SELECT COUNT(*) FROM sensor_assets").fetchone()[0]
        r = c.execute("SELECT COUNT(*) FROM sensor_readings").fetchone()[0]
    return a, r


# ---- detection support ------------------------------------------------------

def fetch_series(hours: int | None = None):
    """Return (series, asset_types, now, n_readings) for the detectors.

    series: {(asset_id, metric): [(datetime, value), ...]} sorted by time, quality 'missing' excluded.
    now: the newest reading time (replayed or simulated data has no wall-clock 'now').
    hours: only look at the last N hours before `now`.
    """
    with _conn() as c:
        row = c.execute("SELECT MAX(ts) FROM sensor_readings").fetchone()
        if row[0] is None:
            return {}, {}, None, 0
        now = datetime.fromisoformat(row[0])
        sql = "SELECT asset_id, metric, ts, value FROM sensor_readings WHERE quality != 'missing'"
        args: list = []
        if hours:
            sql += " AND ts >= ?"
            args.append(to_iso(now - timedelta(hours=hours)))
        sql += " ORDER BY asset_id, metric, ts"
        series: dict = {}
        n = 0
        for r in c.execute(sql, args):
            series.setdefault((r["asset_id"], r["metric"]), []).append((datetime.fromisoformat(r["ts"]), r["value"]))
            n += 1
        types = {r["asset_id"]: r["asset_type"] for r in c.execute("SELECT asset_id, asset_type FROM sensor_assets")}
    return series, types, now, n


def upsert_alerts(alerts: list[dict]) -> tuple[int, int]:
    """Insert new alerts; refresh end/peak/message of known ones. Status is never overwritten."""
    new = updated = 0
    created = to_iso(None)
    with _conn() as c:
        for a in alerts:
            row = c.execute(
                "SELECT id FROM sensor_alerts WHERE asset_id=? AND metric=? AND rule=? AND start_ts=?",
                (a["asset_id"], a["metric"], a["rule"], a["start_ts"])).fetchone()
            if row:
                c.execute("UPDATE sensor_alerts SET end_ts=?, peak_value=?, message=?, evidence=? WHERE id=?",
                          (a["end_ts"], a["peak_value"], a["message"], json.dumps(a["evidence"]), row["id"]))
                updated += 1
            else:
                c.execute(
                    "INSERT INTO sensor_alerts (asset_id, metric, rule, severity, start_ts, end_ts, detected_ts, "
                    "peak_value, message, evidence, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                    (a["asset_id"], a["metric"], a["rule"], a["severity"], a["start_ts"], a["end_ts"],
                     a["detected_ts"], a["peak_value"], a["message"], json.dumps(a["evidence"]), created))
                new += 1
    return new, updated


def _alert_row(row: sqlite3.Row) -> dict:
    d = dict(row)
    d["evidence"] = json.loads(d["evidence"])
    d["triage_level"] = TRIAGE_LEVEL.get(d["severity"], "YELLOW")
    return d


def list_alerts(asset_id: str | None, status: str | None, rule: str | None, limit: int) -> list[dict]:
    sql, args = "SELECT * FROM sensor_alerts WHERE 1=1", []
    for col, val in (("asset_id", asset_id), ("status", status), ("rule", rule)):
        if val:
            sql += f" AND {col}=?"
            args.append(val)
    sql += " ORDER BY detected_ts DESC LIMIT ?"
    args.append(limit)
    with _conn() as c:
        return [_alert_row(r) for r in c.execute(sql, args)]


def verify_alert(
    alert_id: int,
    status: str,
    staff_name: str,
    notes: str | None,
    verified_at: str | None = None,
    on_verified: Callable[[dict], None] | None = None,
) -> tuple[str, dict | str | None]:
    """Atomically transition an open alert to approved/dismissed.

    Returns ("ok", alert_dict), ("not_found", None), or ("conflict", current_status).
    If on_verified raises, _conn() rolls back the SQLite transaction.
    """
    ts = verified_at or to_iso(None)
    with _conn() as c:
        cur = c.execute(
            "UPDATE sensor_alerts SET status=?, verified_by=?, verified_at=?, notes=? "
            "WHERE id=? AND status='open'",
            (status, staff_name, ts, notes, alert_id),
        )
        if cur.rowcount == 0:
            row = c.execute("SELECT status FROM sensor_alerts WHERE id=?", (alert_id,)).fetchone()
            if row is None:
                return "not_found", None
            return "conflict", str(row["status"])
        updated = _alert_row(c.execute("SELECT * FROM sensor_alerts WHERE id=?", (alert_id,)).fetchone())
        if on_verified is not None:
            on_verified(updated)
    return "ok", updated


def query_window(hours: int) -> tuple[str, str]:
    """Return (since_iso, anchor_iso) anchored to latest stored reading/alert or UTC now."""
    with _conn() as c:
        r_ts = c.execute("SELECT MAX(ts) FROM sensor_readings").fetchone()[0]
        a_ts = c.execute("SELECT MAX(detected_ts) FROM sensor_alerts").fetchone()[0]
    anchor_str = max((t for t in (r_ts, a_ts) if t), default=None)
    anchor = datetime.fromisoformat(anchor_str) if anchor_str else datetime.now(timezone.utc)
    if anchor.tzinfo is None:
        anchor = anchor.replace(tzinfo=timezone.utc)
    since = anchor - timedelta(hours=hours)
    return to_iso(since), to_iso(anchor)


def query_readings_window(
    since_iso: str,
    asset_id: str | None = None,
    asset_type: str | None = None,
    metric: str | None = None,
    until_iso: str | None = None,
    until_exclusive: bool = False,
) -> list[dict]:
    sql = (
        "SELECT r.asset_id, a.asset_type, a.name AS asset_name, a.location, "
        "r.metric, r.value, r.ts, r.unit, r.quality, r.source_mode "
        "FROM sensor_readings r JOIN sensor_assets a ON a.asset_id = r.asset_id "
        "WHERE r.quality != 'missing' AND r.ts >= ?"
    )
    args: list = [since_iso]
    if until_iso:
        op = "<" if until_exclusive else "<="
        sql += f" AND r.ts {op} ?"
        args.append(until_iso)
    for col, val in (("r.asset_id", asset_id), ("a.asset_type", asset_type), ("r.metric", metric)):
        if val:
            sql += f" AND {col}=?"
            args.append(val)
    sql += " ORDER BY r.ts ASC"
    with _conn() as c:
        return [dict(r) for r in c.execute(sql, args)]


def query_alerts_window(
    since_iso: str | None = None,
    asset_id: str | None = None,
    asset_type: str | None = None,
    metric: str | None = None,
    status: str | None = None,
    limit: int = 200,
    until_iso: str | None = None,
    until_exclusive: bool = False,
) -> list[dict]:
    sql = (
        "SELECT al.*, a.asset_type FROM sensor_alerts al "
        "LEFT JOIN sensor_assets a ON a.asset_id = al.asset_id WHERE 1=1"
    )
    args: list = []
    if since_iso:
        sql += " AND al.detected_ts >= ?"
        args.append(since_iso)
    if until_iso:
        op = "<" if until_exclusive else "<="
        sql += f" AND al.detected_ts {op} ?"
        args.append(until_iso)
    for col, val in (
        ("al.asset_id", asset_id),
        ("a.asset_type", asset_type),
        ("al.metric", metric),
        ("al.status", status),
    ):
        if val:
            sql += f" AND {col}=?"
            args.append(val)
    sql += " ORDER BY al.detected_ts DESC LIMIT ?"
    args.append(limit)
    with _conn() as c:
        return [_alert_row(r) for r in c.execute(sql, args)]


def query_decisions_window(
    since_iso: str,
    until_iso: str,
    until_exclusive: bool = False,
    limit: int = 500,
) -> list[dict]:
    op = "<" if until_exclusive else "<="
    sql = (
        "SELECT * FROM sensor_alerts "
        "WHERE status IN ('approved', 'dismissed') AND verified_at IS NOT NULL "
        f"AND verified_at >= ? AND verified_at {op} ? "
        "ORDER BY verified_at DESC LIMIT ?"
    )
    with _conn() as c:
        return [_alert_row(r) for r in c.execute(sql, (since_iso, until_iso, limit))]
