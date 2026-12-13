import { Activity, RefreshCw, Thermometer } from "lucide-react";
import type { AssetStatusItem, AssetStatusKind } from "../types/sensor";
import { ErrorBanner, LoadingPanel } from "./StatusFeedback";

const STATUS_CARD_STYLE: Record<
  AssetStatusKind,
  { card: string; badge: string; label: string }
> = {
  CRITICAL: {
    card: "border-red-400 bg-red-50",
    badge: "bg-red-700 text-white",
    label: "CRITICAL",
  },
  WARNING: {
    card: "border-amber-400 bg-amber-50",
    badge: "bg-amber-500 text-slate-950",
    label: "WARNING",
  },
  OK: {
    card: "border-emerald-300 bg-emerald-50/50",
    badge: "bg-emerald-700 text-white",
    label: "OK",
  },
  NO_DATA: {
    card: "border-neutral-300 bg-neutral-50",
    badge: "bg-neutral-700 text-white",
    label: "NO DATA",
  },
};

interface AssetStatusCardsProps {
  assets: AssetStatusItem[];
  loading: boolean;
  error: string;
  onRefresh: () => void;
  onDismissError: () => void;
}

export default function AssetStatusCards({
  assets,
  loading,
  error,
  onRefresh,
  onDismissError,
}: AssetStatusCardsProps) {
  return (
    <section className="rounded-xl border border-neutral-300 bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-bold text-black">
          <Thermometer className="h-4 w-4 text-blue-700" />
          Monitored Facility Assets ({assets.length})
        </h2>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-2.5 py-1 text-xs font-semibold text-black hover:bg-neutral-100 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Sync
        </button>
      </div>

      <ErrorBanner error={error} onDismiss={onDismissError} />

      {loading && assets.length === 0 ? (
        <LoadingPanel message="Loading monitored facility asset statuses..." />
      ) : assets.length === 0 ? (
        <div className="rounded-xl border border-dashed border-neutral-300 p-6 text-center text-xs text-neutral-600">
          No sensor assets registered yet. Run the simulator or register assets via{" "}
          <code>POST /api/v1/sensor/assets</code>.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {assets.map((asset) => {
            const style = STATUS_CARD_STYLE[asset.status];
            const latest = asset.latest_reading;
            return (
              <div
                key={asset.asset_id}
                className={`rounded-xl border p-4 space-y-2.5 ${style.card}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-xs font-bold text-black">{asset.asset_id}</p>
                    <p className="text-xs font-semibold text-neutral-800">{asset.name}</p>
                  </div>
                  <span
                    className={`rounded px-2 py-0.5 text-[10px] font-bold tracking-wide ${style.badge}`}
                  >
                    {style.label}
                  </span>
                </div>

                <div className="flex items-baseline justify-between gap-2 border-t border-neutral-200/80 pt-2">
                  {latest ? (
                    <div>
                      <p className="font-mono text-lg font-bold tabular-nums text-black">
                        {latest.value}
                        {latest.unit ? ` ${latest.unit}` : ""}
                      </p>
                      <p className="text-[11px] text-neutral-700">
                        {latest.metric} · {new Date(latest.ts).toLocaleTimeString()}
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-neutral-600">No readings yet</p>
                  )}
                  <div className="text-right">
                    <span className="inline-flex items-center gap-1 font-mono text-xs font-bold tabular-nums text-black">
                      <Activity className="h-3.5 w-3.5 text-blue-700" />
                      {asset.open_alerts} open
                    </span>
                    {asset.location && (
                      <p className="text-[11px] text-neutral-600">{asset.location}</p>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
