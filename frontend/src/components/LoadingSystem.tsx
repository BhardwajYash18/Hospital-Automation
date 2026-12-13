import { Activity, AlertCircle, CheckCircle2, Loader2, Sparkles, X } from "lucide-react";

export function AppLoader({
  error,
  onRetry,
}: {
  error?: string;
  onRetry?: () => void;
}) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-gradient-to-br from-[#0F1F38] via-[#142B4D] to-[#1E40AF] text-white px-6">
      <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-white/10 backdrop-blur-md p-8 text-center shadow-2xl space-y-5">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#2563EB] shadow-lg shadow-blue-900/40">
          <Activity className="h-7 w-7 text-white animate-pulse motion-reduce:animate-none" />
        </div>

        <div className="space-y-1">
          <h1 className="text-lg font-bold tracking-tight">Initializing HOSPIQ AI...</h1>
          <p className="text-xs text-blue-100/80">Preparing your clinical workspace</p>
        </div>

        {/* Animated medical pulse bar */}
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
          <div className="h-full w-1/2 rounded-full bg-[#60A5FA] animate-pulse motion-reduce:animate-none" />
        </div>

        {error ? (
          <div className="rounded-lg border border-red-300/40 bg-red-500/20 p-3 text-xs text-red-100 space-y-2">
            <div className="flex items-center justify-center gap-1.5 font-semibold">
              <AlertCircle className="h-4 w-4" />
              <span>{error}</span>
            </div>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#142B4D] hover:bg-blue-50"
              >
                Retry Connection
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-center gap-2 text-xs text-blue-100/90">
            <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />
            <span>Verifying session & clinical configuration</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function ButtonLoader({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
      <span>{label}</span>
    </span>
  );
}

export function SkeletonCard({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="h-24 rounded-xl border border-[#D8E3F2] bg-white p-4 space-y-2.5 animate-pulse motion-reduce:animate-none"
        >
          <div className="h-3 w-24 rounded bg-[#EFF6FF]" />
          <div className="h-6 w-16 rounded bg-[#D8E3F2]" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonTable({ rows = 4 }: { rows?: number }) {
  return (
    <div className="rounded-xl border border-[#D8E3F2] bg-white p-5 space-y-3 animate-pulse motion-reduce:animate-none">
      <div className="h-4 w-48 rounded bg-[#EFF6FF]" />
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-9 w-full rounded-lg bg-[#F5F8FF]" />
      ))}
    </div>
  );
}

export function AILoadingIndicator({
  label,
  steps,
  activeStep,
}: {
  label: string;
  steps?: string[];
  activeStep?: number;
}) {
  return (
    <div className="rounded-xl border border-[#D8E3F2] bg-[#EFF6FF] p-4 space-y-2.5">
      <div className="flex items-center gap-2 text-xs font-bold text-[#1E40AF]">
        <Sparkles className="h-4 w-4 text-[#2563EB] animate-pulse motion-reduce:animate-none" />
        <span>{label}</span>
      </div>
      {steps && steps.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
          {steps.map((step, idx) => {
            const done = activeStep !== undefined && idx < activeStep;
            const current = activeStep === idx;
            return (
              <div
                key={step}
                className={`flex items-center gap-1.5 rounded px-2 py-1 ${
                  current
                    ? "bg-[#2563EB] text-white font-semibold"
                    : done
                    ? "bg-white text-[#1E40AF]"
                    : "bg-white/60 text-[#64748B]"
                }`}
              >
                {current ? (
                  <Loader2 className="h-3 w-3 animate-spin shrink-0" />
                ) : done ? (
                  <CheckCircle2 className="h-3 w-3 shrink-0" />
                ) : (
                  <span className="h-1.5 w-1.5 rounded-full bg-current shrink-0" />
                )}
                <span>{step}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ToastNotification({
  message,
  tone = "info",
  onDismiss,
}: {
  message: string;
  tone?: "info" | "success" | "error";
  onDismiss?: () => void;
}) {
  if (!message) return null;
  const styles =
    tone === "error"
      ? "border-red-200 bg-red-50 text-red-800"
      : tone === "success"
      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
      : "border-[#D8E3F2] bg-[#EFF6FF] text-[#1E40AF]";
  return (
    <div className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-semibold shadow-sm animate-fade-in-up ${styles}`}>
      <div className="flex items-center gap-2">
        {tone === "error" ? (
          <AlertCircle className="h-4 w-4 shrink-0" />
        ) : (
          <CheckCircle2 className="h-4 w-4 shrink-0" />
        )}
        <span>{message}</span>
      </div>
      {onDismiss && (
        <button type="button" onClick={onDismiss} className="rounded p-0.5 hover:bg-black/5">
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
