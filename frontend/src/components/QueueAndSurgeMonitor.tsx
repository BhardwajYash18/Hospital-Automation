import {
  AlertTriangle,
  Building2,
  ClipboardCheck,
  Clock,
  FileText,
  RefreshCw,
  ShieldAlert,
  Users,
} from "lucide-react";
import type { RouteKey } from "../config/roleNavigation";
import type { QueueDashboardResponse, TriageRecord } from "../types/hospiq";
import RoleKpiStrip from "./RoleKpiStrip";
import { TriageLevelBadge, TriageStatusPill } from "./SeverityBadge";
import { LoadingPanel } from "./StatusFeedback";

interface QueueAndSurgeMonitorProps {
  dashboard: QueueDashboardResponse | null;
  loading: boolean;
  onRefresh: () => void;
  onSelectRecord: (record: TriageRecord) => void;
  onNavigate?: (key: RouteKey) => void;
}

export default function QueueAndSurgeMonitor({
  dashboard,
  loading,
  onRefresh,
  onSelectRecord,
  onNavigate,
}: QueueAndSurgeMonitorProps) {
  if (loading && !dashboard) {
    return <LoadingPanel message="Loading live department capacity and priority queue..." />;
  }

  const pending = dashboard?.pending_verification ?? [];
  const admitted = dashboard?.admitted_queue ?? [];
  const departments = dashboard?.departments ?? [];
  const surges = dashboard?.active_surges ?? [];
  const auditLogs = dashboard?.audit_logs ?? [];

  return (
    <div className="space-y-6">
      <RoleKpiStrip
        role="DOCTOR"
        refreshTrigger={pending.length + admitted.length}
        onCardAction={(action) => {
          if ((action === "pending_hitl" || action === "critical_cases") && pending.length > 0) {
            onSelectRecord(pending[0]);
          } else if (action === "facility_red_alerts" && onNavigate) {
            onNavigate("sensor");
          } else {
            onRefresh();
          }
        }}
      />

      {/* Surge Banner */}
      {surges.length > 0 && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-400 bg-red-50 px-4 py-3 text-red-950"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
            <div>
              <p className="text-sm font-bold">
                Department Capacity Surge Active ({surges.length} {surges.length === 1 ? "unit" : "units"} &ge; 85%)
              </p>
              <p className="text-xs text-red-900">
                {surges.map((s) => `${s.name} (${s.occupied}/${s.capacity} · ${s.occupancy_pct}%)`).join(" · ")}{" "}
                — Apply PROTO-09 diversion for non-RED patients.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-900 hover:bg-red-100"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      )}

      {/* Department Capacity Bars */}
      <section className="rounded-xl border border-neutral-300 bg-white p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-bold text-black">
            <Building2 className="h-4 w-4 text-blue-700" />
            Department Bay Capacity &amp; Surge Thresholds (85%)
          </h2>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-2.5 py-1 text-xs font-semibold text-black hover:bg-neutral-100"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sync
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {departments.map((dept) => (
            <div
              key={dept.id}
              className={`rounded-xl border p-3.5 space-y-2 ${
                dept.is_surging
                  ? "border-red-400 bg-red-50"
                  : "border-neutral-300 bg-neutral-50"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-bold text-black">{dept.name}</span>
                {dept.is_surging && (
                  <span className="rounded bg-red-700 px-1.5 py-0.5 text-[10px] font-bold text-white">
                    SURGE
                  </span>
                )}
              </div>
              <div className="flex items-baseline justify-between font-mono text-xs tabular-nums">
                <span className="font-bold text-black">
                  {dept.occupied}/{dept.capacity} bays
                </span>
                <span className={dept.is_surging ? "font-bold text-red-800" : "text-neutral-700"}>
                  {dept.occupancy_pct}%
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-neutral-200">
                <div
                  style={{ width: `${Math.min(100, dept.occupancy_pct)}%` }}
                  className={`h-full ${
                    dept.is_surging
                      ? "bg-red-700"
                      : dept.occupancy_pct >= 70
                        ? "bg-amber-500"
                        : "bg-blue-700"
                  }`}
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Pending Verification HITL Gate */}
      <section className="rounded-xl border border-neutral-300 bg-white p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-bold text-black">
            <Clock className="h-4 w-4 text-blue-700" />
            Pending Clinician Verification ({pending.length})
          </h2>
          <span className="text-xs text-neutral-600">
            Blocked from live department queue until approved (PROTO-10)
          </span>
        </div>

        {pending.length === 0 ? (
          <div className="rounded-xl border border-dashed border-neutral-300 p-6 text-center text-xs text-neutral-600">
            No cases awaiting verification. Submit an intake or run Simulate Patient Surge.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {pending.map((item) => (
              <div
                key={item.id}
                className="flex flex-col justify-between gap-3 rounded-xl border border-neutral-300 bg-neutral-50 p-4"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <TriageLevelBadge level={item.triage_level} compact />
                      <span className="font-mono text-xs font-semibold text-blue-800">
                        {item.triage_code}
                      </span>
                    </div>
                    <span className="font-mono text-xs font-bold tabular-nums text-black">
                      Risk {item.risk_score}/100
                    </span>
                  </div>

                  <div>
                    <p className="text-sm font-bold text-black">{item.patient_name}</p>
                    <p className="text-xs text-neutral-700 line-clamp-2">{item.patient_summary}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-200 pt-2.5">
                  <span className="text-xs font-semibold text-blue-900">
                    Target: {item.recommended_department}
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectRecord(item)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                  >
                    <ClipboardCheck className="h-3.5 w-3.5" />
                    Review &amp; Verify
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Priority-Sorted Live Queue */}
      <section className="rounded-xl border border-neutral-300 bg-white p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-bold text-black">
            <Users className="h-4 w-4 text-blue-700" />
            Live Admitted Priority Queue ({admitted.length})
          </h2>
          <span className="text-xs text-neutral-600">
            Sorted RED &rarr; YELLOW &rarr; GREEN, then Risk Score
          </span>
        </div>

        {admitted.length === 0 ? (
          <div className="rounded-xl border border-dashed border-neutral-300 p-6 text-center text-xs text-neutral-600">
            No admitted patients in queue yet. Approve a pending assessment above.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-neutral-300 text-xs">
              <thead className="bg-neutral-100 text-neutral-700">
                <tr>
                  <th className="px-3 py-2.5 text-left font-bold">Priority</th>
                  <th className="px-3 py-2.5 text-left font-bold">Patient</th>
                  <th className="px-3 py-2.5 text-left font-bold">Department</th>
                  <th className="px-3 py-2.5 text-right font-bold">Risk</th>
                  <th className="px-3 py-2.5 text-left font-bold">Verified By</th>
                  <th className="px-3 py-2.5 text-left font-bold">Status</th>
                  <th className="px-3 py-2.5 text-right font-bold">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {admitted.map((item) => (
                  <tr key={item.id} className="hover:bg-neutral-50">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <TriageLevelBadge level={item.triage_level} compact />
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-bold text-black">{item.patient_name}</p>
                      <p className="font-mono text-[11px] text-neutral-600">
                        {item.triage_code} · {item.arrival_mode}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-black">
                      {item.recommended_department}
                      {item.surge_warning && (
                        <AlertTriangle className="ml-1 inline h-3.5 w-3.5 text-red-700" />
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold tabular-nums text-black">
                      {item.risk_score}
                    </td>
                    <td className="px-3 py-2.5 text-neutral-800">{item.verified_by || "—"}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <TriageStatusPill status={item.status} />
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => onSelectRecord(item)}
                        className="rounded border border-neutral-300 bg-white px-2.5 py-1 font-semibold text-black hover:bg-neutral-100"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Audit Log Trail */}
      <section className="rounded-xl border border-neutral-300 bg-white p-5 space-y-3">
        <h2 className="flex items-center gap-2 text-sm font-bold text-black">
          <FileText className="h-4 w-4 text-blue-700" />
          Clinician Sign-Off &amp; Surge Audit Log
        </h2>
        {auditLogs.length === 0 ? (
          <p className="text-xs text-neutral-600">No audit events recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-neutral-300 text-xs">
              <thead className="bg-neutral-100 text-neutral-700">
                <tr>
                  <th className="px-3 py-2 text-left font-bold">Timestamp</th>
                  <th className="px-3 py-2 text-left font-bold">Staff</th>
                  <th className="px-3 py-2 text-left font-bold">Action</th>
                  <th className="px-3 py-2 text-left font-bold">Target</th>
                  <th className="px-3 py-2 text-left font-bold">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-3 py-2 font-mono text-neutral-600 whitespace-nowrap">
                      {log.created_at}
                    </td>
                    <td className="px-3 py-2 font-semibold text-black">{log.staff_name}</td>
                    <td className="px-3 py-2 font-mono text-blue-800">{log.action}</td>
                    <td className="px-3 py-2 font-mono text-black">{log.target_id}</td>
                    <td className="px-3 py-2 text-neutral-700">{log.notes || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
