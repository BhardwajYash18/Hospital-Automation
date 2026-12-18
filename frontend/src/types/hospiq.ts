export type TriageLevel = "RED" | "YELLOW" | "GREEN";
export type VisualSeverity = "CRITICAL" | "MODERATE" | "MINOR";
export type VideoMaxSeverity = "CRITICAL" | "MODERATE" | "MINOR" | "NONE";
export type TriageStatus = "PENDING_VERIFICATION" | "ADMITTED" | "DISMISSED";
export type ArrivalMode = "Walk-in" | "Ambulance" | "Wheelchair" | "Simulation";
export type SpeakerRole = "Clinician" | "Patient" | "Companion";
export type VoiceLanguage = "auto" | "en" | "hi" | "mr";
export type VoiceTask = "transcribe" | "translate";
export type DepartmentName =
  | "Emergency / Trauma"
  | "Cardiology"
  | "Orthopedics"
  | "Neurology"
  | "General Medicine";

export interface HealthStatus {
  status: "ok" | "degraded";
  service: string;
  model_provider: string;
  gemini_model: string;
  gemini_configured: boolean;
  voice_server_url: string;
  database: "connected" | "error";
}

export interface SpeakerSegment {
  start: number;
  end: number;
  speaker_id: string;
  role: SpeakerRole;
  text: string;
  native_text?: string;
  english_text?: string;
  detected_language?: string | null;
}

export interface VoiceTranscribeResponse {
  transcript: string;
  english_transcript?: string;
  native_transcript?: string;
  conversation_patient_language?: string | null;
  segments?: SpeakerSegment[];
  duration_sec: number;
  language?: string;
  engine: string;
  partial?: boolean;
  status: "PENDING_VERIFICATION";
}

export interface ImageTriageResponse {
  finding_summary: string;
  detected_conditions: string[];
  visual_severity: VisualSeverity;
  suggested_department: DepartmentName;
  confidence: number;
  source_mode: "gemini" | "offline_fallback";
  evidence_ref: string;
}

export interface DistressEvent {
  event_type: "FALL_COLLAPSE" | "IMMOBILITY" | "DISTRESS";
  timestamp: string;
  timestamp_sec: number;
  confidence: number;
  description: string;
}

export interface VideoTriageResponse {
  fps_sampled: number;
  duration_sec: number;
  frames_analyzed: number;
  events: DistressEvent[];
  max_severity: VideoMaxSeverity;
  summary: string;
  evidence_ref: string;
}

export interface ProtocolCitation {
  protocol_id: string;
  title: string;
  relevance_score: number;
  excerpt: string;
}

export interface TriageRecord {
  id: number;
  triage_code: string;
  patient_code: string;
  patient_name: string;
  age: number | null;
  sex: string | null;
  arrival_mode: ArrivalMode;
  voice_transcript: string | null;
  image_finding: ImageTriageResponse | null;
  video_events: VideoTriageResponse | null;
  patient_summary: string;
  triage_level: TriageLevel;
  risk_score: number;
  recommended_department: DepartmentName;
  surge_warning: boolean;
  surge_message: string | null;
  cited_protocols: ProtocolCitation[];
  status: TriageStatus;
  verified_by: string | null;
  clinician_notes: string | null;
  verified_at: string | null;
  created_at: string;
}

export interface FacilityRedAlertSummary {
  id: number;
  asset_id: string;
  asset_name: string;
  location: string;
  metric: string;
  rule: string;
  message: string;
  detected_ts: string;
}

export interface DepartmentStatus {
  id: number;
  code: string;
  name: DepartmentName;
  capacity: number;
  occupied: number;
  occupancy_pct: number;
  surge_threshold_pct: number;
  is_surging: boolean;
  facility_red_alerts?: string[];
}

export interface AuditLogItem {
  id: number;
  staff_name: string;
  action: string;
  target_id: string;
  notes: string | null;
  created_at: string;
}

export interface QueueDashboardResponse {
  pending_verification: TriageRecord[];
  admitted_queue: TriageRecord[];
  departments: DepartmentStatus[];
  active_surges: DepartmentStatus[];
  facility_red_alerts?: FacilityRedAlertSummary[];
  audit_logs: AuditLogItem[];
}

export interface TriageSynthesizeRequest {
  patient_name: string;
  age?: number | null;
  sex?: string | null;
  arrival_mode: ArrivalMode;
  staff_name: string;
  voice_transcript: string;
  image_result?: ImageTriageResponse | null;
  video_result?: VideoTriageResponse | null;
}

export interface VerifyTriageRequest {
  action: "admit" | "dismiss";
  staff_name: string;
  triage_level?: TriageLevel;
  recommended_department?: DepartmentName;
  clinician_notes?: string | null;
}

export interface SurgeSimulationResponse {
  injected_count: number;
  pending_created: number;
  admitted_created: number;
  active_surges: DepartmentStatus[];
  message: string;
}

export interface CentralizedUploadResponse {
  document_result?: {
    patient_name?: string | null;
    document_type: string;
    document_date?: string | null;
    summary?: string | null;
    overall_confidence: number;
    unclear_fields: string[];
    findings: string[];
    conditions?: string[];
    medicines: Array<{
      medicine_name?: string | null;
      strength?: string | null;
      dosage?: string | null;
      frequency?: string | null;
      duration?: string | null;
      route?: string | null;
      food_instruction?: string | null;
      additional_instructions?: string | null;
      unclear_fields: string[];
    }>;
    [key: string]: any;
  } | null;
  [key: string]: any;
}
