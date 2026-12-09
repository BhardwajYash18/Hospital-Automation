export type UserRole = "Doctor" | "Nurse" | "Pharmacist" | "Receptionist" | "Admin";
export type SeverityLevel = "Red" | "Amber" | "Green";
export type SourceType = "voice" | "image" | "video";
export type VerificationStatus = "pending_review" | "verified";
export type ApprovalStatus = "pending_review" | "verified" | "rejected";
export type BedStatus = "Available" | "Occupied" | "Cleaning" | "Reserved";

export interface HealthStatus {
  status: "ok" | "degraded";
  service: string;
  model_provider: string;
  gemini_model: string;
  gemini_configured: boolean;
  database: "connected" | "error";
}

export interface UserInfo {
  id: number;
  username: string;
  full_name: string;
  role: UserRole;
  department: string;
  permissions: string[];
}

export interface LoginResponse {
  access_token: string;
  token_type: "bearer";
  user: UserInfo;
}

export interface HospitalEventItem {
  id: number;
  event_code: string;
  source_type: SourceType;
  department: string;
  reference_id?: string | null;
  event_type: string;
  event_timestamp: string;
  source_file_path?: string | null;
  source_timestamp_or_ref: string;
  extracted_json: Record<string, unknown>;
  verification_status: VerificationStatus;
  created_at: string;
}

export interface AlertItem {
  id: number;
  module: SourceType;
  severity: SeverityLevel;
  title: string;
  details: string;
  evidence_ref: string;
  verification_status: VerificationStatus;
  created_at: string;
}

export interface DashboardOverview {
  project_name: string;
  role: UserRole;
  kpis: {
    total_events: number;
    pending_events: number;
    pending_tasks: number;
    pending_alerts: number;
    available_beds: number;
  };
  recent_events: HospitalEventItem[];
  active_alerts: AlertItem[];
  modality_counts: Record<SourceType, number>;
}

export interface PatientOrderItem {
  id: number;
  order_code: string;
  patient_ref: string;
  ward: string;
  order_items: string[];
  status: string;
  priority: string;
  updated_at: string;
}

export interface VoiceLogSummary {
  id: number;
  shift: string;
  recorded_at: string;
  ward: string;
  call_type: string;
  transcript: string;
  summary_json: Record<string, unknown>;
  file_path?: string | null;
  created_at: string;
}

export interface SupplyRequisitionItem {
  id: number;
  req_code: string;
  department: string;
  location_code: string;
  expected_items: { sku: string; item_name: string; expected_qty: number; unit: string }[];
  condition_standard: string;
  status: string;
}

export interface OpdCounterLogItem {
  id: number;
  time_slot: string;
  counter_name: string;
  zone_id: string;
  status: string;
  active_counters: number;
  total_counters: number;
  tokens_issued: number;
  tokens_served: number;
  avg_wait_mins: number;
}

export interface BedItem {
  id: number;
  ward_name: string;
  bed_number: string;
  status: BedStatus;
  patient_ref?: string | null;
  acuity_level: "Critical" | "High" | "Standard";
  updated_at: string;
}

export interface CorrelationItem {
  id: number;
  correlation_type: "voice_vs_orders" | "image_vs_requisition" | "video_vs_opd";
  related_event_ids: string[];
  finding: string;
  evidence_ref: string;
  severity: SeverityLevel;
  verification_status: ApprovalStatus;
  created_at: string;
}

export interface TaskItem {
  id: number;
  title: string;
  description: string;
  department: string;
  assigned_role: string;
  priority: "STAT" | "High" | "Medium" | "Low";
  approval_status: ApprovalStatus;
  completion_status: "open" | "completed";
  source_event_id?: number | null;
  evidence_ref: string;
  created_at: string;
}

export interface AuditLogItem {
  id: number;
  user_role: string;
  action: string;
  target_type: string;
  target_id: string;
  notes?: string | null;
  created_at: string;
}

export interface SupportingRecord {
  record_id: string;
  record_type: string;
  source_type: string;
  timestamp_or_ref: string;
  excerpt: string;
  verification_status: VerificationStatus;
}

export interface AssistantFinding {
  department: string;
  severity: SeverityLevel;
  headline: string;
  details: string;
  status_note?: string | null;
  event_id: string;
  alert_id?: number | string | null;
  task_id?: number | string | null;
}

export interface AssistantAskResponse {
  summary: string;
  findings: AssistantFinding[];
  answer: string;
  department: string;
  supporting_records: SupportingRecord[];
  timestamps: string[];
  verification_status: VerificationStatus;
  confidence: number;
  missing_evidence_notice?: string | null;
  disclaimer: string;
}
