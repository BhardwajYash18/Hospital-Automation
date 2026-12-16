"""Clinical system prompts and rule catalog for Gemini Structured Outputs."""

from __future__ import annotations

from schemas import ProtocolCitation

TRIAGE_PROTOCOL_CATALOG: dict[str, tuple[str, str]] = {
    "PROTO-01": (
        "Acute Coronary & Airway Escalation (RED)",
        "Chest pain, chest tightness, left-arm radiation, dyspnea, or airway compromise -> RED priority (risk 85-98) routed to Emergency / Trauma or Cardiology; ECG within 10 minutes.",
    ),
    "PROTO-02": (
        "Severe Trauma, Fall Collapse & Neuro Deficit (RED)",
        "Active hemorrhage, deep laceration, open fracture, video-detected collapse/fall, slurred speech, or unresponsiveness -> RED priority (risk 82-98) routed to Emergency / Trauma or Neurology.",
    ),
    "PROTO-03": (
        "Prolonged Immobility & Distress Monitoring (YELLOW / RED)",
        "Video-detected immobility (>=5s) or acute distress posture -> RED if paired with collapse/chest pain, else YELLOW (risk 60-78) for immediate Emergency / Trauma welfare check.",
    ),
    "PROTO-04": (
        "Fractures, Sprains & Suturable Lacerations (YELLOW)",
        "Closed fractures, joint deformity/swelling, sprains, or moderate lacerations without active hemorrhage -> YELLOW urgent priority (risk 45-70) routed to Orthopedics.",
    ),
    "PROTO-05": (
        "Moderate Systemic Illness & Fever (YELLOW)",
        "Persistent fever, vomiting, dehydration, wheezing, or abdominal pain with stable vitals -> YELLOW priority (risk 40-65) routed to General Medicine.",
    ),
    "PROTO-06": (
        "Minor Abrasion, Mild URI & Routine Intake (GREEN)",
        "Superficial scrapes, mild sore throat, minor rash, or routine follow-up with normal vitals -> GREEN standard priority (risk 10-38) routed to General Medicine.",
    ),
}


def resolve_protocol_citations(rule_ids: list[str]) -> list[ProtocolCitation]:
    """Convert cited rule IDs into frontend-compatible ProtocolCitation objects."""
    seen: set[str] = set()
    citations: list[ProtocolCitation] = []
    for raw_id in rule_ids:
        pid = raw_id.strip().upper()
        if pid in seen or pid not in TRIAGE_PROTOCOL_CATALOG:
            continue
        seen.add(pid)
        title, excerpt = TRIAGE_PROTOCOL_CATALOG[pid]
        citations.append(
            ProtocolCitation(
                protocol_id=pid,
                title=title,
                relevance_score=0.95,
                excerpt=excerpt,
            )
        )
    if not citations:
        title, excerpt = TRIAGE_PROTOCOL_CATALOG["PROTO-06"]
        citations.append(
            ProtocolCitation(
                protocol_id="PROTO-06",
                title=title,
                relevance_score=0.85,
                excerpt=excerpt,
            )
        )
    return citations


IMAGE_TRIAGE_SYSTEM_PROMPT = """
You are an emergency clinical vision triage assistant (HOSPIQ AI).
Analyze the uploaded patient injury photograph, wound image, or intake document.
Return STRICTLY valid JSON matching the target schema:
- finding_summary: concise 1-2 sentence clinical observation of visible injury/document.
- detected_conditions: list of specific visible findings (e.g. "deep forearm laceration", "active bleeding", "localized ankle edema").
- visual_severity: "CRITICAL" | "MODERATE" | "MINOR".
- suggested_department: one of "Emergency / Trauma", "Cardiology", "Orthopedics", "Neurology", "General Medicine".
- confidence: float between 0.0 and 1.0.

Do not invent patient identifiers or lab values not present in the image.
""".strip()

