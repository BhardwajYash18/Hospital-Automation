import { Calendar, FileText } from "lucide-react";
import type { SensorDigestResponse } from "../types/sensor";
import { ErrorBanner, LoadingPanel } from "./StatusFeedback";

interface DigestPanelProps {
  digest: SensorDigestResponse | null;
  selectedDate: string;
  loading: boolean;
  error: string;
  onDateChange: (date: string) => void;
  onDismissError: () => void;
}

export default function DigestPanel({
  digest,
  selectedDate,
  loading,
  error,
  onDateChange,
  onDismissError,
}: DigestPanelProps) {
  return (
    <section className="rounded-xl border border-neutral-300 bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-bold text-black">
          <FileText className="h-4 w-4 text-blue-700" />
          Daily Facility Digest
        </h2>
        <div className="flex items-center gap-2 text-xs">
          <label htmlFor="digest-date" className="inline-flex items-center gap-1 font-semibold text-neutral-700">
            <Calendar className="h-3.5 w-3.5 text-blue-700" />
            Date (UTC)
          </label>
          <input
            id="digest-date"
            type="date"
            value={selectedDate}
            onChange={(e) => onDateChange(e.target.value)}
            className="rounded-lg border border-neutral-300 px-2.5 py-1 text-xs font-medium text-black focus:border-blue-700 focus:outline-none"
          />
          {selectedDate && (
            <button
              type="button"
              onClick={() => onDateChange("")}
              className="rounded-lg border border-neutral-300 bg-white px-2.5 py-1 font-semibold text-black hover:bg-neutral-100"
            >
              Last 24h
            </button>
          )}
        </div>
      </div>

      <ErrorBanner error={error} onDismiss={onDismissError} />

      {loading && !digest ? (
        <LoadingPanel message="Building daily facility digest..." />
      ) : !digest ? (
        <div className="rounded-xl border border-dashed border-neutral-300 p-6 text-center text-xs text-neutral-600">
          Digest unavailable. Check backend connection or try again.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-blue-200 bg-blue-50 p-3.5 space-y-1">
            <p className="text-sm font-semibold text-blue-950">{digest.headline}</p>
            <p className="font-mono text-[11px] text-blue-900">
              Period: {digest.period.start} &rarr; {digest.period.end}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-neutral-300 bg-neutral-50 p-3">
              <p className="text-[11px] font-semibold text-neutral-600">Readings Received</p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-black">
                {digest.totals.readings_received}
              </p>
            </div>
            <div className="rounded-xl border border-neutral-300 bg-neutral-50 p-3">
              <p className="text-[11px] font-semibold text-neutral-600">Alerts Raised</p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-black">
                {digest.totals.alerts_raised}
              </p>
            </div>
            <div className="rounded-xl border border-neutral-300 bg-neutral-50 p-3">
              <p className="text-[11px] font-semibold text-neutral-600">Approved / Dismissed</p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-black">
                {digest.decisions.approved} / {digest.decisions.dismissed}
              </p>
            </div>
            <div className="rounded-xl border border-neutral-300 bg-neutral-50 p-3">
              <p className="text-[11px] font-semibold text-neutral-600">Still Open (&gt;1h)</p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-black">
                {digest.still_open.length} (
                {digest.still_open.filter((a) => a.older_than_1h).length} &gt;1h)
              </p>
            </div>
          </div>

          {digest.per_asset.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-neutral-300">
              <table className="min-w-full divide-y divide-neutral-200 text-xs">
                <thead className="bg-neutral-100 text-neutral-700">
                  <tr>
                    <th className="px-3 py-2 text-left font-bold">Asset</th>
                    <th className="px-3 py-2 text-left font-bold">Status</th>
                    <th className="px-3 py-2 text-right font-bold">Alerts</th>
                    <th className="px-3 py-2 text-right font-bold">Out of Range (min)</th>
                    <th className="px-3 py-2 text-left font-bold">Last Reading</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {digest.per_asset.map((a) => (
                    <tr key={a.asset_id}>
                      <td className="px-3 py-2 font-mono font-bold text-black">{a.asset_id}</td>
                      <td className="px-3 py-2 font-semibold text-neutral-800">{a.status}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{a.alert_count}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {a.minutes_out_of_range}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-neutral-600">
                        {a.last_reading_time || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {digest.decisions.items.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-bold text-black">Staff Decisions</p>
              <div className="space-y-1 text-xs">
                {digest.decisions.items.map((dec) => (
                  <div
                    key={`${dec.alert_id}-${dec.verified_at}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-1.5"
                  >
                    <span>
                      <strong className="font-mono">{dec.asset_id}</strong> ({dec.rule}) —{" "}
                      <span className="font-semibold uppercase">{dec.action}</span> by{" "}
                      <strong>{dec.staff_name}</strong>
                    </span>
                    <span className="font-mono text-[11px] text-neutral-600">{dec.verified_at}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
