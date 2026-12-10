import { AlertCircle, Loader2, ShieldCheck } from "lucide-react";

export function ErrorBanner({ error, onDismiss }: { error: string; onDismiss?: () => void }) {
  if (!error) return null;
  return (
    <div
      role="alert"
      className="flex items-start justify-between gap-3 rounded-xl border border-red-300 bg-red-50 p-3.5 text-sm text-red-950"
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
        <div>
          <p className="font-semibold">Triage Pipeline Alert</p>
          <p className="mt-0.5 text-xs text-red-900">{error}</p>
        </div>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="rounded-md border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-900 hover:bg-red-100"
        >
          Dismiss
        </button>
      )}
    </div>
  );
}

export function LoadingPanel({ message = "Processing clinical data..." }: { message?: string }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-neutral-300 bg-white p-6 text-center">
      <Loader2 className="h-6 w-6 animate-spin text-blue-700" />
      <p className="mt-2.5 text-sm font-medium text-black">{message}</p>
      <p className="mt-1 text-xs text-neutral-600">
        Running structured validation — output holds at PENDING_VERIFICATION until staff sign-off.
      </p>
    </div>
  );
}

export function ConfidencePill({ confidence }: { confidence?: number }) {
  if (typeof confidence !== "number") return null;
  const pct = Math.round(confidence * 100);
  const tone =
    pct >= 85
      ? "border-emerald-300 bg-emerald-50 text-emerald-900"
      : pct >= 65
        ? "border-amber-300 bg-amber-50 text-amber-900"
        : "border-red-300 bg-red-50 text-red-900";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium tabular-nums ${tone}`}
    >
      <ShieldCheck className="h-3.5 w-3.5" />
      {pct}% confidence
    </span>
  );
}
