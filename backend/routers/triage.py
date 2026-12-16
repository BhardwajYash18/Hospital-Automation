"""Module 4: Clinical Synthesis, System-Prompt Rules, HITL State Machine & Surge Queue."""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends

from config import settings
from services.auth_service import get_current_user, require_roles
from database import (
    create_patient_triage_entry,
    fetch_department_row,
    fetch_departments_rows,
    fetch_queue_rows,
    fetch_triage_row,
    increment_department_occupancy,
    now_iso,
    record_audit_entry,
    reset_active_store,
    set_department_occupancy,
    update_triage_verification,
)
from schemas import (
    AuditLogItem,
    DepartmentName,
    DepartmentStatus,
    FacilityRedAlertSummary,
    ImageTriageResponse,
    ProtocolCitation,
    QueueDashboardResponse,
    SurgeSimulationResponse,
    TriageLevel,
    TriageRecord,
    TriageSynthesisLLMOutput,
    TriageSynthesizeRequest,
    VerifyTriageRequest,
    VideoTriageResponse,
)
from services.gemini_service import GeminiServiceError
from services.inference_router import run_structured_inference
from services.media_utils import raise_api_error
from services.prompts import (
    TRIAGE_SYNTHESIS_SYSTEM_PROMPT,
    resolve_protocol_citations,
)

router = APIRouter(prefix="/api/v1", tags=["Clinical Triage & Queue"])


def _fetch_open_red_facility_alerts() -> list[FacilityRedAlertSummary]:
    """Read active unverified RED alerts from sensor.db without disrupting triage if empty/uninitialized."""
    try:
        import sensor_store

        open_alerts = sensor_store.list_alerts(asset_id=None, status="open", rule=None, limit=50)
        red_alerts = [a for a in open_alerts if str(a.get("triage_level", "")).upper() == "RED"]
        if not red_alerts:
            return []
        asset_map = {a["asset_id"]: a for a in sensor_store.list_assets()}
        summaries: list[FacilityRedAlertSummary] = []
        for alert in red_alerts:
            asset = asset_map.get(alert["asset_id"], {})
            summaries.append(
                FacilityRedAlertSummary(
                    id=int(alert["id"]),
                    asset_id=str(alert["asset_id"]),
                    asset_name=str(asset.get("name") or alert["asset_id"]),
                    location=str(asset.get("location") or "Facility Unit"),
                    metric=str(alert.get("metric", "")),
                    rule=str(alert.get("rule", "")),
                    message=str(alert.get("message", "Active critical sensor excursion")),
                    detected_ts=str(alert.get("detected_ts", "")),
                )
            )
        return summaries
    except Exception:
        return []


def _match_alert_to_department(alert: FacilityRedAlertSummary, dept_name: str) -> bool:
    haystack = f"{alert.asset_id} {alert.asset_name} {alert.location}".lower()
    if dept_name == "Emergency / Trauma":
        return any(k in haystack for k in ("er", "emergency", "trauma", "triage", "ot", "icu"))
    if dept_name == "Cardiology":
        return any(k in haystack for k in ("cardio", "icu", "ot"))
    if dept_name == "Neurology":
        return any(k in haystack for k in ("neuro", "icu", "ot"))
    if dept_name == "Orthopedics":
        return any(k in haystack for k in ("ortho", "ot"))
    if dept_name == "General Medicine":
        return any(k in haystack for k in ("ward", "vaccine", "fridge", "cold", "pharmacy", "medicine", "general"))
    return False


def _to_department_status(
    row: dict[str, Any], facility_alerts: list[FacilityRedAlertSummary] | None = None
) -> DepartmentStatus:
    cap = int(row["capacity"])
    occ = int(row["occupied"])
    pct = round((occ / max(cap, 1)) * 100.0, 1)
    thresh = int(row["surge_threshold_pct"])
    dept_name = row["name"]
    matched = [
        f"{a.asset_name} ({a.location}): {a.message}"
        for a in (facility_alerts or [])
        if _match_alert_to_department(a, str(dept_name))
    ]
    return DepartmentStatus(
        id=int(row["id"]),
        code=str(row["code"]),
        name=dept_name,
        capacity=cap,
        occupied=occ,
        occupancy_pct=pct,
        surge_threshold_pct=thresh,
        is_surging=pct >= thresh,
        facility_red_alerts=matched,
    )


