import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  FileImage,
  Mic,
  ShieldAlert,
  UserCheck,
  Video,
  X,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { fetchFacilityRedAlerts, verifyTriageEvent } from "../api/hospiqApi";
import type {
  DepartmentName,
  FacilityRedAlertSummary,
  TriageLevel,
  TriageRecord,
} from "../types/hospiq";
import { TriageLevelBadge, TriageStatusPill, VisualSeverityBadge } from "./SeverityBadge";
import { ErrorBanner } from "./StatusFeedback";

const DEPARTMENTS: DepartmentName[] = [
  "Emergency / Trauma",
  "Cardiology",
  "Orthopedics",
  "Neurology",
  "General Medicine",
];

const TRIAGE_LEVELS: TriageLevel[] = ["RED", "YELLOW", "GREEN"];

interface HitlVerificationDrawerProps {
  record: TriageRecord | null;
  staffName: string;
  canApprove?: boolean;
  onClose: () => void;
  onVerified: (updated: TriageRecord) => void;
}

export default function HitlVerificationDrawer({
  record,
  staffName,
  canApprove = true,
  onClose,
  onVerified,
}: HitlVerificationDrawerProps) {
  const [triageLevel, setTriageLevel] = useState<TriageLevel>("YELLOW");
  const [department, setDepartment] = useState<DepartmentName>("General Medicine");
  const [clinicianNotes, setClinicianNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [facilityRedAlerts, setFacilityRedAlerts] = useState<FacilityRedAlertSummary[]>([]);

  useEffect(() => {
    if (!record) return;
    setTriageLevel(record.triage_level);
    setDepartment(record.recommended_department);
    setClinicianNotes(record.clinician_notes || "");
    setError("");
    let active = true;
    void fetchFacilityRedAlerts()
      .then((items) => {
        if (active) setFacilityRedAlerts(items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [record]);

  if (!record) return null;

  const isPending = record.status === "PENDING_VERIFICATION";

  const handleDecision = async (action: "admit" | "dismiss") => {
    setSubmitting(true);
    setError("");
    try {
      const updated = await verifyTriageEvent(record.id, {
        action,
        staff_name: staffName,
        triage_level: triageLevel,
        recommended_department: department,
        clinician_notes: clinicianNotes.trim() || undefined,
      });
      onVerified(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification request failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50"
      role="dialog"
      aria-modal="true"
      aria-labelledby="hitl-drawer-title"
    >
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-neutral-300 bg-white text-black">
        {/* Drawer Header */}
        <div className="flex items-start justify-between gap-4 border-b border-neutral-300 px-6 py-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-semibold text-blue-800">
                {record.triage_code} · {record.patient_code}
              </span>
              <TriageStatusPill status={record.status} />
            </div>
            <h2 id="hitl-drawer-title" className="text-lg font-bold tracking-tight text-black">
              {record.patient_name}
            </h2>
            <p className="text-xs text-neutral-600">
              {record.age !== null ? `${record.age}y` : "Age N/A"}
              {record.sex ? ` · ${record.sex}` : ""} · Arrival: {record.arrival_mode} · Created{" "}
              {record.created_at}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-neutral-300 p-1.5 text-neutral-700 hover:bg-neutral-100 hover:text-black"
            aria-label="Close verification drawer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Clinical Evidence Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          <ErrorBanner error={error} onDismiss={() => setError("")} />

          {record.surge_warning && (
            <div className="flex items-start gap-2.5 rounded-xl border border-red-300 bg-red-50 p-3.5 text-xs text-red-950">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
              <div>
                <p className="font-bold">Department Surge Active (PROTO-09)</p>
                <p className="mt-0.5">
                  {record.surge_message ||
                    `${record.recommended_department} exceeds 85% capacity. Evaluate diversion or overflow bay.`}
                </p>
              </div>
            </div>
          )}

          {facilityRedAlerts.length > 0 && (
            <div className="flex items-start gap-2.5 rounded-xl border border-red-300 bg-red-50 p-3.5 text-xs text-red-950">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
              <div>
                <p className="font-bold">
                  Active Facility RED Sensor Alert ({facilityRedAlerts.length})
                </p>
                <p className="mt-0.5">
                  {facilityRedAlerts
                    .slice(0, 3)
                    .map((a) => `${a.asset_name} (${a.location}): ${a.message}`)
                    .join(" · ")}
                </p>
              </div>
            </div>
          )}

          {/* Risk Score & Recommended Priority */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-neutral-300 bg-neutral-50 p-4">
              <div className="flex items-center justify-between text-xs font-semibold text-neutral-700">
                <span>Composite Risk Score</span>
                <span className="font-mono text-base font-bold tabular-nums text-black">
                  {record.risk_score} / 100
                </span>
              </div>
              <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-neutral-200">
                <div
                  style={{ width: `${Math.min(100, Math.max(1, record.risk_score))}%` }}
                  className={`h-full ${
                    record.risk_score >= 75
                      ? "bg-red-700"
                      : record.risk_score >= 42
                        ? "bg-amber-500"
                        : "bg-emerald-700"
                  }`}
                />
              </div>
            </div>

            <div className="rounded-xl border border-neutral-300 bg-neutral-50 p-4 flex flex-col justify-between">
              <span className="text-xs font-semibold text-neutral-700">
                AI Recommended Priority &amp; Routing
              </span>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <TriageLevelBadge level={record.triage_level} />
                <span className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-900">
                  {record.recommended_department}
                </span>
              </div>
            </div>
          </div>

          {/* Synthesis Summary */}
          <section className="space-y-1.5">
            <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-neutral-700">
              <ClipboardList className="h-3.5 w-3.5 text-blue-700" />
              AI Clinical Synthesis
            </h3>
            <p className="rounded-xl border border-neutral-300 bg-white p-3.5 text-sm leading-relaxed text-neutral-900">
              {record.patient_summary}
            </p>
          </section>

          {/* Retrieved Hospital Protocols */}
          {record.cited_protocols.length > 0 && (
            <section className="space-y-2">
              <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-neutral-700">
                <BookOpen className="h-3.5 w-3.5 text-blue-700" />
                Cited Triage Protocols (triage_protocols.md)
              </h3>
              <div className="space-y-2">
                {record.cited_protocols.map((proto) => (
                  <div
                    key={proto.protocol_id}
                    className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-blue-950">
                        {proto.protocol_id} · {proto.title}
                      </span>
                      <span className="font-mono text-[11px] font-semibold tabular-nums text-blue-800">
                        Match {Math.round(proto.relevance_score * 100)}%
                      </span>
                    </div>
                    <p className="mt-1 text-neutral-800">{proto.excerpt}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Multimodal Evidence Breakdown */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-neutral-700">
              Modality Evidence Inputs
            </h3>

            {record.voice_transcript && (
              <div className="rounded-xl border border-neutral-300 bg-neutral-50 p-3 text-xs space-y-1">
                <p className="flex items-center gap-1.5 font-semibold text-black">
                  <Mic className="h-3.5 w-3.5 text-blue-700" />
                  Verified Voice Intake
                </p>
                <p className="text-neutral-800">{record.voice_transcript}</p>
              </div>
            )}

            {record.image_finding && (
              <div className="rounded-xl border border-neutral-300 bg-neutral-50 p-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-black">
                    <FileImage className="h-3.5 w-3.5 text-blue-700" />
                    Clinical Vision Triage
                  </span>
                  <VisualSeverityBadge severity={record.image_finding.visual_severity} />
                </div>
                <p className="text-neutral-800">{record.image_finding.finding_summary}</p>
                {record.image_finding.detected_conditions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {record.image_finding.detected_conditions.map((cond) => (
                      <span
                        key={cond}
                        className="rounded border border-neutral-300 bg-white px-2 py-0.5 text-[11px] font-medium text-neutral-800"
                      >
                        {cond}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {record.video_events && (
              <div className="rounded-xl border border-neutral-300 bg-neutral-50 p-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-black">
                    <Video className="h-3.5 w-3.5 text-blue-700" />
                    OpenCV Video Distress Heuristics
                  </span>
                  <VisualSeverityBadge severity={record.video_events.max_severity} />
                </div>
                <p className="text-neutral-800">{record.video_events.summary}</p>
                {record.video_events.events.length > 0 && (
                  <div className="space-y-1 pt-1">
                    {record.video_events.events.map((ev, idx) => (
                      <div
                        key={`${ev.event_type}-${idx}`}
                        className="flex items-center justify-between gap-2 rounded border border-neutral-300 bg-white px-2.5 py-1"
                      >
                        <span className="font-mono font-semibold text-black">
                          [{ev.timestamp}] {ev.event_type}
                        </span>
                        <span className="text-neutral-700">{ev.description}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Editable Clinician HITL Override Form */}
          <section className="rounded-xl border border-neutral-300 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-black">
                <UserCheck className="h-4 w-4 text-blue-700" />
                {isPending ? "Clinician Sign-Off Controls" : "Verification Record"}
              </h3>
              <span className="text-xs font-medium text-neutral-600">
                Reviewer: <strong className="text-black">{record.verified_by || staffName}</strong>
              </span>
            </div>

            {isPending ? (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-neutral-700">
                      Triage Level Override
                    </label>
                    <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                      {TRIAGE_LEVELS.map((lvl) => {
                        const selected = triageLevel === lvl;
                        const activeCls =
                          lvl === "RED"
                            ? "border-red-800 bg-red-700 text-white"
                            : lvl === "YELLOW"
                              ? "border-amber-600 bg-amber-500 text-slate-950"
                              : "border-emerald-800 bg-emerald-700 text-white";
                        return (
                          <button
                            key={lvl}
                            type="button"
                            onClick={() => setTriageLevel(lvl)}
                            className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                              selected
                                ? activeCls
                                : "border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-100"
                            }`}
                          >
                            {lvl}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="hitl-dept-select"
                      className="block text-xs font-semibold text-neutral-700"
                    >
                      Admitting Department
                    </label>
                    <select
                      id="hitl-dept-select"
                      value={department}
                      onChange={(e) => setDepartment(e.target.value as DepartmentName)}
                      className="mt-1.5 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-semibold text-black focus:border-blue-700 focus:outline-none"
                    >
                      {DEPARTMENTS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="hitl-notes"
                    className="block text-xs font-semibold text-neutral-700"
                  >
                    Clinician Sign-Off Notes (Optional)
                  </label>
                  <textarea
                    id="hitl-notes"
                    rows={2}
                    value={clinicianNotes}
                    onChange={(e) => setClinicianNotes(e.target.value)}
                    placeholder="Document bay assignment, physical exam findings, or override rationale..."
                    className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-xs text-black focus:border-blue-700 focus:outline-none"
                  />
                </div>
              </>
            ) : (
              <div className="space-y-1 text-xs text-neutral-700">
                <p>
                  Decision recorded by <strong className="text-black">{record.verified_by}</strong> at{" "}
                  <span className="font-mono">{record.verified_at || "N/A"}</span>
                </p>
                {record.clinician_notes && (
                  <p className="rounded bg-neutral-100 p-2 text-neutral-900">
                    Notes: {record.clinician_notes}
                  </p>
                )}
              </div>
            )}
          </section>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-300 bg-neutral-50 px-6 py-4">
          <div className="flex items-center gap-1.5 text-xs text-neutral-600">
            <AlertTriangle className="h-3.5 w-3.5 text-blue-700" />
            <span>PROTO-10: Staff sign-off logged to audit_logs</span>
          </div>

          {isPending ? (
            canApprove ? (
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleDecision("dismiss")}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-400 bg-white px-4 py-2 text-xs font-semibold text-black hover:bg-neutral-100 disabled:opacity-50"
                >
                  <XCircle className="h-4 w-4" />
                  Dismiss
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleDecision("admit")}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {submitting ? "Saving..." : "Approve & Admit"}
                </button>
              </div>
            ) : (
              <span className="rounded-lg border border-[#D99A28]/40 bg-[#D99A28]/10 px-3 py-1.5 text-xs font-semibold text-[#9a6b13]">
                Awaiting authorized Doctor sign-off to Approve & Admit
              </span>
            )
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-black px-4 py-2 text-xs font-semibold text-white hover:bg-neutral-800"
            >
              Close
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
