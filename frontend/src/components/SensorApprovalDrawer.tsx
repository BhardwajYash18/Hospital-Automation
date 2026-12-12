import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  UserCheck,
  X,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError } from "../api/client";
import { verifySensorAlert } from "../api/sensorApi";
import type { SensorAlert } from "../types/sensor";
import { TriageLevelBadge } from "./SeverityBadge";
import { ErrorBanner } from "./StatusFeedback";

interface SensorApprovalDrawerProps {
  alert: SensorAlert | null;
  staffName: string;
  onClose: () => void;
  onVerified: (updated: SensorAlert) => void;
  onRefreshAfterError: () => void;
}

export default function SensorApprovalDrawer({
  alert,
  staffName,
  onClose,
  onVerified,
  onRefreshAfterError,
}: SensorApprovalDrawerProps) {
  const [reviewerName, setReviewerName] = useState(staffName);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!alert) return;
    setReviewerName(staffName);
    setNotes(alert.notes || "");
    setError("");
    setSubmitting(false);
  }, [alert, staffName]);

  if (!alert) return null;

  const isOpen = alert.status === "open";

  const handleDecision = async (action: "approve" | "dismiss") => {
    const trimmedName = reviewerName.trim();
    if (!trimmedName) {
      setError("Staff name is required to record an audit decision.");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      const updated = await verifySensorAlert(alert.id, {
        action,
        staff_name: trimmedName,
        notes: notes.trim() || undefined,
      });
      onVerified(updated);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError(
          `Already verified (409 Conflict): ${err.message} The alert queue has been refreshed.`
        );
        onRefreshAfterError();
      } else if (err instanceof ApiError && err.status === 404) {
        setError(
          `Alert not found (404): ${err.message} The alert queue has been refreshed.`
        );
        onRefreshAfterError();
      } else {
        setError(err instanceof Error ? err.message : "Alert verification request failed.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sensor-drawer-title"
    >
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-neutral-300 bg-white text-black">
        {/* Drawer Header */}
        <div className="flex items-start justify-between gap-4 border-b border-neutral-300 px-6 py-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-semibold text-blue-800">
                ALERT #{alert.id} · {alert.asset_id}
              </span>
              <TriageLevelBadge level={alert.triage_level} />
              <span className="rounded-full border border-neutral-300 bg-neutral-100 px-2.5 py-0.5 text-[11px] font-semibold uppercase text-neutral-800">
                {alert.status}
              </span>
            </div>
            <h2 id="sensor-drawer-title" className="text-lg font-bold tracking-tight text-black">
              {alert.metric} · {alert.rule}
            </h2>
            <p className="text-xs text-neutral-600">
              Detected <span className="font-mono">{alert.detected_ts}</span>
              {alert.peak_value !== null ? ` · Peak: ${alert.peak_value}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-neutral-300 p-1.5 text-neutral-700 hover:bg-neutral-100 hover:text-black"
            aria-label="Close alert verification drawer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Evidence & Form Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          <ErrorBanner error={error} onDismiss={() => setError("")} />

          <section className="space-y-1.5">
            <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-neutral-700">
              <ClipboardList className="h-3.5 w-3.5 text-blue-700" />
              Alert Summary
            </h3>
            <p className="rounded-xl border border-neutral-300 bg-neutral-50 p-3.5 text-sm text-neutral-900">
              {alert.message}
            </p>
            <div className="flex flex-wrap gap-4 pt-1 text-xs text-neutral-600">
              <span>
                Start: <strong className="font-mono text-black">{alert.start_ts}</strong>
              </span>
              <span>
                End: <strong className="font-mono text-black">{alert.end_ts || "Ongoing"}</strong>
              </span>
            </div>
          </section>

          <section className="space-y-2">
            <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-neutral-700">
              <Activity className="h-3.5 w-3.5 text-blue-700" />
              Evidence Readings ({alert.evidence.length})
            </h3>
            {alert.evidence.length === 0 ? (
              <p className="rounded-xl border border-dashed border-neutral-300 p-4 text-xs text-neutral-600">
                No evidence readings attached to this alert.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-neutral-300">
                <table className="min-w-full divide-y divide-neutral-200 text-xs">
                  <thead className="bg-neutral-100 text-neutral-700">
                    <tr>
                      <th className="px-3 py-2 text-left font-bold">Timestamp</th>
                      <th className="px-3 py-2 text-right font-bold">Value ({alert.metric})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 bg-white">
                    {alert.evidence.map((pt, idx) => (
                      <tr key={`${pt.ts}-${idx}`}>
                        <td className="px-3 py-1.5 font-mono text-neutral-700">{pt.ts}</td>
                        <td className="px-3 py-1.5 text-right font-mono font-bold tabular-nums text-black">
                          {pt.value}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-neutral-300 bg-white p-4 space-y-3">
            <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-black">
              <UserCheck className="h-4 w-4 text-blue-700" />
              {isOpen ? "Staff Sign-Off Controls" : "Verification Record"}
            </h3>

            {isOpen ? (
              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="sensor-staff-name"
                    className="block text-xs font-semibold text-neutral-700"
                  >
                    Staff Name (Required)
                  </label>
                  <input
                    id="sensor-staff-name"
                    type="text"
                    required
                    value={reviewerName}
                    onChange={(e) => setReviewerName(e.target.value)}
                    placeholder="Enter your name for the audit log"
                    className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-xs font-medium text-black focus:border-blue-700 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="sensor-verify-notes"
                    className="block text-xs font-semibold text-neutral-700"
                  >
                    Notes (Optional)
                  </label>
                  <textarea
                    id="sensor-verify-notes"
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Document fridge check, seal inspection, or corrective action..."
                    className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-xs text-black focus:border-blue-700 focus:outline-none"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-1 text-xs text-neutral-700">
                <p>
                  Decision recorded by <strong className="text-black">{alert.verified_by}</strong> at{" "}
                  <span className="font-mono">{alert.verified_at || "N/A"}</span>
                </p>
                {alert.notes && (
                  <p className="rounded bg-neutral-100 p-2 text-neutral-900">Notes: {alert.notes}</p>
                )}
              </div>
            )}
          </section>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-300 bg-neutral-50 px-6 py-4">
          <div className="flex items-center gap-1.5 text-xs text-neutral-600">
            <AlertTriangle className="h-3.5 w-3.5 text-blue-700" />
            <span>Demo audit: records typed staff name to audit_logs</span>
          </div>

          {isOpen ? (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleDecision("dismiss")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-400 bg-white px-4 py-2 text-xs font-semibold text-black hover:bg-neutral-100 disabled:opacity-50"
              >
                <XCircle className="h-4 w-4" />
                {submitting ? "Saving..." : "Dismiss"}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleDecision("approve")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                {submitting ? "Saving..." : "Approve"}
              </button>
            </div>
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