def _fetch_departments(
    facility_alerts: list[FacilityRedAlertSummary] | None = None,
) -> list[DepartmentStatus]:
    alerts = facility_alerts if facility_alerts is not None else _fetch_open_red_facility_alerts()
    return [_to_department_status(r, alerts) for r in fetch_departments_rows()]


def _check_department_surge(department_name: str) -> tuple[bool, str | None]:
    row = fetch_department_row(department_name)
    if row is None:
        return False, None
    cap = int(row["capacity"])
    occ = int(row["occupied"])
    pct = round((occ / max(cap, 1)) * 100.0, 1)
    thresh = int(row["surge_threshold_pct"])
    if pct >= thresh:
        return True, (
            f"SURGE WARNING: {row['name']} is at {pct}% capacity ({occ}/{cap} bays). "
            "Apply PROTO-09 diversion for non-RED intakes."
        )
    return False, None


def _parse_json_or_obj(val: Any) -> Any:
    if val is None or isinstance(val, (dict, list)):
        return val
    return json.loads(val)


def _row_to_triage_record(row: dict[str, Any]) -> TriageRecord:
    img_raw = _parse_json_or_obj(row.get("image_finding_json"))
    vid_raw = _parse_json_or_obj(row.get("video_events_json"))
    proto_raw = _parse_json_or_obj(row.get("cited_protocols_json")) or []
    return TriageRecord(
        id=int(row["id"]),
        triage_code=str(row["triage_code"]),
        patient_code=str(row["patient_code"]),
        patient_name=str(row["patient_name"]),
        age=row.get("age"),
        sex=row.get("sex"),
        arrival_mode=row["arrival_mode"],
        voice_transcript=row.get("voice_transcript"),
        image_finding=ImageTriageResponse.model_validate(img_raw) if img_raw else None,
        video_events=VideoTriageResponse.model_validate(vid_raw) if vid_raw else None,
        patient_summary=str(row["patient_summary"]),
        triage_level=row["triage_level"],
        risk_score=int(row["risk_score"]),
        recommended_department=row["recommended_department"],
        surge_warning=bool(row["surge_warning"]),
        surge_message=row.get("surge_message"),
        cited_protocols=[ProtocolCitation.model_validate(p) for p in proto_raw],
        status=row["status"],
        verified_by=row.get("verified_by"),
        clinician_notes=row.get("clinician_notes"),
        verified_at=str(row["verified_at"]) if row.get("verified_at") else None,
        created_at=str(row["created_at"]),
    )


def _extract_patient_symptom_text(raw_transcript: str) -> str:
    """Ignore [Clinician] intake questions when speaker-role tags are present."""
    lines = [ln.strip() for ln in raw_transcript.splitlines() if ln.strip()]
    has_role_tags = any(
        ln.startswith(("[Clinician]", "[Patient]", "[Companion]")) for ln in lines
    )
    if not has_role_tags:
        return raw_transcript.lower()

    kept: list[str] = []
    for ln in lines:
        if ln.startswith("[Clinician]"):
            continue
        for prefix in ("[Patient]", "[Companion]"):
            if ln.startswith(prefix):
                ln = ln[len(prefix) :].strip()
                break
        if ln:
            kept.append(ln)
    return " ".join(kept).lower()


