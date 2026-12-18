import { useCallback, useEffect, useState } from "react";
import { fetchRoleKpis } from "../api/hospiqApi";
import type { KpiRoleKey, RoleKpisResponse } from "../types/platform";

export type KpiActionKey =
  | "pending_hitl"
  | "critical_cases"
  | "facility_red_alerts"
  | "waiting_queue"
  | "unverified_intakes"
  | "distress_events"
  | "ward_crowd"
  | "pending_prescriptions"
  | "low_stock"
  | "expiring_soon"
  | "cold_chain_alerts"
  | "todays_appointments"
  | "pending_payments"
  | "opd_crowd"
  | "surge_status"
  | "facility_odour_alerts"
  | "hitl_compliance";

interface KpiCardItem {
  id: string;
  label: string;
  value: string;
  subLabel?: string;
  critical?: boolean;
  action?: KpiActionKey;
}

interface RoleKpiStripProps {
  role: KpiRoleKey;
  refreshTrigger?: number;
  onCardAction?: (action: KpiActionKey) => void;
}

function fmtMins(val: number | null | undefined): string {
  return val === null || val === undefined ? "--" : `${val}m`;
}

function fmtPct(val: number | null | undefined): string {
  return val === null || val === undefined ? "--" : `${val}%`;
}

function buildCards(data: RoleKpisResponse): KpiCardItem[] {
  if (data.role === "DOCTOR" && data.doctor) {
    const d = data.doctor;
    return [
      {
        id: "doc-pending",
        label: "Pending HITL Verifications",
        value: String(d.pending_hitl_verifications),
        subLabel: d.pending_hitl_verifications > 0 ? "Awaiting sign-off" : "Queue clear",
        action: "pending_hitl",
      },
      {
        id: "doc-red",
        label: "Critical RED Cases",
        value: String(d.critical_red_cases),
        subLabel: d.critical_red_cases > 0 ? "Immediate review" : "None active",
        critical: d.critical_red_cases > 0,
        action: "critical_cases",
      },
      {
        id: "doc-tat",
        label: "Avg Intake-to-Review",
        value: fmtMins(d.avg_intake_to_review_mins),
        subLabel: "Verified turnaround",
      },
      {
        id: "doc-agree",
        label: "AI Agreement Rate",
        value: fmtPct(d.ai_agreement_rate_pct),
        subLabel: "Confirmed vs overridden",
      },
      {
        id: "doc-fac",
        label: "Active Facility RED Alerts",
        value: String(d.active_facility_red_alerts),
        subLabel: "OT / ICU / ED sensors",
        critical: d.active_facility_red_alerts > 0,
        action: "facility_red_alerts",
      },
    ];
  }

  if (data.role === "NURSE" && data.nurse) {
    const n = data.nurse;
    return [
      {
        id: "nur-queue",
        label: "Waiting Queue",
        value: String(n.waiting_queue_total),
        subLabel: `${n.waiting_red} RED · ${n.waiting_yellow} YELLOW · ${n.waiting_green} GREEN`,
        critical: n.waiting_red > 0,
        action: "waiting_queue",
      },
      {
        id: "nur-mm",
        label: "Unverified Intakes",
        value: String(n.unverified_multimodal_intakes),
        subLabel: "Voice / Video / Image pending",
        action: "unverified_intakes",
      },
      {
        id: "nur-d2t",
        label: "Avg Door-to-Triage",
        value: fmtMins(n.avg_door_to_triage_mins),
        subLabel: "Intake latency",
      },
      {
        id: "nur-distress",
        label: "Active Distress Events",
        value: String(n.active_distress_events),
        subLabel: "Collapse / Immobility detections",
        critical: n.active_distress_events > 0,
        action: "distress_events",
      },
      {
        id: "nur-crowd",
        label: "Ward Crowd Level",
        value: String(n.ward_crowd_level),
        subLabel: n.ward_crowd_status,
        action: "ward_crowd",
      },
    ];
  }

  if (data.role === "PHARMACIST" && data.pharmacist) {
    const p = data.pharmacist;
    return [
      {
        id: "pharm-rx",
        label: "Pending Prescriptions",
        value: String(p.pending_prescriptions),
        subLabel: "Admitted dispense queue",
        action: "pending_prescriptions",
      },
      {
        id: "pharm-low",
        label: "Low-Stock Alerts",
        value: String(p.low_stock_alerts),
        subLabel: "Below reorder threshold",
        critical: p.low_stock_alerts > 0,
        action: "low_stock",
      },
      {
        id: "pharm-exp",
        label: "Expiring Soon (30d)",
        value: String(p.expiring_soon_30d),
        subLabel: "Batch window <= 30 days",
        action: "expiring_soon",
      },
      {
        id: "pharm-cold",
        label: "Cold-Chain Fridge Alerts",
        value: String(p.cold_chain_fridge_alerts),
        subLabel: "Vaccine / med temp excursions",
        critical: p.cold_chain_fridge_alerts > 0,
        action: "cold_chain_alerts",
      },
      {
        id: "pharm-disp",
        label: "Daily Dispensed",
        value: String(p.daily_dispensed_count),
        subLabel: "Orders fulfilled today",
      },
    ];
  }

  if (data.role === "RECEPTIONIST" && data.receptionist) {
    const r = data.receptionist;
    return [
      {
        id: "rec-appts",
        label: "Today's Appointments",
        value: `${r.todays_appointments_checked_in} / ${r.todays_appointments_total}`,
        subLabel: "Checked in / scheduled",
        action: "todays_appointments",
      },
      {
        id: "rec-wait",
        label: "Avg OPD Wait",
        value: fmtMins(r.avg_opd_wait_mins),
        subLabel: "Slot to check-in",
      },
      {
        id: "rec-noshow",
        label: "No-Show Rate",
        value: `${r.no_show_rate_pct}%`,
        subLabel: "Scheduled visits missed",
      },
      {
        id: "rec-pay",
        label: "Pending Payments",
        value: String(r.pending_payments_count),
        subLabel: `INR ${r.pending_payments_amount.toFixed(0)} outstanding`,
        action: "pending_payments",
      },
      {
        id: "rec-crowd",
        label: "OPD Lobby Crowd",
        value: String(r.opd_lobby_crowd_level),
        subLabel: r.opd_lobby_crowd_status,
        action: "opd_crowd",
      },
    ];
  }

  if (data.role === "ADMIN" && data.admin) {
    const a = data.admin;
    const isSurging = a.surge_status.toUpperCase().includes("SURGE");
    return [
      {
        id: "adm-thru",
        label: "Daily Throughput",
        value: String(a.daily_patient_throughput),
        subLabel: "Admitted + checked-in today",
      },
      {
        id: "adm-surge",
        label: "Surge & Utilization",
        value: `${a.dept_utilization_pct}%`,
        subLabel: a.surge_status,
        critical: isSurging,
        action: "surge_status",
      },
      {
        id: "adm-alerts",
        label: "Facility & Odour Alerts",
        value: String(a.open_facility_and_odour_alerts),
        subLabel: "Open RED + YELLOW alerts",
        critical: a.open_facility_and_odour_alerts > 0,
        action: "facility_odour_alerts",
      },
      {
        id: "adm-mttr",
        label: "Alert MTTR",
        value: fmtMins(a.alert_mttr_mins),
        subLabel: "Mean time to verify",
      },
      {
        id: "adm-rev",
        label: "Revenue & HITL",
        value: `INR ${a.revenue_collected_today.toFixed(0)}`,
        subLabel: `HITL verified: ${a.hitl_compliance_pct}%`,
        action: "hitl_compliance",
      },
    ];
  }

  return [];
}

