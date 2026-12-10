-- ============================================================================
-- HOSPIQ AI — Applied-AI & Heuristic Triage System
-- SQLite Database Schema (Departments, Patients, Triage Events, Audit Logs)
-- ============================================================================

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS departments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL UNIQUE,
    capacity INTEGER NOT NULL CHECK (capacity > 0),
    occupied INTEGER NOT NULL DEFAULT 0 CHECK (occupied >= 0),
    surge_threshold_pct INTEGER NOT NULL DEFAULT 85 CHECK (surge_threshold_pct BETWEEN 50 AND 100),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS patients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_code TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    age INTEGER,
    sex TEXT,
    arrival_mode TEXT NOT NULL DEFAULT 'Walk-in' CHECK (
        arrival_mode IN ('Walk-in', 'Ambulance', 'Wheelchair', 'Simulation')
    ),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS triage_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    triage_code TEXT NOT NULL UNIQUE,
    patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    voice_transcript TEXT,
    image_finding_json TEXT,
    video_events_json TEXT,
    patient_summary TEXT NOT NULL,
    triage_level TEXT NOT NULL CHECK (triage_level IN ('RED', 'YELLOW', 'GREEN')),
    risk_score INTEGER NOT NULL CHECK (risk_score BETWEEN 1 AND 100),
    recommended_department TEXT NOT NULL,
    surge_warning INTEGER NOT NULL DEFAULT 0 CHECK (surge_warning IN (0, 1)),
    cited_protocols_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION' CHECK (
        status IN ('PENDING_VERIFICATION', 'ADMITTED', 'DISMISSED')
    ),
    verified_by TEXT,
    clinician_notes TEXT,
    verified_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    staff_name TEXT NOT NULL,
    action TEXT NOT NULL,
    target_id TEXT NOT NULL,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
