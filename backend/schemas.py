"""Pydantic v2 request, response, and Gemini structured output schemas for HOSPIQ AI."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

SeverityLevel = Literal["Red", "Amber", "Green"]
SourceType = Literal["voice", "image", "video"]
VerificationStatus = Literal["pending_review", "verified"]
ApprovalStatus = Literal["pending_review", "verified", "rejected"]
UserRole = Literal["Doctor", "Nurse", "Pharmacist", "Receptionist", "Admin"]
BedStatus = Literal["Available", "Occupied", "Cleaning", "Reserved"]
CorrelationType = Literal["voice_vs_orders", "image_vs_requisition", "video_vs_opd"]


# ---------------------------------------------------------------------------
# Health, Seed & Auth / Audit Models
# ---------------------------------------------------------------------------
class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    service: str = "hospiq-ai"
    model_provider: str
    gemini_model: str
    gemini_configured: bool
    database: Literal["connected", "error"]


class SeedRequest(BaseModel):
    reset_existing: bool = False


class SeedResponse(BaseModel):
    status: Literal["seeded"] = "seeded"
    counts: dict[str, int]


class UserInfo(BaseModel):
    id: int
    username: str
    full_name: str
    role: UserRole
    department: str
    permissions: list[str] = Field(default_factory=list)


class LoginRequest(BaseModel):
    role: UserRole
    username: str | None = None


class LoginResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    user: UserInfo


class AuditLogItem(BaseModel):
    id: int
    user_role: str
    action: str
    target_type: str
    target_id: str
    notes: str | None = None
    created_at: str


class AuditLogsResponse(BaseModel):
    audit_logs: list[AuditLogItem]
    total: int


# ---------------------------------------------------------------------------
# Unified Events & Dashboard Overview
# ---------------------------------------------------------------------------
class HospitalEventItem(BaseModel):
    id: int
    event_code: str
    source_type: SourceType
    department: str
    reference_id: str | None = None
    event_type: str
    event_timestamp: str
    source_file_path: str | None = None
    source_timestamp_or_ref: str
    extracted_json: dict[str, Any] = Field(default_factory=dict)
    verification_status: VerificationStatus
    created_at: str


class HospitalEventsResponse(BaseModel):
    events: list[HospitalEventItem]
    total: int


class DashboardOverviewResponse(BaseModel):
    project_name: str = "HOSPIQ AI"
    role: str
    kpis: dict[str, int]
    recent_events: list[HospitalEventItem]
    active_alerts: list[dict[str, Any]]
    modality_counts: dict[str, int]


# ---------------------------------------------------------------------------
# Module 1: Voice + Text
# ---------------------------------------------------------------------------
class VoiceLogSummary(BaseModel):
    id: int
    shift: str
    recorded_at: str
    ward: str
    call_type: str
    transcript: str
    summary_json: dict[str, Any] = Field(default_factory=dict)
    file_path: str | None = None
    created_at: str


class CitedLog(BaseModel):
    log_id: str
    ward: str
    timestamp_ref: str
    excerpt: str


class VoiceQueryResponse(BaseModel):
    feature: Literal["voice_query"] = "voice_query"
    answer: str
    confidence: float = Field(..., ge=0.0, le=1.0)
    cited_logs: list[CitedLog] = Field(default_factory=list)
    citations: list[CitedLog] = Field(default_factory=list)
    follow_up_actions: list[str] = Field(default_factory=list)
    uncertainty_note: str | None = None


class IsbarSummary(BaseModel):
    identification: str
    situation: str
    background: str
    assessment: str
    recommendation: str


class HandoffActionItem(BaseModel):
    patient_ref: str
    task: str
    owner_role: str
    priority: Literal["STAT", "Urgent", "Routine"]
    due_window: str
    timestamp_ref: str = Field(default="0:00")


class VoiceHandoffOutput(BaseModel):
    transcript: str
    isbar: IsbarSummary
    action_items: list[HandoffActionItem] = Field(default_factory=list)
    critical_flags: list[str] = Field(default_factory=list)
    confidence: float = Field(..., ge=0.0, le=1.0)


class VoiceHandoffResponse(VoiceHandoffOutput):
    feature: Literal["voice_handoff"] = "voice_handoff"
    voice_log_id: int
    event_code: str
    ward: str
    shift: str
    recorded_at: str
    evidence_ref: str
    verification_status: VerificationStatus = "pending_review"


class OrderDiscrepancy(BaseModel):
    item: str
    verbal_instruction: str
    digital_order_state: str
    risk_level: Literal["Red", "Amber"]


class OrderTrackerOutput(BaseModel):
    severity: SeverityLevel
    status: Literal["Verified Match", "Minor Mismatch", "Discrepancy Detected"]
    title: str
    summary: str
    transcript: str
    discrepancies: list[OrderDiscrepancy] = Field(default_factory=list)
    recommended_action: str
    audio_timestamp_ref: str = Field(default="0:00")
    confidence: float = Field(..., ge=0.0, le=1.0)


class OrderTrackerResponse(BaseModel):
    feature: Literal["order_tracker"] = "order_tracker"
    alert_id: int
    voice_log_id: int
    event_code: str
    order_code: str
    patient_ref: str
    severity: SeverityLevel
    status: Literal["Verified Match", "Minor Mismatch", "Discrepancy Detected"]
    transcript: str
    discrepancies: list[OrderDiscrepancy] = Field(default_factory=list)
    recommended_action: str
    evidence_ref: str
    verification_status: VerificationStatus = "pending_review"
    confidence: float = Field(..., ge=0.0, le=1.0)


# ---------------------------------------------------------------------------
# Module 2: Image + Text
# ---------------------------------------------------------------------------
class ExtractedEntity(BaseModel):
    label: str
    value: str


class ImageQueryResponse(BaseModel):
    feature: Literal["image_query"] = "image_query"
    answer: str
    extracted_entities: list[ExtractedEntity] = Field(default_factory=list)
    safety_flags: list[str] = Field(default_factory=list)
    illegible_regions: list[str] = Field(default_factory=list)
    evidence_ref: str = Field(default="Uploaded Image")
    confidence: float = Field(..., ge=0.0, le=1.0)


class FormHeaderFields(BaseModel):
    form_id: str | None = None
    patient_ref: str | None = None
    department: str | None = None
    date: str | None = None
    triage_category: str | None = None


class DigitizedLineItem(BaseModel):
    field: str
    value: str
    legibility: Literal["Clear", "Uncertain", "Illegible"]


class FormDigitizerOutput(BaseModel):
    feature: Literal["form_digitizer"] = "form_digitizer"
    document_type: Literal["intake_form", "inventory_sheet", "medication_chart", "whiteboard"]
    header_fields: FormHeaderFields
    line_items: list[DigitizedLineItem] = Field(default_factory=list)
    summary: str
    requires_manual_verification: bool
    confidence: float = Field(..., ge=0.0, le=1.0)


class FormDigitizerResponse(FormDigitizerOutput):
    event_code: str
    evidence_ref: str
    verification_status: VerificationStatus = "pending_review"


class ObservedSupplyItem(BaseModel):
    item_name: str
    expected_qty: int
    observed_qty: int
    variance: int
    condition: str


class DiscrepancySpotterOutput(BaseModel):
    severity: SeverityLevel
    status: Literal[
        "Verified Match",
        "Discrepancy Only",
        "Condition Issue",
        "Discrepancy & Condition Issue",
    ]
    title: str
    summary: str
    observed_items: list[ObservedSupplyItem] = Field(default_factory=list)
    condition_violations: list[str] = Field(default_factory=list)
    recommended_action: str
    confidence: float = Field(..., ge=0.0, le=1.0)


class DiscrepancySpotterResponse(BaseModel):
    feature: Literal["discrepancy_spotter"] = "discrepancy_spotter"
    alert_id: int
    event_code: str
    req_code: str
    location_code: str
    severity: SeverityLevel
    status: Literal[
        "Verified Match",
        "Discrepancy Only",
        "Condition Issue",
        "Discrepancy & Condition Issue",
    ]
    observed_items: list[ObservedSupplyItem] = Field(default_factory=list)
    condition_violations: list[str] = Field(default_factory=list)
    recommended_action: str
    evidence_ref: str
    verification_status: VerificationStatus = "pending_review"
    confidence: float = Field(..., ge=0.0, le=1.0)


# ---------------------------------------------------------------------------
# Module 3: Video + Text (Strictly Crowd/Queue Density — No Face Recognition)
# ---------------------------------------------------------------------------
class VideoTimestampObservation(BaseModel):
    start_sec: str
    end_sec: str
    observation: str


class VideoQueryResponse(BaseModel):
    feature: Literal["video_query"] = "video_query"
    answer: str
    timestamps: list[VideoTimestampObservation] = Field(default_factory=list)
    safety_hazards: list[str] = Field(default_factory=list)
    evidence_ref: str = Field(default="Uploaded Video")
    confidence: float = Field(..., ge=0.0, le=1.0)


class TimelineEvent(BaseModel):
    timestamp: str
    category: Literal["Queue Flow", "Staffing", "Safety", "Patient Mobility"]
    description: str
    waiting_count: int = Field(default=0, ge=0)
    active_counters_observed: int = Field(default=0, ge=0)
    congestion_level: Literal["Low", "Moderate", "High"] = "Low"


class VideoHighlightsOutput(BaseModel):
    feature: Literal["highlight_reel"] = "highlight_reel"
    executive_summary: str
    timeline_events: list[TimelineEvent] = Field(default_factory=list)
    peak_occupancy_estimate: int = Field(..., ge=0)
    confidence: float = Field(..., ge=0.0, le=1.0)


class VideoHighlightsResponse(VideoHighlightsOutput):
    event_code: str
    zone_id: str
    shift_label: str
    evidence_ref: str
    verification_status: VerificationStatus = "pending_review"


class VideoObservedMetrics(BaseModel):
    estimated_waiting_count: int = Field(..., ge=0)
    observed_active_counters: int = Field(..., ge=0)
    total_visible_counters: int = Field(..., ge=1)
    congestion_level: Literal["Low", "Moderate", "High"]


class BottleneckCorrelatorOutput(BaseModel):
    severity: SeverityLevel
    status: Literal["Normal Flow", "Moderate Congestion", "Bottleneck & Log Mismatch"]
    title: str
    summary: str
    video_metrics: VideoObservedMetrics
    discrepancies: list[str] = Field(default_factory=list)
    recommended_action: str
    confidence: float = Field(..., ge=0.0, le=1.0)


class LoggedCounterMetrics(BaseModel):
    time_slot: str
    counter_name: str
    active_counters: int
    total_counters: int
    tokens_issued: int
    tokens_served: int
    avg_wait_mins: float


class BottleneckCorrelatorResponse(BaseModel):
    feature: Literal["bottleneck_correlator"] = "bottleneck_correlator"
    alert_id: int
    event_code: str
    counter_log_id: int
    zone_id: str
    severity: SeverityLevel
    status: Literal["Normal Flow", "Moderate Congestion", "Bottleneck & Log Mismatch"]
    video_metrics: VideoObservedMetrics
    logged_metrics: LoggedCounterMetrics
    discrepancies: list[str] = Field(default_factory=list)
    recommended_action: str
    evidence_ref: str
    verification_status: VerificationStatus = "pending_review"
    confidence: float = Field(..., ge=0.0, le=1.0)


# ---------------------------------------------------------------------------
# Bed Management & Ward Allocation (Receptionist / Admin)
# ---------------------------------------------------------------------------
class BedItem(BaseModel):
    id: int
    ward_name: str
    bed_number: str
    status: BedStatus
    patient_ref: str | None = None
    acuity_level: Literal["Critical", "High", "Standard"]
    updated_at: str


class BedsListResponse(BaseModel):
    beds: list[BedItem]
    summary: dict[str, int]


class BedAllocateRequest(BaseModel):
    bed_id: int
    patient_ref: str = Field(..., min_length=2, max_length=80)
    acuity_level: Literal["Critical", "High", "Standard"] = "Standard"
    notes: str | None = None


class BedStatusUpdateRequest(BaseModel):
    status: BedStatus
    patient_ref: str | None = None
    notes: str | None = None


# ---------------------------------------------------------------------------
# Correlations, Unified Assistant, Tasks & Alerts
# ---------------------------------------------------------------------------
class CorrelationGeminiOutput(BaseModel):
    severity: SeverityLevel
    finding: str
    evidence_ref: str
    recommended_action: str
    confidence: float = Field(..., ge=0.0, le=1.0)


class CorrelationRunRequest(BaseModel):
    correlation_type: CorrelationType
    reference_id: str
    event_id: int | None = None


class CorrelationItem(BaseModel):
    id: int
    correlation_type: CorrelationType
    related_event_ids: list[str]
    finding: str
    evidence_ref: str
    severity: SeverityLevel
    verification_status: ApprovalStatus
    created_at: str


class CorrelationsListResponse(BaseModel):
    correlations: list[CorrelationItem]
    total: int


class SupportingRecord(BaseModel):
    record_id: str
    record_type: str
    source_type: SourceType | Literal["task", "alert", "correlation"]
    timestamp_or_ref: str
    excerpt: str
    verification_status: VerificationStatus


class AssistantFinding(BaseModel):
    department: str
    severity: SeverityLevel
    headline: str = Field(..., description="Short 4-7 word clinical/ops headline.")
    details: str = Field(..., description="1-2 concise sentences without parenthetical IDs.")
    status_note: str | None = Field(
        default=None,
        description="Optional short status pill, e.g. 'Task #2 verified; alert pending review'.",
    )
    event_id: str = Field(..., description="Exact event_code such as EVT-2026-0001.")
    alert_id: int | None = Field(default=None, description="Numeric alert ID if applicable.")
    task_id: int | None = Field(default=None, description="Numeric task ID if applicable.")


class AssistantAskRequest(BaseModel):
    question: str = Field(..., min_length=2)
    department: str | None = None
    source_type: SourceType | None = None


class AssistantGeminiOutput(BaseModel):
    summary: str = Field(..., description="Crisp 1-sentence executive overview.")
    findings: list[AssistantFinding] = Field(default_factory=list)
    answer: str = Field(
        default="",
        description="Fallback concise answer when findings is empty (simple Q&A).",
    )
    supporting_records: list[SupportingRecord] = Field(default_factory=list)
    timestamps: list[str] = Field(default_factory=list)
    verification_status: VerificationStatus
    confidence: float = Field(..., ge=0.0, le=1.0)
    missing_evidence_notice: str | None = None


class AssistantAskResponse(AssistantGeminiOutput):
    department: str
    disclaimer: str = (
        "Academic Prototype — Uses synthetic data only. "
        "AI outputs require human staff verification (pending_review -> verified)."
    )


AssistantResponse = AssistantAskResponse


class TaskCreateRequest(BaseModel):
    title: str = Field(..., min_length=3, max_length=200)
    description: str = Field(..., min_length=3, max_length=1500)
    department: str
    assigned_role: UserRole = "Nurse"
    priority: Literal["STAT", "High", "Medium", "Low"] = "Medium"
    source_event_id: int | None = None
    evidence_ref: str = "Manual Staff Entry"


class TaskVerifyRequest(BaseModel):
    approval_status: Literal["verified", "rejected"] = "verified"
    notes: str | None = None


class TaskItem(BaseModel):
    id: int
    title: str
    description: str
    department: str
    assigned_role: str
    priority: Literal["STAT", "High", "Medium", "Low"]
    approval_status: ApprovalStatus
    completion_status: Literal["open", "completed"]
    source_event_id: int | None = None
    evidence_ref: str
    created_at: str


class TasksListResponse(BaseModel):
    tasks: list[TaskItem]
    total: int


class AlertItem(BaseModel):
    id: int
    module: SourceType
    severity: SeverityLevel
    title: str
    details: str
    evidence_ref: str
    verification_status: VerificationStatus
    created_at: str


class AlertsListResponse(BaseModel):
    alerts: list[AlertItem]
    total: int


class AlertVerifyRequest(BaseModel):
    notes: str | None = None


# ---------------------------------------------------------------------------
# Lookup Models
# ---------------------------------------------------------------------------
class PatientOrderItem(BaseModel):
    id: int
    order_code: str
    patient_ref: str
    ward: str
    order_items: list[str]
    status: str
    priority: str
    updated_at: str


class SupplyExpectedItem(BaseModel):
    sku: str
    item_name: str
    expected_qty: int
    unit: str


class SupplyRequisitionItem(BaseModel):
    id: int
    req_code: str
    department: str
    location_code: str
    expected_items: list[SupplyExpectedItem]
    condition_standard: str
    status: str


class OpdCounterLogItem(BaseModel):
    id: int
    time_slot: str
    counter_name: str
    zone_id: str
    status: str
    active_counters: int
    total_counters: int
    tokens_issued: int
    tokens_served: int
    avg_wait_mins: float