export default function RoleKpiStrip({
  role,
  refreshTrigger = 0,
  onCardAction,
}: RoleKpiStripProps) {
  const [data, setData] = useState<RoleKpisResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const loadKpis = useCallback(async () => {
    try {
      const res = await fetchRoleKpis(role);
      setData(res);
    } catch {
      // Fail quietly so dashboard workspace keeps rendering on transient network issues
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => {
    void loadKpis();
  }, [loadKpis, refreshTrigger]);

  if (loading && !data) {
    return (
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5" aria-busy="true">
        {[0, 1, 2, 3, 4].map((idx) => (
          <div
            key={idx}
            className="h-20 animate-pulse rounded-xl border border-[#D8E3F2] bg-white p-3.5"
          />
        ))}
      </div>
    );
  }

  const cards = data ? buildCards(data) : [];
  if (cards.length === 0) return null;

  return (
    <section aria-label={`${role} Live KPI Summary`} className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      {cards.map((card) => {
        const clickable = Boolean(card.action && onCardAction);
        const surfaceClass = card.critical
          ? "border-red-300 bg-red-50 text-red-950 hover:border-red-400"
          : "border-[#D8E3F2] bg-white text-[#172B4D] hover:border-blue-400";
        const labelClass = card.critical ? "text-red-800" : "text-[#64748B]";
        const subClass = card.critical ? "text-red-900" : "text-[#64748B]";

        if (clickable) {
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => card.action && onCardAction?.(card.action)}
              className={`rounded-xl border p-3.5 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 ${surfaceClass}`}
            >
              <p className={`text-[11px] font-semibold uppercase tracking-wide ${labelClass}`}>
                {card.label}
              </p>
              <p className="mt-1 text-xl font-bold tabular-nums">{card.value}</p>
              {card.subLabel && (
                <p className={`mt-0.5 truncate text-[11px] font-medium ${subClass}`}>
                  {card.subLabel}
                </p>
              )}
            </button>
          );
        }

        return (
          <div key={card.id} className={`rounded-xl border p-3.5 ${surfaceClass}`}>
            <p className={`text-[11px] font-semibold uppercase tracking-wide ${labelClass}`}>
              {card.label}
            </p>
            <p className="mt-1 text-xl font-bold tabular-nums">{card.value}</p>
            {card.subLabel && (
              <p className={`mt-0.5 truncate text-[11px] font-medium ${subClass}`}>
                {card.subLabel}
              </p>
            )}
          </div>
        );
      })}
    </section>
  );
}
