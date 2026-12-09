import type {
  AlertItem,
  AssistantAskResponse,
  AuditLogItem,
  BedItem,
  CorrelationItem,
  DashboardOverview,
  HealthStatus,
  HospitalEventItem,
  LoginResponse,
  OpdCounterLogItem,
  PatientOrderItem,
  SourceType,
  SupplyRequisitionItem,
  TaskItem,
  UserRole,
  VoiceLogSummary,
} from "../types/hospiq";
import { apiGetJson, apiPatchJson, apiPostForm, apiPostJson } from "./client";

export function fetchHealth(): Promise<HealthStatus> {
  return apiGetJson("/health");
}

export function loginWithRole(role: UserRole): Promise<LoginResponse> {
  return apiPostJson("/auth/login", { role });
}

export function fetchDashboardOverview(): Promise<DashboardOverview> {
  return apiGetJson("/dashboard/overview");
}

export function fetchEvents(params?: {
  source_type?: string;
  department?: string;
  verification_status?: string;
}): Promise<{ events: HospitalEventItem[]; total: number }> {
  const qs = new URLSearchParams();
  if (params?.source_type) qs.set("source_type", params.source_type);
  if (params?.department) qs.set("department", params.department);
  if (params?.verification_status) qs.set("verification_status", params.verification_status);
  return apiGetJson(`/events?${qs.toString()}`);
}

export function fetchAuditLogs(): Promise<{ audit_logs: AuditLogItem[]; total: number }> {
  return apiGetJson("/audit-logs");
}

export function fetchAlerts(params?: {
  severity?: string;
  module?: string;
  verification_status?: string;
}): Promise<{ alerts: AlertItem[]; total: number }> {
  const qs = new URLSearchParams();
  if (params?.severity) qs.set("severity", params.severity);
  if (params?.module) qs.set("module", params.module);
  if (params?.verification_status) qs.set("verification_status", params.verification_status);
  return apiGetJson(`/alerts?${qs.toString()}`);
}

export function verifyAlert(alertId: number, notes?: string): Promise<AlertItem> {
  return apiPatchJson(`/alerts/${alertId}/verify`, { notes: notes || null });
}

export function seedSampleData(resetExisting = true): Promise<{ status: string; counts: Record<string, number> }> {
  return apiPostJson("/alerts/seed-sample", { reset_existing: resetExisting });
}

export function fetchPatientOrders(): Promise<{ patient_orders: PatientOrderItem[] }> {
  return apiGetJson("/patient-orders");
}

export function fetchVoiceLogs(): Promise<{ voice_logs: VoiceLogSummary[] }> {
  return apiGetJson("/voice/logs");
}

export function fetchSupplyRequisitions(): Promise<{ supply_requisitions: SupplyRequisitionItem[] }> {
  return apiGetJson("/supply-requisitions");
}

export function fetchOpdCounterLogs(): Promise<{ opd_counter_logs: OpdCounterLogItem[] }> {
  return apiGetJson("/opd-counter-logs");
}

// Voice + Text
export function transcribeLiveVoice(audioFile: File): Promise<{ transcript: string; model: string }> {
  const form = new FormData();
  form.append("audio_file", audioFile);
  return apiPostForm<{ transcript: string; model: string }>("/voice/transcribe", form);
}

export function runVoiceAsk(params: {
  question: string;
  audioFile?: File | null;
  ward?: string;
  scope?: "auto" | "uploaded_only" | "all_logs";
}) {
  const form = new FormData();
  form.append("question", params.question);
  if (params.audioFile) form.append("audio_file", params.audioFile);
  if (params.ward) form.append("ward", params.ward);
  form.append("scope", params.scope || "auto");
  return apiPostForm<Record<string, unknown>>("/voice/query", form);
}

export function runVoiceSummarize(params: {
  audioFile?: File | null;
  transcriptText?: string;
  ward: string;
  shift: string;
  recordedAt: string;
}) {
  const form = new FormData();
  if (params.audioFile) form.append("audio_file", params.audioFile);
  if (params.transcriptText?.trim()) form.append("transcript_text", params.transcriptText.trim());
  form.append("ward", params.ward);
  form.append("shift", params.shift);
  if (params.recordedAt) form.append("recorded_at", params.recordedAt);
  return apiPostForm<Record<string, unknown>>("/voice/summarize", form);
}

