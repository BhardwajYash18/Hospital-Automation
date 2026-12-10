import { AlertOctagon, AlertTriangle, CheckCircle2, Clock, ShieldCheck } from "lucide-react";
import type { TriageLevel, TriageStatus, VideoMaxSeverity, VisualSeverity } from "../types/hospiq";

export function TriageLevelBadge({
  level,
  compact = false,
}: {
  level: TriageLevel;
  compact?: boolean;
}) {
  const cfg: Record<
    TriageLevel,
    { cls: string; label: string; Icon: typeof AlertOctagon }
  > = {
    RED: {
      cls: "bg-red-700 text-white border-red-800",
      label: "IMMEDIATE",
      Icon: AlertOctagon,
    },
    YELLOW: {
      cls: "bg-amber-500 text-slate-950 border-amber-600",
      label: "URGENT",
      Icon: AlertTriangle,
    },
    GREEN: {
      cls: "bg-emerald-700 text-white border-emerald-800",
      label: "STANDARD",
      Icon: CheckCircle2,
    },
  };
  const { cls, label, Icon } = cfg[level];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-bold tracking-tight ${cls}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span>{level}</span>
      {!compact && <span className="font-medium opacity-90">· {label}</span>}
    </span>
  );
}

export function VisualSeverityBadge({
  severity,
}: {
  severity: VisualSeverity | VideoMaxSeverity;
}) {
  const styles: Record<string, { cls: string; Icon: typeof AlertOctagon }> = {
    CRITICAL: {
      cls: "bg-red-50 text-red-900 border-red-300",
      Icon: AlertOctagon,
    },
    MODERATE: {
      cls: "bg-amber-50 text-amber-900 border-amber-300",
      Icon: AlertTriangle,
    },
    MINOR: {
      cls: "bg-emerald-50 text-emerald-900 border-emerald-300",
      Icon: CheckCircle2,
    },
    NONE: {
      cls: "bg-slate-100 text-slate-700 border-slate-300",
      Icon: ShieldCheck,
    },
  };
  const cfg = styles[severity] || styles.NONE;
  const { Icon } = cfg;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${cfg.cls}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span>{severity}</span>
    </span>
  );
}

export function TriageStatusPill({ status }: { status: TriageStatus }) {
  if (status === "ADMITTED") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
        <CheckCircle2 className="h-3 w-3" />
        Admitted
      </span>
    );
  }
  if (status === "DISMISSED") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
        Dismissed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-amber-400 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
      <Clock className="h-3 w-3" />
      Pending HITL Verification
    </span>
  );
}
