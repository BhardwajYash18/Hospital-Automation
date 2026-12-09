import { AlertOctagon, AlertTriangle, CheckCircle2, Clock } from "lucide-react";
import type { ApprovalStatus, SeverityLevel } from "../types/hospiq";

const SEVERITY_STYLES: Record<
  SeverityLevel,
  { badge: string; card: string; label: string; Icon: typeof AlertOctagon }
> = {
  Red: {
    badge: "bg-black text-white border-black",
    card: "bg-white border-black border-2",
    label: "Critical",
    Icon: AlertOctagon,
  },
  Amber: {
    badge: "bg-blue-100 text-blue-900 border-blue-400",
    card: "bg-blue-50 border-blue-300",
    label: "Warning",
    Icon: AlertTriangle,
  },
  Green: {
    badge: "bg-blue-700 text-white border-blue-700",
    card: "bg-white border-blue-300",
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
    ? "bg-blue-700 text-white border-blue-700"
    : isRejected
      ? "bg-black text-white border-black"
      : "bg-white text-black border-black";
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${cls}`}>
      {isVerified ? <CheckCircle2 className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
      {formatVerificationLabel(status)}
    </span>
  );
}
