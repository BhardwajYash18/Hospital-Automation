-- ============================================================================
-- HOSPIQ AI — Multimodal Hospital Operations, Triage & Care Coordination
-- SQLite Database Schema (3 Modalities Only: Voice, Image, Video — NO Sensors)
-- ============================================================================

PRAGMA foreign_keys = ON;

-- ----------------------------------------------------------------------------
-- 1. RBAC & Audit Logs
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN (
        'Doctor', 'Nurse', 'Pharmacist', 'Receptionist', 'Admin'
    )),
    department TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_role TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- ----------------------------------------------------------------------------
-- 2. Unified Event Layer
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hospital_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_code TEXT NOT NULL UNIQUE,                 -- e.g., "EVT-2026-0001"
    source_type TEXT NOT NULL CHECK (source_type IN ('voice', 'image', 'video')),
    department TEXT NOT NULL,
    reference_id TEXT,
    event_type TEXT NOT NULL,
    event_timestamp TEXT NOT NULL,
    source_file_path TEXT,
    source_timestamp_or_ref TEXT NOT NULL,           -- e.g., "0:34", "photo_id:IMG-01", "10:15 AM"
    extracted_json TEXT NOT NULL,
    verification_status TEXT NOT NULL DEFAULT 'pending_review' CHECK (
        verification_status IN ('pending_review', 'verified')
    ),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- ----------------------------------------------------------------------------
-- 3. Clinical, Pharmacy, Operations & Bed Management Tables
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS patient_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_code TEXT NOT NULL UNIQUE,                 -- e.g., "ORD-2026-1042"
    patient_ref TEXT NOT NULL,                       -- Synthetic ref only, e.g., "Bed-4", "Bed-14B"
    ward TEXT NOT NULL,
    order_items TEXT NOT NULL,                       -- JSON array of checklist items
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN (
        'Pending', 'In Progress', 'Completed', 'Hold', 'Cancelled'
    )),
    priority TEXT NOT NULL DEFAULT 'Routine' CHECK (priority IN ('STAT', 'Urgent', 'Routine')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS voice_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shift TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    ward TEXT NOT NULL,
    call_type TEXT NOT NULL,                         -- e.g., "handoff", "triage_call", "order_check"
    transcript TEXT NOT NULL,
    summary_json TEXT NOT NULL,
    file_path TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS supply_requisitions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    req_code TEXT NOT NULL UNIQUE,                   -- e.g., "REQ-2026-309"
    department TEXT NOT NULL,
    location_code TEXT NOT NULL,
    expected_items TEXT NOT NULL,                    -- JSON array of {sku, item_name, expected_qty, unit}
    condition_standard TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Dispatched' CHECK (status IN (
        'Requested', 'Approved', 'Dispatched', 'Verified', 'Flagged'
    ))
);

CREATE TABLE IF NOT EXISTS opd_counter_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    time_slot TEXT NOT NULL,                         -- e.g., "10:00-11:30"
    counter_name TEXT NOT NULL,                      -- e.g., "OPD Registration Hall"
    zone_id TEXT NOT NULL,
    status TEXT NOT NULL,                            -- e.g., "Active (3/3)", "Partial (2/4)"
    active_counters INTEGER NOT NULL CHECK (active_counters >= 0),
    total_counters INTEGER NOT NULL CHECK (total_counters >= 1),
    tokens_issued INTEGER NOT NULL DEFAULT 0,
    tokens_served INTEGER NOT NULL DEFAULT 0,
    avg_wait_mins REAL NOT NULL CHECK (avg_wait_mins >= 0)
);

CREATE TABLE IF NOT EXISTS beds_wards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ward_name TEXT NOT NULL,
    bed_number TEXT NOT NULL UNIQUE,                 -- e.g., "ICU-Bed-4", "Ward3B-14B"
    status TEXT NOT NULL DEFAULT 'Available' CHECK (status IN (
        'Available', 'Occupied', 'Cleaning', 'Reserved'
    )),
    patient_ref TEXT,                                -- Synthetic ref only, nullable when Available
    acuity_level TEXT NOT NULL DEFAULT 'Standard' CHECK (acuity_level IN (
        'Critical', 'High', 'Standard'
    )),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- ----------------------------------------------------------------------------
-- 4. Action & Correlation Tables
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS correlations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    correlation_type TEXT NOT NULL CHECK (correlation_type IN (
        'voice_vs_orders', 'image_vs_requisition', 'video_vs_opd'
    )),
    related_event_ids TEXT NOT NULL,                 -- JSON array of event_code / id strings
    finding TEXT NOT NULL,
    evidence_ref TEXT NOT NULL,                      -- Source ID + timestamp
    severity TEXT NOT NULL CHECK (severity IN ('Red', 'Amber', 'Green')),
    verification_status TEXT NOT NULL DEFAULT 'pending_review' CHECK (
        verification_status IN ('pending_review', 'verified', 'rejected')
    ),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    department TEXT NOT NULL,
    assigned_role TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'Medium' CHECK (priority IN ('STAT', 'High', 'Medium', 'Low')),
    approval_status TEXT NOT NULL DEFAULT 'pending_review' CHECK (
        approval_status IN ('pending_review', 'verified', 'rejected')
    ),
    completion_status TEXT NOT NULL DEFAULT 'open' CHECK (
        completion_status IN ('open', 'completed')
    ),
    source_event_id INTEGER,
    evidence_ref TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    FOREIGN KEY (source_event_id) REFERENCES hospital_events(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    module TEXT NOT NULL CHECK (module IN ('voice', 'image', 'video')),
    severity TEXT NOT NULL CHECK (severity IN ('Red', 'Amber', 'Green')),
    title TEXT NOT NULL,
    details TEXT NOT NULL,
    evidence_ref TEXT NOT NULL,                      -- Exact source ID and timestamp
    verification_status TEXT NOT NULL DEFAULT 'pending_review' CHECK (
        verification_status IN ('pending_review', 'verified')
    ),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- ----------------------------------------------------------------------------
-- 5. Indexes
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_events_source_dept ON hospital_events(source_type, department);
CREATE INDEX IF NOT EXISTS idx_events_verif ON hospital_events(verification_status);
CREATE INDEX IF NOT EXISTS idx_alerts_sev_verif ON alerts(severity, verification_status);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(approval_status, completion_status);
CREATE INDEX IF NOT EXISTS idx_beds_ward ON beds_wards(ward_name, status);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