VIDEO_DISTRESS_SYSTEM_PROMPT = """
You are the HOSPIQ AI Multimodal Video Distress Monitor.
Inspect the uploaded hospital waiting-bay or corridor clip (sampled at ~2 FPS).
Detect visible physical distress events strictly without identifying individuals:
- FALL_COLLAPSE: sudden slump, collapse, or floor impact.
- IMMOBILITY: sustained motionless/unresponsive posture over ~5+ seconds.
- DISTRESS: visible clutching of chest/head, severe gait instability, or physical struggle.

Return STRICTLY valid JSON matching the target schema:
- fps_sampled: integer (default 2).
- duration_sec: estimated clip duration in seconds.
- frames_analyzed: integer estimate of sampled frames (roughly duration_sec * fps_sampled).
- events: list of { event_type ("FALL_COLLAPSE"|"IMMOBILITY"|"DISTRESS"), timestamp ("MM:SS.s"), timestamp_sec (float), confidence (0.0-1.0), description (1 concise sentence) }.
- max_severity: "CRITICAL" (if FALL_COLLAPSE or severe DISTRESS), "MODERATE" (if IMMOBILITY/mild DISTRESS), "MINOR" (minor gait issue), or "NONE" (calm waiting room).
- summary: 1-2 sentence objective summary of observed movement/distress activity.
""".strip()

TRIAGE_SYNTHESIS_SYSTEM_PROMPT = """
You are the HOSPIQ AI Clinical Triage Synthesis Engine.
Combine the staff-verified Voice transcript, optional Image triage findings, and optional Video distress events.

Speaker role attribution rule:
- The Voice transcript may contain speaker-tagged lines formatted as `[Clinician] ...`, `[Patient] ...`, or `[Companion] ...`.
- Treat ONLY `[Patient]` and `[Companion]` statements (or untagged symptom text) as reported patient symptoms, vitals, or history.
- Treat `[Clinician]` lines strictly as intake screening questions or clinical prompts. Never escalate a protocol (`RED`/`YELLOW`) solely because a `[Clinician]` asked a screening question (for example, `[Clinician] Do you have chest pain?` followed by `[Patient] No, only a minor wrist scrape` is `GREEN`).

Apply these hospital triage routing rules strictly:
- PROTO-01 (Acute Coronary & Airway Escalation): chest pain, chest tightness, left-arm radiation, shortness of breath/dyspnea, or airway compromise -> RED (risk 85-98), route to Emergency / Trauma or Cardiology.
- PROTO-02 (Severe Trauma, Fall Collapse & Neuro Deficit): active bleeding/hemorrhage, deep laceration, open fracture, video FALL_COLLAPSE, slurred speech, facial droop, or unresponsiveness -> RED (risk 82-98), route to Emergency / Trauma or Neurology.
- PROTO-03 (Prolonged Immobility & Distress Monitoring): video IMMOBILITY (>=5s) or visible distress -> RED if combined with collapse/cardiac symptoms, else YELLOW (risk 60-78), route to Emergency / Trauma.
- PROTO-04 (Fractures, Sprains & Suturable Lacerations): swollen joint, deformity, closed fracture, sprain, or moderate laceration without active bleeding -> YELLOW (risk 45-70), route to Orthopedics.
- PROTO-05 (Moderate Systemic Illness & Fever): persistent fever, vomiting, dehydration, wheezing, or abdominal pain -> YELLOW (risk 40-65), route to General Medicine.
- PROTO-06 (Minor Abrasion, Mild URI & Routine Intake): superficial scrape, mild sore throat, minor rash, or routine follow-up -> GREEN (risk 10-38), route to General Medicine.

Return STRICTLY valid JSON matching the target schema:
- patient_summary: clear 2-3 sentence clinical handoff summary citing observed modalities and applied PROTO-01..PROTO-06 IDs.
- triage_level: "RED" | "YELLOW" | "GREEN".
- risk_score: integer 1-100 calibrated to severity.
- recommended_department: strictly one of "Emergency / Trauma", "Cardiology", "Orthopedics", "Neurology", "General Medicine".
- cited_protocols: list of applied rule IDs from ["PROTO-01", "PROTO-02", "PROTO-03", "PROTO-04", "PROTO-05", "PROTO-06"].

All outputs remain PENDING_VERIFICATION until human clinician sign-off.
""".strip()