def _offline_synthesize(req: TriageSynthesizeRequest) -> TriageSynthesisLLMOutput:
    """Deterministic clinical scoring fallback combining Voice + Image + Video rules."""
    text = _extract_patient_symptom_text(req.voice_transcript or "")
    img = req.image_result
    vid = req.video_result

    score = 24
    level: TriageLevel = "GREEN"
    dept: DepartmentName = "General Medicine"
    reasons: list[str] = []
    rule_ids: list[str] = []

    red_cardiac = ("chest pain", "chest tightness", "left arm", "shortness of breath", "dyspnea", "diaphoresis")
    red_neuro = ("slurred speech", "facial droop", "unresponsive", "seizure", "unconscious", "stroke")
    red_trauma = ("hemorrhage", "active bleeding", "arterial", "open fracture", "severe burn", "head trauma", "deep laceration")
    yellow_ortho = ("fracture", "swollen", "sprain", "dislocation", "laceration", "wrist pain", "ankle")
    yellow_med = ("fever", "vomiting", "dehydration", "abdominal pain", "wheezing", "dizzy", "dizziness")

    if any(k in text for k in red_cardiac):
        score = max(score, 90)
        level = "RED"
        dept = "Cardiology"
        rule_ids.append("PROTO-01")
        reasons.append("acute cardiopulmonary symptoms reported in voice intake")
    elif any(k in text for k in red_neuro):
        score = max(score, 92)
        level = "RED"
        dept = "Neurology"
        rule_ids.append("PROTO-02")
        reasons.append("focal neurological deficit indicators in voice intake")
    elif any(k in text for k in red_trauma):
        score = max(score, 88)
        level = "RED"
        dept = "Emergency / Trauma"
        rule_ids.append("PROTO-02")
        reasons.append("high-acuity trauma/bleeding indicators in voice intake")
    elif any(k in text for k in yellow_ortho):
        score = max(score, 58)
        level = "YELLOW"
        dept = "Orthopedics"
        rule_ids.append("PROTO-04")
        reasons.append("localized musculoskeletal injury symptoms")
    elif any(k in text for k in yellow_med):
        score = max(score, 52)
        level = "YELLOW"
        dept = "General Medicine"
        rule_ids.append("PROTO-05")
        reasons.append("moderate acute systemic symptoms")

    if img is not None:
        if img.visual_severity == "CRITICAL":
            score = max(score, 88)
            level = "RED"
            dept = img.suggested_department
            rule_ids.append("PROTO-02")
            reasons.append(f"critical image triage ({img.finding_summary[:80]})")
        elif img.visual_severity == "MODERATE":
            if level == "GREEN":
                level = "YELLOW"
                dept = img.suggested_department
            score = max(score, 62)
            rule_ids.append("PROTO-04")
            reasons.append("moderate visual clinical finding")
        else:
            rule_ids.append("PROTO-06")
            reasons.append("minor visual clinical finding")

    if vid is not None:
        has_fall = any(e.event_type == "FALL_COLLAPSE" for e in vid.events)
        has_immob = any(e.event_type == "IMMOBILITY" for e in vid.events)
        has_distress = any(e.event_type == "DISTRESS" for e in vid.events)
        if has_fall:
            score = max(score, 91 if has_immob else 85)
            level = "RED"
            if dept == "General Medicine":
                dept = "Emergency / Trauma"
            rule_ids.append("PROTO-02")
            if has_immob:
                rule_ids.append("PROTO-03")
            reasons.append("video collapse/fall distress flagged")
        elif has_immob or has_distress:
            score = max(score, 68)
            if level == "GREEN":
                level = "YELLOW"
            if dept == "General Medicine":
                dept = "Emergency / Trauma"
            rule_ids.append("PROTO-03")
            reasons.append("video immobility/distress window flagged")

    if not rule_ids:
        rule_ids.append("PROTO-06")

    unique_rules = list(dict.fromkeys(rule_ids))
    reason_str = "; ".join(reasons) if reasons else "standard ambulatory intake screening"
    summary = (
        f"{req.patient_name} ({req.arrival_mode}) flagged {level} (risk {score}/100) based on {reason_str}. "
        f"Recommended routing: {dept}. Cited rules: {', '.join(unique_rules)}."
    )
    return TriageSynthesisLLMOutput(
        patient_summary=summary,
        triage_level=level,
        risk_score=score,
        recommended_department=dept,
        cited_protocols=unique_rules,
    )


