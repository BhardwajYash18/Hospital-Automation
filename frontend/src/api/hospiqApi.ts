import type {
  DepartmentStatus,
  HealthStatus,
  ImageTriageResponse,
  QueueDashboardResponse,
  SurgeSimulationResponse,
  TriageRecord,
  TriageSynthesizeRequest,
  VerifyTriageRequest,
  VideoTriageResponse,
  VoiceTranscribeResponse,
} from "../types/hospiq";
import { apiGetJson, apiPatchJson, apiPostForm, apiPostJson } from "./client";

export function fetchHealth(): Promise<HealthStatus> {
  return apiGetJson("/health");
}

export function transcribeLiveVoice(
  audioFile: File,
  staffName = "Dr. A. Sharma"
): Promise<VoiceTranscribeResponse> {
  const form = new FormData();
  form.append("audio_file", audioFile);
  form.append("staff_name", staffName);
  return apiPostForm("/voice", form);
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

export function simulatePatientSurge(staffName: string): Promise<SurgeSimulationResponse> {
  return apiPostJson(`/simulate/surge?staff_name=${encodeURIComponent(staffName)}`, {});
}

export function resetTriageDemo(): Promise<{ status: string; message: string }> {
  return apiPostJson("/triage/reset", {});
}
export function analyzeUploadedIntake(
  file: File,
  clinicalNote = ""
): Promise<any> {
  const form = new FormData();
  form.append("file", file);
  form.append("clinical_note", clinicalNote);
  return apiPostForm("/image/analyze-upload", form);
}
