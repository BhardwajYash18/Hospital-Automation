import { AlertCircle, Loader2, ShieldCheck } from "lucide-react";

export function ErrorBanner({ error, onDismiss }: { error: string; onDismiss?: () => void }) {
  if (!error) return null;
  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border-2 border-black bg-white p-3.5 text-sm text-black">
      <div className="flex items-start gap-2.5">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-black" />
        <div>
          <p className="font-semibold">Operation Error</p>
          <p className="mt-0.5 text-neutral-800">{error}</p>
        </div>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="rounded border border-neutral-300 px-2 py-0.5 text-xs font-medium text-black hover:bg-neutral-100"
        >
          Dismiss
        </button>
      )}
    </div>
  );
}

export function LoadingPanel({ message = "Analyzing with HOSPIQ AI..." }: { message?: string }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-blue-300 bg-blue-50 p-8 text-center">
      <Loader2 className="h-7 w-7 animate-spin text-blue-700" />
      <p className="mt-3 text-sm font-medium text-black">{message}</p>
      <p className="mt-1 text-xs text-blue-900">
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
      ? "bg-blue-700 text-white border-blue-700"
      : pct >= 65
        ? "bg-blue-50 text-blue-900 border-blue-300"
        : "bg-black text-white border-black";
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${tone}`}>
      <ShieldCheck className="h-3.5 w-3.5" />
      Confidence: {pct}%
    </span>
  );
}