@router.post("/triage", response_model=TriageRecord)
def synthesize_triage(
    req: TriageSynthesizeRequest,
    _: dict[str, Any] = Depends(require_roles("NURSE", "DOCTOR", "SUPER_ADMIN")),
) -> TriageRecord:
    """
    Combine verified Voice transcript + optional Image + Video inputs via Gemini
    Structured Outputs (system-prompt protocols) to produce a PENDING_VERIFICATION event.
    """
    has_voice = bool(req.voice_transcript and req.voice_transcript.strip())
    if not has_voice and req.image_result is None and req.video_result is None:
        raise_api_error(
            400,
            "EMPTY_TRIAGE_INPUT",
            "Provide at least one verified intake input (voice_transcript, image_result, or video_result).",
        )

    llm_out: TriageSynthesisLLMOutput | None = None
    if settings.is_gemini_configured:
        try:
            prompt = (
                f"Patient: {req.patient_name}, Age: {req.age or 'Unknown'}, Sex: {req.sex or 'Unknown'}, "
                f"Arrival: {req.arrival_mode}\n"
                f"Verified Voice Transcript: {req.voice_transcript.strip() or 'None'}\n"
                f"Image Triage Result: {req.image_result.model_dump_json() if req.image_result else 'None'}\n"
                f"Video Distress Result: {req.video_result.model_dump_json() if req.video_result else 'None'}"
            )
            llm_out = run_structured_inference(
                system_instruction=TRIAGE_SYNTHESIS_SYSTEM_PROMPT,
                prompt_text=prompt,
                schema_cls=TriageSynthesisLLMOutput,
            )
        except GeminiServiceError:
            llm_out = None

    if llm_out is None:
        llm_out = _offline_synthesize(req)

    # Safety floor: never downgrade a fall collapse or CRITICAL injury below RED/80
    if req.video_result and any(e.event_type == "FALL_COLLAPSE" for e in req.video_result.events):
        llm_out.triage_level = "RED"
        llm_out.risk_score = max(llm_out.risk_score, 85)
        if "PROTO-02" not in llm_out.cited_protocols:
            llm_out.cited_protocols.insert(0, "PROTO-02")
    if req.image_result and req.image_result.visual_severity == "CRITICAL":
        llm_out.triage_level = "RED"
        llm_out.risk_score = max(llm_out.risk_score, 82)
        if "PROTO-02" not in llm_out.cited_protocols:
            llm_out.cited_protocols.append("PROTO-02")

    cited_protocols = resolve_protocol_citations(llm_out.cited_protocols)
    surge_warning, surge_msg = _check_department_surge(llm_out.recommended_department)

    row = create_patient_triage_entry(
        patient_name=req.patient_name.strip(),
        age=req.age,
        sex=req.sex,
        arrival_mode=req.arrival_mode,
        voice_transcript=req.voice_transcript.strip() or None,
        image_finding=req.image_result.model_dump() if req.image_result else None,
        video_events=req.video_result.model_dump() if req.video_result else None,
        patient_summary=llm_out.patient_summary,
        triage_level=llm_out.triage_level,
        risk_score=llm_out.risk_score,
        recommended_department=llm_out.recommended_department,
        surge_warning=surge_warning,
        cited_protocols=[p.model_dump() for p in cited_protocols],
        status="PENDING_VERIFICATION",
        staff_name=req.staff_name,
        audit_action="TRIAGE_CREATED",
        audit_notes=f"{llm_out.triage_level} ({llm_out.risk_score}/100) -> {llm_out.recommended_department} [PENDING_VERIFICATION]",
    )
    record = _row_to_triage_record(row)
    record.surge_message = surge_msg
    return record


@router.patch("/triage/{triage_id}/verify", response_model=TriageRecord)
def verify_triage_event(
    triage_id: int,
    req: VerifyTriageRequest,
    _: dict[str, Any] = Depends(require_roles("DOCTOR", "SUPER_ADMIN")),
) -> TriageRecord:
    """
    HITL Verification Gate: transitions PENDING_VERIFICATION -> ADMITTED or DISMISSED.
    Increments department occupancy only after clinician approval and logs to audit_logs.
    """
    row = fetch_triage_row(triage_id)
    if row is None:
        raise_api_error(404, "TRIAGE_NOT_FOUND", f"Triage event {triage_id} does not exist.")

    if row["status"] != "PENDING_VERIFICATION":
        raise_api_error(
            409,
            "INVALID_STATE_TRANSITION",
            f"Triage event {row['triage_code']} is already {row['status']}.",
        )

    final_level = req.triage_level or row["triage_level"]
    final_dept = req.recommended_department or row["recommended_department"]
    ts = now_iso()

    if req.action == "admit":
        new_status = "ADMITTED"
        increment_department_occupancy(final_dept, ts)
        audit_action = "TRIAGE_ADMITTED"
    else:
        new_status = "DISMISSED"
        audit_action = "TRIAGE_DISMISSED"

    surge_warning, surge_msg = _check_department_surge(final_dept)
    updated = update_triage_verification(
        triage_id=triage_id,
        triage_code=str(row["triage_code"]),
        final_level=final_level,
        final_dept=final_dept,
        surge_warning=surge_warning,
        new_status=new_status,
        staff_name=req.staff_name.strip(),
        clinician_notes=req.clinician_notes.strip() if req.clinician_notes else None,
        verified_at=ts,
        audit_action=audit_action,
    )
    rec = _row_to_triage_record(updated)
    rec.surge_message = surge_msg
    return rec


