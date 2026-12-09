import {
  CheckCircle2,
  Database,
  FileImage,
  Filter,
  Mic,
  RefreshCw,
  Video,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  fetchAlerts,
  fetchDashboardOverview,
  fetchEvents,
  seedSampleData,
  verifyAlert,
} from "../api/hospiqApi";
import { getSeverityStyle, SeverityBadge, VerificationPill } from "../components/SeverityBadge";
import { ErrorBanner, LoadingPanel } from "../components/StatusFeedback";
import type { AlertItem, DashboardOverview, HospitalEventItem, UserRole } from "../types/hospiq";

const MODALITY_ICONS = {
  voice: Mic,
  image: FileImage,
  video: Video,
};

export default function OverviewTab({
  activeRole,
  onMutated,
}: {
  activeRole: UserRole;
  onMutated: () => void;
}) {
  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [events, setEvents] = useState<HospitalEventItem[]>([]);
  const [sourceFilter, setSourceFilter] = useState("");
  const [verifFilter, setVerifFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [verifyingId, setVerifyingId] = useState<number | null>(null);
  const [error, setError] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [ov, al, ev] = await Promise.all([
        fetchDashboardOverview(),
        fetchAlerts(),
        fetchEvents({
          source_type: sourceFilter || undefined,
          verification_status: verifFilter || undefined,
        }),
      ]);
      setOverview(ov);
      setAlerts(al.alerts || []);
      setEvents(ev.events || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load overview");
    } finally {
      setLoading(false);
    }
  }, [sourceFilter, verifFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSeed = async () => {
    setSeeding(true);
    setError("");
    try {
      await seedSampleData(true);
      await loadAll();
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Seed failed");
    } finally {
      setSeeding(false);
    }
  };

  const handleVerifyAlert = async (alertId: number) => {
    setVerifyingId(alertId);
    setError("");
    try {
      await verifyAlert(alertId, `Approved by ${activeRole}`);
      await loadAll();
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setVerifyingId(null);
    }
  };

  const kpis = overview?.kpis;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            HOSPIQ AI Operations Overview ({activeRole} View)
          </h2>
          <p className="text-sm text-slate-600">
            Human-in-the-loop operational alerts and unified traceable events across Voice, Image, and Video.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={loadAll}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleSeed}
            disabled={seeding}
            className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-sky-700 disabled:opacity-50"
          >
            <Database className="h-4 w-4" />
            {seeding ? "Loading..." : "Load Sample Data"}
          </button>
        </div>
      </div>

      <ErrorBanner error={error} onDismiss={() => setError("")} />

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase text-slate-500">Total Events</p>
          <p className="mt-1.5 text-2xl font-bold text-slate-900">{kpis?.total_events ?? 0}</p>
        </div>
        <div className="rounded-xl border border-amber-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase text-amber-700">Pending Review</p>
          <p className="mt-1.5 text-2xl font-bold text-amber-700">{kpis?.pending_events ?? 0}</p>
        </div>
        <div className="rounded-xl border border-red-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase text-red-700">Open Alerts</p>
          <p className="mt-1.5 text-2xl font-bold text-red-700">{kpis?.pending_alerts ?? 0}</p>
        </div>
        <div className="rounded-xl border border-sky-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase text-sky-700">Open Tasks</p>
          <p className="mt-1.5 text-2xl font-bold text-sky-700">{kpis?.pending_tasks ?? 0}</p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase text-emerald-700">Available Beds</p>
          <p className="mt-1.5 text-2xl font-bold text-emerald-700">{kpis?.available_beds ?? 0}</p>
        </div>
      </div>

      {loading ? (
        <LoadingPanel message="Loading HOSPIQ AI alerts and unified events..." />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Active Alerts Column */}
          <div className="lg:col-span-6 space-y-3">
            <h3 className="text-sm font-bold uppercase tracking-wide text-slate-700">
              Red / Amber / Green Operational Alerts
            </h3>
            {alerts.map((al) => {
              const st = getSeverityStyle(al.severity);
              const ModIcon = MODALITY_ICONS[al.module] || Mic;
              return (
                <div key={al.id} className={`rounded-xl border p-4 shadow-sm ${st.card}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <SeverityBadge severity={al.severity} showSubLabel />
                      <span className="inline-flex items-center gap-1 rounded bg-white/80 px-2 py-0.5 text-xs font-medium text-slate-700 border border-slate-200 capitalize">
                        <ModIcon className="h-3.5 w-3.5" />
                        {al.module}
                      </span>
                      <VerificationPill status={al.verification_status} />
                    </div>

                    {al.verification_status === "pending_review" && (
                      <button
                        type="button"
                        disabled={verifyingId === al.id}
                        onClick={() => handleVerifyAlert(al.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {verifyingId === al.id ? "Verifying..." : "Approve / Verify"}
                      </button>
                    )}
                  </div>

                  <h4 className="mt-2 text-sm font-bold text-slate-900">{al.title}</h4>
                  <p className="mt-1 text-xs text-slate-700">{al.details}</p>
                  <p className="mt-2 rounded bg-white/80 px-2.5 py-1 font-mono text-[11px] text-slate-700 border border-slate-200/70">
                    Evidence: {al.evidence_ref}
                  </p>
                </div>
              );
            })}
          </div>

          {/* Unified Hospital Events Timeline */}
          <div className="lg:col-span-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold uppercase tracking-wide text-slate-700">
                Unified Hospital Events Timeline
              </h3>
              <div className="flex items-center gap-1.5 text-xs">
                <Filter className="h-3.5 w-3.5 text-slate-500" />
                <select
                  value={sourceFilter}
                  onChange={(e) => setSourceFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  <option value="">All Modalities</option>
                  <option value="voice">Voice</option>
                  <option value="image">Image</option>
                  <option value="video">Video</option>
                </select>
                <select
                  value={verifFilter}
                  onChange={(e) => setVerifFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  <option value="">All States</option>
                  <option value="pending_review">pending_review</option>
                  <option value="verified">verified</option>
                </select>
              </div>
            </div>

            <div className="space-y-2.5">
              {events.map((ev) => {
                const Icon = MODALITY_ICONS[ev.source_type] || Mic;
                return (
                  <div
                    key={ev.id}
                    className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1 rounded bg-sky-50 px-2 py-0.5 text-xs font-semibold text-sky-800 border border-sky-200 capitalize">
                          <Icon className="h-3.5 w-3.5" />
                          {ev.source_type}
                        </span>
                        <span className="font-mono text-xs font-bold text-slate-800">
                          {ev.event_code}
                        </span>
                        <span className="text-xs text-slate-500">{ev.department}</span>
                      </div>
                      <VerificationPill status={ev.verification_status} />
                    </div>
                    <p className="text-xs font-medium text-slate-700">
                      Type: <span className="font-semibold">{ev.event_type}</span>
                      {ev.reference_id ? ` · Ref: ${ev.reference_id}` : ""}
                    </p>
                    <p className="rounded bg-slate-50 px-2.5 py-1 font-mono text-[11px] text-slate-600">
                      Citation: {ev.source_timestamp_or_ref}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
