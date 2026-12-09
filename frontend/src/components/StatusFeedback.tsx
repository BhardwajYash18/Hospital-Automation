import { AlertCircle, Loader2, ShieldCheck } from "lucide-react";

export function ErrorBanner({ error, onDismiss }: { error: string; onDismiss?: () => void }) {
  if (!error) return null;
  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border border-red-300 bg-red-50 p-3.5 text-sm text-red-900">
      <div className="flex items-start gap-2.5">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
        <div>
          <p className="font-semibold">Operation Error</p>
          <p className="mt-0.5 text-red-800">{error}</p>
        </div>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="rounded px-2 py-0.5 text-xs font-medium text-red-700 hover:bg-red-100"
        >
          Dismiss
        </button>
      )}
    </div>
  );
}

export function LoadingPanel({ message = "Analyzing with HOSPIQ AI..." }: { message?: string }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-sky-200 bg-sky-50/70 p-8 text-center">
      <Loader2 className="h-7 w-7 animate-spin text-sky-600" />
      <p className="mt-3 text-sm font-medium text-sky-900">{message}</p>
      <p className="mt-1 text-xs text-sky-700">
        Validating Pydantic v2 structured output &amp; persisting traceable hospital_events...
      </p>
    </div>
  );
}

export function ConfidencePill({ confidence }: { confidence?: number }) {
  if (typeof confidence !== "number") return null;
  const pct = Math.round(confidence * 100);
  const tone =
    pct >= 85
      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
      : pct >= 65
        ? "bg-amber-50 text-amber-700 border-amber-200"
        : "bg-red-50 text-red-700 border-red-200";
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${tone}`}>
      <ShieldCheck className="h-3.5 w-3.5" />
      Confidence: {pct}%
    </span>
  );
}