@router.get("/triage/queue", response_model=QueueDashboardResponse)
def get_triage_queue(_: dict[str, Any] = Depends(require_roles("DOCTOR", "SUPER_ADMIN"))) -> QueueDashboardResponse:
    """Return HITL pending queue, priority-sorted admitted queue, department loads, and surges."""
    pending_rows, admitted_rows, dept_rows, audit_rows = fetch_queue_rows()
    facility_red_alerts = _fetch_open_red_facility_alerts()
    departments = [_to_department_status(d, facility_red_alerts) for d in dept_rows]
    surge_map = {
        d.name: (
            f"SURGE WARNING: {d.name} at {d.occupancy_pct}% ({d.occupied}/{d.capacity} bays)."
            if d.is_surging
            else None
        )
        for d in departments
    }

    pending = []
    for r in pending_rows:
        rec = _row_to_triage_record(r)
        rec.surge_message = surge_map.get(rec.recommended_department)
        pending.append(rec)

    admitted = []
    for r in admitted_rows:
        rec = _row_to_triage_record(r)
        rec.surge_message = surge_map.get(rec.recommended_department)
        admitted.append(rec)

    audit_logs = [
        AuditLogItem(
            id=int(a["id"]),
            staff_name=str(a["staff_name"]),
            action=str(a["action"]),
            target_id=str(a["target_id"]),
            notes=a.get("notes"),
            created_at=str(a["created_at"]),
        )
        for a in audit_rows
    ]

    return QueueDashboardResponse(
        pending_verification=pending,
        admitted_queue=admitted,
        departments=departments,
        active_surges=[d for d in departments if d.is_surging],
        facility_red_alerts=facility_red_alerts,
        audit_logs=audit_logs,
    )


@router.get("/departments", response_model=list[DepartmentStatus])
@router.get("/triage/departments", response_model=list[DepartmentStatus])
def list_departments(_: dict[str, Any] = Depends(get_current_user)) -> list[DepartmentStatus]:
    """List hospital departments with real-time occupancy %, surge flags, and active RED facility alerts."""
    return _fetch_departments()


@router.get("/triage/facility-alerts", response_model=list[FacilityRedAlertSummary])
def list_active_red_facility_alerts(
    _: dict[str, Any] = Depends(get_current_user),
) -> list[FacilityRedAlertSummary]:
    """Return unverified RED alerts from sensor.db for clinical triage & HITL warnings."""
    return _fetch_open_red_facility_alerts()


