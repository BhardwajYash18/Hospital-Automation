"""Pydantic v2 request, response, and LLM output schemas for HOSPIQ AI Triage."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

TriageLevel = Literal["RED", "YELLOW", "GREEN"]
VisualSeverity = Literal["CRITICAL", "MODERATE", "MINOR"]
VideoMaxSeverity = Literal["CRITICAL", "MODERATE", "MINOR", "NONE"]
TriageStatus = Literal["PENDING_VERIFICATION", "ADMITTED", "DISMISSED"]
ArrivalMode = Literal["Walk-in", "Ambulance", "Wheelchair", "Simulation"]
SpeakerRole = Literal["Clinician", "Patient", "Companion"]
DepartmentName = Literal[
    "Emergency / Trauma",
    "Cardiology",
    "Orthopedics",
    "Neurology",
    "General Medicine",
]


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    service: str = "hospiq-triage"
    model_provider: str
    gemini_model: str
    gemini_configured: bool
    voice_server_url: str
    database: Literal["connected", "error"]


# ---------------------------------------------------------------------------
# Module 1: Voice Intake (/api/v1/voice)
# ---------------------------------------------------------------------------
class SpeakerSegment(BaseModel):
    start: float = Field(ge=0.0)
    end: float = Field(ge=0.0)
    speaker_id: str = "SPEAKER_00"
    role: SpeakerRole = "Patient"
    text: str = ""
    native_text: str = ""
    english_text: str = ""
    detected_language: str | None = None


class VoiceTranscribeResponse(BaseModel):
    transcript: str
    english_transcript: str = ""
    native_transcript: str = ""
    conversation_patient_language: str | None = None
    segments: list[SpeakerSegment] = Field(default_factory=list)
    duration_sec: float = 0.0
    language: str = "auto"
    engine: str
    partial: bool = False
    status: Literal["PENDING_VERIFICATION"] = "PENDING_VERIFICATION"


VoiceResponse = VoiceTranscribeResponse


# ---------------------------------------------------------------------------
# Module 2: Image Clinical & Injury Triage (/api/v1/image)
# ---------------------------------------------------------------------------
class ImageTriageOutput(BaseModel):
    finding_summary: str
    detected_conditions: list[str] = Field(default_factory=list)
    visual_severity: VisualSeverity
    suggested_department: DepartmentName
    confidence: float = Field(default=0.85, ge=0.0, le=1.0)


class ImageTriageResponse(ImageTriageOutput):
    source_mode: Literal["gemini", "offline_fallback"] = "gemini"
    evidence_ref: str = ""


# ---------------------------------------------------------------------------
# Module 3: Video Distress Detection (/api/v1/video)
# ---------------------------------------------------------------------------
class DistressEvent(BaseModel):
    event_type: Literal["FALL_COLLAPSE", "IMMOBILITY", "DISTRESS"]
    timestamp: str
    timestamp_sec: float = Field(default=0.0, ge=0.0)
    confidence: float = Field(ge=0.0, le=1.0)
    description: str


class VideoTriageLLMOutput(BaseModel):
    fps_sampled: int = Field(default=2, ge=1, le=30)
    duration_sec: float = Field(default=8.0, ge=0.0)
    frames_analyzed: int = Field(default=16, ge=0)
    events: list[DistressEvent] = Field(default_factory=list)
    max_severity: VideoMaxSeverity
    summary: str


class VideoTriageResponse(VideoTriageLLMOutput):
    evidence_ref: str = ""


# ---------------------------------------------------------------------------
# Module 4: Synthesis, RAG & HITL Queue (/api/v1/triage, /api/v1/simulate/surge)
# ---------------------------------------------------------------------------
class ProtocolCitation(BaseModel):
    protocol_id: str
    title: str
    relevance_score: float = Field(ge=0.0, le=1.0)
    excerpt: str


class TriageSynthesisLLMOutput(BaseModel):
    patient_summary: str
    triage_level: TriageLevel
    risk_score: int = Field(ge=1, le=100)
    recommended_department: DepartmentName
    cited_protocols: list[str] = Field(default_factory=list)


class TriageSynthesizeRequest(BaseModel):
    patient_name: str = Field(default="Walk-in Patient (Synthetic)", min_length=1, max_length=120)
    age: int | None = Field(default=None, ge=0, le=120)
    sex: str | None = Field(default=None, max_length=24)
    arrival_mode: ArrivalMode = "Walk-in"
    staff_name: str = Field(default="Dr. A. Sharma", min_length=1, max_length=80)
    voice_transcript: str = Field(default="", max_length=4000)
    image_result: ImageTriageResponse | None = None
    video_result: VideoTriageResponse | None = None


class VerifyTriageRequest(BaseModel):
    action: Literal["admit", "dismiss"]
    staff_name: str = Field(default="Dr. A. Sharma", min_length=1, max_length=80)
    triage_level: TriageLevel | None = None
    recommended_department: DepartmentName | None = None
    clinician_notes: str | None = Field(default=None, max_length=1000)


class TriageRecord(BaseModel):
    id: int
    triage_code: str
    patient_code: str
    patient_name: str
    age: int | None = None
    sex: str | None = None
    arrival_mode: ArrivalMode
    voice_transcript: str | None = None
    image_finding: ImageTriageResponse | None = None
    video_events: VideoTriageResponse | None = None
    patient_summary: str
    triage_level: TriageLevel
    risk_score: int = Field(ge=1, le=100)
    recommended_department: DepartmentName
    surge_warning: bool
    surge_message: str | None = None
    cited_protocols: list[ProtocolCitation] = Field(default_factory=list)
    status: TriageStatus
    verified_by: str | None = None
    clinician_notes: str | None = None
    verified_at: str | None = None
    created_at: str


class FacilityRedAlertSummary(BaseModel):
    id: int
    asset_id: str
    asset_name: str
    location: str
    metric: str
    rule: str
    message: str
    detected_ts: str


class DepartmentStatus(BaseModel):
    id: int
    code: str
    name: str
    capacity: int
    occupied: int
    occupancy_pct: float
    surge_threshold_pct: int
    is_surging: bool
    facility_red_alerts: list[str] = Field(default_factory=list)


class AuditLogItem(BaseModel):
    id: int
    staff_name: str
    action: str
    target_id: str
    notes: str | None = None
    created_at: str


class QueueDashboardResponse(BaseModel):
    pending_verification: list[TriageRecord]
    admitted_queue: list[TriageRecord]
    departments: list[DepartmentStatus]
    active_surges: list[DepartmentStatus]
    facility_red_alerts: list[FacilityRedAlertSummary] = Field(default_factory=list)
    audit_logs: list[AuditLogItem]


class SurgeSimulationResponse(BaseModel):
    injected_count: int
    pending_created: int
    admitted_created: int
    active_surges: list[DepartmentStatus]
    message: str


class ExtractedMedicineItem(BaseModel):
    medicine_name: str = ""
    strength: str | None = None
    dosage: str | None = None
    frequency: str | None = None
    route: str | None = None
    food_instruction: str | None = None
    duration: str | None = None
    additional_instructions: str | None = None
    confidence: float = Field(default=0.85, ge=0.0, le=1.0)
    unclear_fields: list[str] = Field(default_factory=list)


class ClinicalDocumentResult(BaseModel):
    document_type: Literal["LAB_REPORT", "PRESCRIPTION", "DISCHARGE_SUMMARY", "INTAKE_SLIP", "OTHER"] = "LAB_REPORT"
    patient_name: str | None = None
    patient_age: str | None = None
    patient_sex: str | None = None
    document_date: str | None = None
    summary: str = ""
    findings: list[str] = Field(default_factory=list)
    medicines: list[ExtractedMedicineItem] = Field(default_factory=list)
    unclear_fields: list[str] = Field(default_factory=list)
    overall_confidence: float = Field(default=0.85, ge=0.0, le=1.0)


class CentralizedUploadLLMOutput(BaseModel):
    detected_type: Literal["INJURY_PHOTO", "CLINICAL_DOCUMENT", "UNCLASSIFIED"]
    classification_confidence: float = Field(default=0.9, ge=0.0, le=1.0)
    classification_reasoning: str
    image_result: ImageTriageOutput | None = None
    document_result: ClinicalDocumentResult | None = None


class CentralizedUploadResponse(BaseModel):
    detected_type: Literal["INJURY_PHOTO", "CLINICAL_DOCUMENT", "UNCLASSIFIED"]
    classification_confidence: float = Field(default=0.9, ge=0.0, le=1.0)
    classification_reasoning: str
    image_result: ImageTriageResponse | None = None
    document_result: ClinicalDocumentResult | None = None


# ---------------------------------------------------------------------------
# Role-Specific Operations KPIs (/api/v1/operations/kpis)
# ---------------------------------------------------------------------------
KpiRoleKey = Literal["DOCTOR", "NURSE", "PHARMACIST", "RECEPTIONIST", "ADMIN"]


class DoctorKpis(BaseModel):
    pending_hitl_verifications: int = 0
    critical_red_cases: int = 0
    avg_intake_to_review_mins: float | None = None
    ai_agreement_rate_pct: float | None = None
    active_facility_red_alerts: int = 0


class NurseKpis(BaseModel):
    waiting_queue_total: int = 0
    waiting_red: int = 0
    waiting_yellow: int = 0
    waiting_green: int = 0
    unverified_multimodal_intakes: int = 0
    avg_door_to_triage_mins: float | None = None
    active_distress_events: int = 0
    ward_crowd_level: int = 0
    ward_crowd_status: str = "Normal"


class PharmacistKpis(BaseModel):
    pending_prescriptions: int = 0
    low_stock_alerts: int = 0
    expiring_soon_30d: int = 0
    cold_chain_fridge_alerts: int = 0
    daily_dispensed_count: int = 0


class ReceptionistKpis(BaseModel):
    todays_appointments_checked_in: int = 0
    todays_appointments_total: int = 0
    avg_opd_wait_mins: float | None = None
    no_show_rate_pct: float = 0.0
    pending_payments_count: int = 0
    pending_payments_amount: float = 0.0
    opd_lobby_crowd_level: int = 0
    opd_lobby_crowd_status: str = "Normal"


class AdminKpis(BaseModel):
    daily_patient_throughput: int = 0
    surge_status: str = "Normal"
    dept_utilization_pct: float = 0.0
    open_facility_and_odour_alerts: int = 0
    alert_mttr_mins: float | None = None
    revenue_collected_today: float = 0.0
    hitl_compliance_pct: float = 100.0


class RoleKpisResponse(BaseModel):
    role: KpiRoleKey
    generated_at: str
    doctor: DoctorKpis | None = None
    nurse: NurseKpis | None = None
    pharmacist: PharmacistKpis | None = None
    receptionist: ReceptionistKpis | None = None
    admin: AdminKpis | None = None
