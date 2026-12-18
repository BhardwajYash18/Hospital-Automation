import type {
  CentralizedUploadResponse,
  DepartmentStatus,
  FacilityRedAlertSummary,
  HealthStatus,
  ImageTriageResponse,
  QueueDashboardResponse,
  SurgeSimulationResponse,
  TriageRecord,
  TriageSynthesizeRequest,
  VerifyTriageRequest,
  VideoTriageResponse,
  VoiceLanguage,
  VoiceTask,
  VoiceTranscribeResponse,
} from "../types/hospiq";
import type { KpiRoleKey, RoleKpisResponse } from "../types/platform";
import { apiGetJson, apiPatchJson, apiPostForm, apiPostJson } from "./client";

export function fetchHealth(): Promise<HealthStatus> {
  return apiGetJson("/health");
}

export function transcribeLiveVoice(
  audioFile: File,
  staffName = "Dr. A. Sharma",
  options?: {
    partial?: boolean;
    signal?: AbortSignal;
    language?: VoiceLanguage;
    task?: VoiceTask;
  }
): Promise<VoiceTranscribeResponse> {
  const form = new FormData();
  form.append("audio_file", audioFile);
  form.append("staff_name", staffName);
  form.append("language", options?.language ?? "auto");
  form.append("task", options?.task ?? "transcribe");
  const path = options?.partial ? "/voice?partial=true" : "/voice";
  return apiPostForm(path, form, options?.signal);
}

export function analyzeInjuryImage(
  imageFile: File,
  clinicalNote = ""
): Promise<ImageTriageResponse> {
  const form = new FormData();
  form.append("image_file", imageFile);
  form.append("clinical_note", clinicalNote);
  return apiPostForm("/image", form);
}

export function analyzeDistressVideo(
  videoFile: File,
  zoneLabel = "ED Waiting Bay"
): Promise<VideoTriageResponse> {
  const form = new FormData();
  form.append("video_file", videoFile);
  form.append("zone_label", zoneLabel);
  return apiPostForm("/video", form);
}

export function synthesizeTriage(payload: TriageSynthesizeRequest): Promise<TriageRecord> {
  return apiPostJson("/triage", payload);
}

export function verifyTriageEvent(
  triageId: number,
  payload: VerifyTriageRequest
): Promise<TriageRecord> {
  return apiPatchJson(`/triage/${triageId}/verify`, payload);
}

export function fetchTriageQueue(): Promise<QueueDashboardResponse> {
  return apiGetJson("/triage/queue");
}

export function fetchDepartments(): Promise<DepartmentStatus[]> {
  return apiGetJson("/departments");
}

export function fetchFacilityRedAlerts(): Promise<FacilityRedAlertSummary[]> {
  return apiGetJson("/triage/facility-alerts");
}

export function fetchRoleKpis(role?: KpiRoleKey): Promise<RoleKpisResponse> {
  const qs = role ? `?role=${encodeURIComponent(role)}` : "";
  return apiGetJson(`/operations/kpis${qs}`);
}

export function simulatePatientSurge(staffName: string): Promise<SurgeSimulationResponse> {
  return apiPostJson(`/simulate/surge?staff_name=${encodeURIComponent(staffName)}`, {});
}

export function resetTriageDemo(): Promise<{ status: string; message: string }> {
  return apiPostJson("/triage/reset", {});
}

export function analyzeUploadedIntake(
  file: File,
  clinicalNote = ""
): Promise<CentralizedUploadResponse> {
  const form = new FormData();
  form.append("file", file);
  form.append("clinical_note", clinicalNote);
  return apiPostForm("/image/analyze-upload", form);
}