@router.post("/simulate/surge", response_model=SurgeSimulationResponse)
def simulate_patient_surge(
    staff_name: str = "Charge Nurse R. Patel",
    _: dict[str, Any] = Depends(require_roles("DOCTOR", "SUPER_ADMIN")),
) -> SurgeSimulationResponse:
    """
    Inject 4 synthetic multi-acuity surge patients (3 admitted ambulance arrivals to trigger >85%
    department capacity surge + 1 RED case in PENDING_VERIFICATION for HITL sign-off demo).
    """
    ts = now_iso()
    sample_cases = [
        {
            "name": "Rohan Verma (Synthetic)",
            "age": 62,
            "sex": "M",
            "mode": "Simulation",
            "voice": "Crushing substernal chest pain radiating to jaw with cold sweats.",
            "summary": "62M EMS surge arrival with acute chest pain & diaphoresis; routed under PROTO-01.",
            "level": "RED",
            "score": 95,
            "dept": "Cardiology",
            "proto": "PROTO-01",
            "status": "ADMITTED",
        },
        {
            "name": "Meera Nair (Synthetic)",
            "age": 48,
            "sex": "F",
            "mode": "Simulation",
            "voice": "Multi-vehicle impact, deep thigh laceration with heavy bleeding.",
            "summary": "48F trauma arrival with active extremity hemorrhage; stabilized under PROTO-02.",
            "level": "RED",
            "score": 91,
            "dept": "Emergency / Trauma",
            "proto": "PROTO-02",
            "status": "ADMITTED",
        },
        {
            "name": "Karan Singh (Synthetic)",
            "age": 34,
            "sex": "M",
            "mode": "Simulation",
            "voice": "Right wrist deformity and swelling after ladder slip.",
            "summary": "34M closed distal radius fracture suspicion; queued under PROTO-04.",
            "level": "YELLOW",
            "score": 64,
            "dept": "Emergency / Trauma",
            "proto": "PROTO-04",
            "status": "ADMITTED",
        },
        {
            "name": "Anita Deshmukh (Synthetic)",
            "age": 71,
            "sex": "F",
            "mode": "Simulation",
            "voice": "Sudden corridor collapse followed by 6s immobility and slurred speech.",
            "summary": "71F waiting-zone collapse detected via video distress monitoring + slurred speech (PROTO-02, PROTO-03).",
            "level": "RED",
            "score": 94,
            "dept": "Emergency / Trauma",
            "proto": "PROTO-02",
            "status": "PENDING_VERIFICATION",
        },
    ]

    ed_dept = fetch_department_row("Emergency / Trauma")
    if ed_dept:
        min_pre_surge = max(0, int(ed_dept["capacity"] * 0.85) - 1)
        if ed_dept["occupied"] < min_pre_surge:
            set_department_occupancy(ed_dept["name"], min_pre_surge, ts)

    pending_created = 0
    admitted_created = 0

    for case in sample_cases:
        if case["status"] == "ADMITTED":
            increment_department_occupancy(str(case["dept"]), ts)
            admitted_created += 1
        else:
            pending_created += 1

        is_surge, _ = _check_department_surge(str(case["dept"]))
        protocols = resolve_protocol_citations([str(case["proto"])])
        create_patient_triage_entry(
            patient_name=str(case["name"]),
            age=int(case["age"]),
            sex=str(case["sex"]),
            arrival_mode=str(case["mode"]),
            voice_transcript=str(case["voice"]),
            image_finding=None,
            video_events=None,
            patient_summary=str(case["summary"]),
            triage_level=str(case["level"]),
            risk_score=int(case["score"]),
            recommended_department=str(case["dept"]),
            surge_warning=is_surge,
            cited_protocols=[p.model_dump() for p in protocols],
            status=str(case["status"]),
            staff_name=staff_name,
            verified_by=staff_name if case["status"] == "ADMITTED" else None,
            verified_at=ts if case["status"] == "ADMITTED" else None,
            audit_action=None,
            created_at=ts,
        )

    record_audit_entry(
        staff_name=staff_name,
        action="SURGE_SIMULATED",
        target_id="SURGE-BATCH",
        notes=f"Injected {len(sample_cases)} surge patients ({admitted_created} admitted, {pending_created} pending HITL).",
    )

    depts = _fetch_departments()
    active_surges = [d for d in depts if d.is_surging]
    return SurgeSimulationResponse(
        injected_count=len(sample_cases),
        pending_created=pending_created,
        admitted_created=admitted_created,
        active_surges=active_surges,
        message=(
            f"Injected {len(sample_cases)} surge cases. "
            f"{len(active_surges)} department(s) now above {settings.surge_threshold_pct}% surge threshold."
        ),
    )


@router.post("/triage/reset")
def reset_demo_state(_: dict[str, Any] = Depends(require_roles("SUPER_ADMIN", "DOCTOR"))) -> dict[str, str]:
    """Reset active datastore tables and re-seed baseline department loads for clean stage demos."""
    reset_active_store()
    return {"status": "reset", "message": "Triage database reset to baseline department loads."}