export function runVoiceCrossCheck(params: {
  audioFile?: File | null;
  transcriptText?: string;
  orderCode: string;
}) {
  const form = new FormData();
  if (params.audioFile) form.append("audio_file", params.audioFile);
  if (params.transcriptText?.trim()) form.append("transcript_text", params.transcriptText.trim());
  form.append("order_code", params.orderCode);
  return apiPostForm<Record<string, unknown>>("/voice/cross-check", form);
}

// Image + Text
export function runImageAsk(params: {
  imageFile: File;
  question: string;
  contextType: string;
  department: string;
}) {
  const form = new FormData();
  form.append("image_file", params.imageFile);
  form.append("question", params.question);
  form.append("context_type", params.contextType);
  form.append("department", params.department);
  return apiPostForm<Record<string, unknown>>("/images/ask", form);
}

export function runImageDigitize(params: {
  imageFile: File;
  documentType: string;
  department: string;
}) {
  const form = new FormData();
  form.append("image_file", params.imageFile);
  form.append("document_type", params.documentType);
  form.append("department", params.department);
  return apiPostForm<Record<string, unknown>>("/images/digitize", form);
}

export function runImageDiscrepancy(params: { imageFile: File; reqCode: string }) {
  const form = new FormData();
  form.append("image_file", params.imageFile);
  form.append("req_code", params.reqCode);
  return apiPostForm<Record<string, unknown>>("/images/discrepancy", form);
}

// Video + Text
export function runVideoAsk(params: { videoFile: File; question: string; zoneId?: string }) {
  const form = new FormData();
  form.append("video_file", params.videoFile);
  form.append("question", params.question);
  if (params.zoneId) form.append("zone_id", params.zoneId);
  return apiPostForm<Record<string, unknown>>("/videos/ask", form);
}

export function runVideoHighlights(params: {
  videoFile: File;
  zoneId: string;
  shiftLabel: string;
}) {
  const form = new FormData();
  form.append("video_file", params.videoFile);
  form.append("zone_id", params.zoneId);
  form.append("shift_label", params.shiftLabel);
  return apiPostForm<Record<string, unknown>>("/videos/highlights", form);
}

export function runVideoCorrelate(params: { videoFile: File; counterLogId: number }) {
  const form = new FormData();
  form.append("video_file", params.videoFile);
  form.append("counter_log_id", String(params.counterLogId));
  return apiPostForm<Record<string, unknown>>("/videos/correlate", form);
}

// Beds & Ward Allocation
export function fetchBeds(): Promise<{ beds: BedItem[]; summary: Record<string, number> }> {
  return apiGetJson("/beds");
}

export function allocateBed(params: {
  bed_id: number;
  patient_ref: string;
  acuity_level: "Critical" | "High" | "Standard";
  notes?: string;
}): Promise<BedItem> {
  return apiPostJson("/beds/allocate", params);
}

export function updateBedStatus(
  bedId: number,
  params: { status: BedItem["status"]; patient_ref?: string | null; notes?: string }
): Promise<BedItem> {
  return apiPatchJson(`/beds/${bedId}/status`, params);
}

// Correlations, Tasks & Unified Assistant
export function fetchCorrelations(): Promise<{ correlations: CorrelationItem[]; total: number }> {
  return apiGetJson("/correlations");
}

export function runCorrelation(params: {
  correlation_type: CorrelationItem["correlation_type"];
  reference_id: string;
}): Promise<CorrelationItem> {
  return apiPostJson("/correlations/run", params);
}

export function verifyCorrelation(
  id: number,
  approval_status: "verified" | "rejected"
): Promise<CorrelationItem> {
  return apiPatchJson(`/correlations/${id}/verify`, { approval_status });
}

export function fetchTasks(): Promise<{ tasks: TaskItem[]; total: number }> {
  return apiGetJson("/tasks");
}

export function createTask(params: {
  title: string;
  description: string;
  department: string;
  assigned_role: UserRole;
  priority: TaskItem["priority"];
  evidence_ref?: string;
}): Promise<TaskItem> {
  return apiPostJson("/tasks", params);
}

export function verifyTask(
  id: number,
  approval_status: "verified" | "rejected"
): Promise<TaskItem> {
  return apiPatchJson(`/tasks/${id}/verify`, { approval_status });
}

export function completeTask(id: number): Promise<TaskItem> {
  return apiPatchJson(`/tasks/${id}/complete`, {});
}

export function askAssistant(params: {
  question: string;
  department?: string;
  source_type?: SourceType | "";
}): Promise<AssistantAskResponse> {
  return apiPostJson("/assistant/ask", {
    question: params.question,
    department: params.department || null,
    source_type: params.source_type || null,
  });
}
