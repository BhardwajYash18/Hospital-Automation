import {
  AlertTriangle,
  Building2,
  ChevronRight,
  ClipboardCheck,
  Clock,
  History,
  Users,
} from "lucide-react";
import { useState } from "react";
import type {
  AuditLogItem,
  DepartmentStatus,
  TriageRecord,
} from "../types/hospiq";
import { TriageLevelBadge, TriageStatusPill } from "./SeverityBadge";

interface LiveQueuePanelProps {
  pending: TriageRecord[];
  admitted: TriageRecord[];
  departments: DepartmentStatus[];
  auditLogs: AuditLogItem[];
  onInspectRecord: (rec: TriageRecord) => void;
}

export default function LiveQueuePanel({
  pending,
  admitted,
  departments,
  auditLogs,
  onInspectRecord,
}: LiveQueuePanelProps) {
  const [showAudit, setShowAudit] = useState(false);

  return (
    <div className="space-y-5">
      {/* Pending HITL Verification Strip */}
      <section className="rounded-2xl border border-amber-300 bg-amber-50/70 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-amber-800" />
            <h2 className="text-sm font-bold text-slate-900">
              Pending HITL Verification ({pending.length})
            </h2>
          </div>
          <span className="text-[11px] font-medium text-amber-900">
            Blocked from department queue until clinician approval
          </span>
        </div>

        {pending.length === 0 ? (
          <div className="rounded-xl border border-amber-200/80 bg-white/80 px-4 py-3 text-xs text-slate-600">
            No pending AI assessments. Submit a multimodal intake or click{" "}
            <strong>Simulate Patient Surge</strong> to review a new case.
          </div>
        ) : (
          <div className="space-y-2">
            {pending.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onInspectRecord(item)}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-amber-300 bg-white px-4 py-3 text-left transition hover:border-amber-500"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <TriageLevelBadge level={item.triage_level} compact />
                    <span className="font-mono text-xs font-bold tabular-nums text-slate-800">
                      Risk {item.risk_score}
                    </span>
                    <span className="text-sm font-bold text-slate-900 truncate">
                      {item.patient_name}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {item.triage_code}
                    </span>
                  </div>
                  <p className="line-clamp-1 text-xs text-slate-600">{item.patient_summary}</p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white">
                  Review
                  <ChevronRight className="h-3.5 w-3.5" />
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Department Capacity & Surge Monitor */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-sky-700" />
            <h2 className="text-sm font-bold text-slate-900">Department Capacity Monitor</h2>
          </div>
          <span className="text-[11px] text-slate-500">Surge Alert &ge; 85% load</span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {departments.map((dept) => {
            const barColor = dept.is_surging
              ? "bg-red-600"
              : dept.occupancy_pct >= 70
                ? "bg-amber-500"
                : "bg-sky-700";
            return (
              <div
                key={dept.id}
                className={`rounded-xl border p-3 ${
                  dept.is_surging
                    ? "border-red-300 bg-red-50/70"
                    : "border-slate-200 bg-slate-50/50"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900">{dept.name}</span>
                  <div className="flex items-center gap-1.5">
                    {dept.is_surging && (
                      <span className="inline-flex items-center gap-1 rounded bg-red-700 px-1.5 py-0.5 text-[10px] font-bold text-white">
                        <AlertTriangle className="h-2.5 w-2.5" />
                        SURGE
                      </span>
                    )}
                    <span className="font-mono text-xs font-semibold tabular-nums text-slate-800">
                      {dept.occupied}/{dept.capacity} ({dept.occupancy_pct}%)
                    </span>
                  </div>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    style={{ width: `${Math.min(100, dept.occupancy_pct)}%` }}
                    className={`h-full transition-all ${barColor}`}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Priority-Sorted Live Admitted Queue */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-sky-700" />
            <h2 className="text-sm font-bold text-slate-900">
              Live Department Queue ({admitted.length})
            </h2>
          </div>
          <span className="text-[11px] font-medium text-slate-500">
            Sorted RED &rarr; YELLOW &rarr; GREEN, then Risk Score
          </span>
        </div>

        {admitted.length === 0 ? (
          <div className="px-5 py-10 text-center text-xs text-slate-500">
            No admitted patients in queue yet. Verify a pending intake or click{" "}
            <strong>Simulate Patient Surge</strong>.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {admitted.map((rec) => (
              <div
                key={rec.id}
                onClick={() => onInspectRecord(rec)}
                className="flex cursor-pointer flex-col gap-2 px-5 py-3.5 transition hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <TriageLevelBadge level={rec.triage_level} compact />
                    <span className="font-mono text-xs font-bold tabular-nums text-slate-800">
                      {rec.risk_score}/100
                    </span>
                    <span className="text-sm font-bold text-slate-900">{rec.patient_name}</span>
                    <span className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-800">
                      {rec.recommended_department}
                    </span>
                  </div>
                  <p className="line-clamp-2 text-xs text-slate-600">{rec.patient_summary}</p>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    <span className="font-mono">{rec.triage_code}</span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1">
                      <ClipboardCheck className="h-3 w-3 text-emerald-700" />
                      Signed by {rec.verified_by || "Clinician"}
                    </span>
                    {rec.cited_protocols.slice(0, 2).map((p) => (
                      <span
                        key={p.protocol_id}
                        className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-600"
                      >
                        {p.protocol_id}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="shrink-0">
                  <TriageStatusPill status={rec.status} />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Audit Trail Toggle */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <button
          type="button"
          onClick={() => setShowAudit((v) => !v)}
          className="flex w-full items-center justify-between px-5 py-3 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <span className="flex items-center gap-2">
            <History className="h-4 w-4 text-slate-500" />
            Clinician Audit Trail ({auditLogs.length})
          </span>
          <span className="text-sky-700">{showAudit ? "Hide" : "Show"}</span>
        </button>
        {showAudit && (
          <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto border-t border-slate-200 px-5 py-2">
            {auditLogs.map((log) => (
              <div key={log.id} className="flex items-start justify-between gap-3 py-2 text-xs">
                <div>
                  <span className="font-semibold text-slate-900">{log.staff_name}</span>{" "}
                  <span className="font-mono text-[11px] text-sky-800">{log.action}</span>{" "}
                  <span className="font-mono text-[11px] text-slate-500">({log.target_id})</span>
                  {log.notes && <p className="text-[11px] text-slate-600">{log.notes}</p>}
                </div>
                <span className="shrink-0 font-mono text-[10px] text-slate-400">
                  {log.created_at.replace("T", " ").replace("Z", "")}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
