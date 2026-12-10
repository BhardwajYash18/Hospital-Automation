-- ============================================================================
-- HOSPIQ AI — Multimodal Clinical Triage Command Center
-- Supabase (PostgreSQL) Schema & Baseline Department Seed Data
-- ============================================================================

CREATE TABLE IF NOT EXISTS departments (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    total_capacity INTEGER NOT NULL CHECK (total_capacity > 0),
    current_occupancy INTEGER NOT NULL DEFAULT 0 CHECK (current_occupancy >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS patients (
    id SERIAL PRIMARY KEY,
    patient_code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    age INTEGER,
    gender TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS triage_events (
    id SERIAL PRIMARY KEY,
    triage_code TEXT NOT NULL UNIQUE,
    patient_id INTEGER REFERENCES patients(id) ON DELETE CASCADE,
    voice_transcript TEXT,
    image_findings JSONB,
    video_events JSONB,
    patient_summary TEXT NOT NULL,
    triage_level TEXT NOT NULL CHECK (triage_level IN ('RED', 'YELLOW', 'GREEN')),
    risk_score INTEGER NOT NULL CHECK (risk_score BETWEEN 1 AND 100),
    recommended_department TEXT NOT NULL,
    cited_protocols JSONB NOT NULL DEFAULT '[]'::jsonb,
    surge_warning BOOLEAN NOT NULL DEFAULT FALSE,
    status TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION' CHECK (
        status IN ('PENDING_VERIFICATION', 'ADMITTED', 'DISMISSED')
    ),
    verified_by TEXT,
    clinician_notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    verified_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id SERIAL PRIMARY KEY,
    triage_id INTEGER REFERENCES triage_events(id) ON DELETE SET NULL,
    actor_name TEXT NOT NULL,
    action TEXT NOT NULL,
    details TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO departments (name, total_capacity, current_occupancy)
VALUES
    ('Emergency', 20, 14),
    ('Trauma', 12, 8),
    ('Orthopedics', 15, 9),
    ('General Medicine', 30, 18)
ON CONFLICT (name) DO NOTHING;
