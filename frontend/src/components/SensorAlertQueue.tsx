import { CheckCircle2, ClipboardCheck, Clock, ShieldAlert } from "lucide-react";
import type { AlertStatusKind, SensorAlert } from "../types/sensor";
import { TriageLevelBadge } from "./SeverityBadge";
import { ErrorBanner, LoadingPanel } from "./StatusFeedback";

function AlertStatusPill({ status }: { status: AlertStatusKind }) {
  if (status === "approved") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
        <CheckCircle2 className="h-3 w-3" />
        Approved
      </span>
    );
  }
  if (status === "dismissed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
        Dismissed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-amber-400 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
      <Clock className="h-3 w-3" />
      Open
    </span>
  );
}

interface SensorAlertQueueProps {
  alerts: SensorAlert[];
  loading: boolean;
  error: string;
  onSelectAlert: (alert: SensorAlert) => void;
  onDismissError: () => void;
}

export default function SensorAlertQueue({
  alerts,
  loading,
  error,
  onSelectAlert,
  onDismissError,
}: SensorAlertQueueProps) {
  const sorted = [...alerts].sort((a, b) => {
    const aOpen = a.status === "open" ? 0 : 1;
    const bOpen = b.status === "open" ? 0 : 1;
    if (aOpen !== bOpen) return aOpen - bOpen;
    return b.detected_ts.localeCompare(a.detected_ts);
  });

  const openCount = sorted.filter((a) => a.status === "open").length;

  return (
    <section className="rounded-xl border border-neutral-300 bg-white p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-bold text-black">
          <ShieldAlert className="h-4 w-4 text-blue-700" />
          Sensor Alert Queue ({openCount} open / {sorted.length} total)
        </h2>
        <span className="text-xs text-neutral-600">Open alerts first, then newest first</span>
      </div>

      <ErrorBanner error={error} onDismiss={onDismissError} />

      {loading && alerts.length === 0 ? (
        <LoadingPanel message="Loading sensor alerts..." />
      ) : sorted.length === 0 ? (
        <div className="rounded-xl border border-dashed border-neutral-300 p-6 text-center text-xs text-neutral-600">
          No sensor alerts recorded yet. Click <strong>Run detection</strong> after ingesting readings.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-neutral-300 text-xs">
            <thead className="bg-neutral-100 text-neutral-700">
              <tr>
                <th className="px-3 py-2.5 text-left font-bold">Priority</th>
                <th className="px-3 py-2.5 text-left font-bold">Asset &amp; Check</th>
                <th className="px-3 py-2.5 text-left font-bold">Message</th>
                <th className="px-3 py-2.5 text-left font-bold">Detected</th>
                <th className="px-3 py-2.5 text-left font-bold">Status</th>
                <th className="px-3 py-2.5 text-right font-bold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {sorted.map((alert) => (
                <tr key={alert.id} className="hover:bg-neutral-50">
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <TriageLevelBadge level={alert.triage_level} compact />
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <p className="font-mono font-bold text-black">{alert.asset_id}</p>
                    <p className="text-[11px] text-neutral-600">
                      {alert.metric} · {alert.rule}
                    </p>
                  </td>
                  <td className="px-3 py-2.5 text-neutral-900 max-w-md">{alert.message}</td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-neutral-600 whitespace-nowrap">
                    {alert.detected_ts}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <AlertStatusPill status={alert.status} />
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onSelectAlert(alert)}
                      className={
                        alert.status === "open"
                          ? "inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                          : "rounded border border-neutral-300 bg-white px-2.5 py-1 text-xs font-semibold text-black hover:bg-neutral-100"
                      }
                    >
                      {alert.status === "open" ? (
                        <>
                          <ClipboardCheck className="h-3.5 w-3.5" />
                          Review &amp; Verify
                        </>
                      ) : (
                        "Inspect"
                      )}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
