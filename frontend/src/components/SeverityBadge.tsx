import { AlertOctagon, AlertTriangle, CheckCircle2, Clock } from "lucide-react";
import type { ApprovalStatus, SeverityLevel } from "../types/hospiq";

const SEVERITY_STYLES: Record<
  SeverityLevel,
  { badge: string; card: string; label: string; Icon: typeof AlertOctagon }
> = {
  Red: {
    badge: "bg-red-100 text-red-800 border-red-300",
    card: "bg-red-50/70 border-red-300",
    label: "Critical",
    Icon: AlertOctagon,
  },
  Amber: {
    badge: "bg-amber-100 text-amber-800 border-amber-300",
    card: "bg-amber-50/70 border-amber-300",
    label: "Warning",
    Icon: AlertTriangle,
  },
  Green: {
    badge: "bg-emerald-100 text-emerald-800 border-emerald-300",
    card: "bg-emerald-50/70 border-emerald-300",
    label: "Verified Match",
    Icon: CheckCircle2,
  },
};

export function getSeverityStyle(severity: SeverityLevel) {
  return SEVERITY_STYLES[severity] || SEVERITY_STYLES.Amber;
}

export function SeverityBadge({
  severity,
  showSubLabel = false,
}: {
  severity: SeverityLevel;
  showSubLabel?: boolean;
}) {
  const cfg = getSeverityStyle(severity);
  const { Icon } = cfg;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${cfg.badge}`}
    >
      <Icon className="h-3.5 w-3.5" />
      <span>{severity}</span>
      {showSubLabel && <span className="font-normal opacity-80">· {cfg.label}</span>}
    </span>
  );
}

const STATUS_LABELS: Record<string, string> = {
  pending_review: "Pending Review",
  verified: "Verified",
  rejected: "Rejected",
};

export function formatVerificationLabel(status: string): string {
  return STATUS_LABELS[status] || status.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function VerificationPill({ status }: { status: ApprovalStatus | string }) {
  const isVerified = status === "verified";
  const isRejected = status === "rejected";
  const cls = isVerified
    ? "bg-emerald-100 text-emerald-800 border-emerald-300"
    : isRejected
      ? "bg-red-100 text-red-800 border-red-300"
      : "bg-amber-100 text-amber-800 border-amber-300";
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${cls}`}>
      {isVerified ? <CheckCircle2 className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
      {formatVerificationLabel(status)}
    </span>
  );
}
