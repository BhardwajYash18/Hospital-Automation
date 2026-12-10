import {
  Activity,
  LayoutList,
  Menu,
  RotateCcw,
  ShieldAlert,
  Stethoscope,
  UserCheck,
  Zap,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  fetchHealth,
  fetchTriageQueue,
  resetTriageDemo,
  simulatePatientSurge,
} from "./api/hospiqApi";
import HitlVerificationDrawer from "./components/HitlVerificationDrawer";
import MultimodalIntakeWorkspace from "./components/MultimodalIntakeWorkspace";
import QueueAndSurgeMonitor from "./components/QueueAndSurgeMonitor";
import { ErrorBanner } from "./components/StatusFeedback";
import type { HealthStatus, QueueDashboardResponse, TriageRecord } from "./types/hospiq";

type WorkspaceView = "intake" | "queue";

const CLINICIANS = [
  "Dr. A. Sharma",
  "Charge Nurse R. Patel",
  "Dr. K. Menon",
  "Triage RN S. Iyer",
];

export default function App() {
  const [activeView, setActiveView] = useState<WorkspaceView>("intake");
  const [staffName, setStaffName] = useState(CLINICIANS[0]);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthError, setHealthError] = useState(false);
  const [dashboard, setDashboard] = useState<QueueDashboardResponse | null>(null);
  const [loadingQueue, setLoadingQueue] = useState(true);
  const [simulatingSurge, setSimulatingSurge] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<TriageRecord | null>(null);
  const [bannerError, setBannerError] = useState("");
  const [statusNotice, setStatusNotice] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const refreshAll = useCallback(async () => {
    setLoadingQueue(true);
    try {
      const [h, q] = await Promise.all([fetchHealth(), fetchTriageQueue()]);
      setHealth(h);
      setHealthError(false);
      setDashboard(q);
    } catch (err) {
      setHealthError(true);
      setBannerError(
        err instanceof Error ? err.message : "Unable to sync backend triage queue."
      );
    } finally {
      setLoadingQueue(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const handleSimulateSurge = async () => {
    setSimulatingSurge(true);
    setBannerError("");
    setStatusNotice("");
    try {
      const res = await simulatePatientSurge(staffName);
      setStatusNotice(res.message);
      await refreshAll();
      setActiveView("queue");
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Surge simulation failed");
    } finally {
      setSimulatingSurge(false);
    }
  };

  const handleResetDemo = async () => {
    setResetting(true);
    setBannerError("");
    setStatusNotice("");
    try {
      const res = await resetTriageDemo();
      setSelectedRecord(null);
      setStatusNotice(res.message);
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to reset demo state");
    } finally {
      setResetting(false);
    }
  };

  const pendingCount = dashboard?.pending_verification.length ?? 0;
  const admittedCount = dashboard?.admitted_queue.length ?? 0;
  const surgeCount = dashboard?.active_surges.length ?? 0;

  return (
    <div className="min-h-screen flex bg-neutral-50 text-black">
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left Sidebar (Blue-White-Black Chrome) */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col border-r border-neutral-300 bg-white transition-transform duration-150 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between border-b border-neutral-300 px-4 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-700 text-white">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-black">HOSPIQ AI</h1>
              <span className="inline-block rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-900">
                Clinical Triage Command
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="rounded p-1 text-neutral-700 hover:bg-neutral-100 lg:hidden"
            aria-label="Close sidebar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-1.5 px-3 py-4" aria-label="Command Center Views">
          <button
            type="button"
            onClick={() => {
              setActiveView("intake");
              setSidebarOpen(false);
            }}
            className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm font-semibold transition ${
              activeView === "intake"
                ? "bg-blue-700 text-white"
                : "text-neutral-800 hover:bg-blue-50 hover:text-blue-900"
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Stethoscope className="h-4 w-4 shrink-0" />
              <span>Multimodal Intake</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveView("queue");
              setSidebarOpen(false);
            }}
            className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm font-semibold transition ${
              activeView === "queue"
                ? "bg-blue-700 text-white"
                : "text-neutral-800 hover:bg-blue-50 hover:text-blue-900"
            }`}
          >
            <span className="flex items-center gap-2.5">
              <LayoutList className="h-4 w-4 shrink-0" />
              <span>Live Queue &amp; Surge</span>
            </span>
            {(pendingCount > 0 || admittedCount > 0) && (
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-xs font-bold tabular-nums ${
                  activeView === "queue" ? "bg-white text-black" : "bg-black text-white"
                }`}
              >
                {pendingCount + admittedCount}
              </span>
            )}
          </button>

          <div className="pt-4">
            <div className="rounded-xl border border-neutral-300 bg-neutral-50 p-3 text-xs space-y-1.5">
              <p className="font-bold text-black">Live Queue Snapshot</p>
              <div className="flex justify-between">
                <span className="text-neutral-600">Pending HITL</span>
                <span className="font-mono font-bold tabular-nums text-black">{pendingCount}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-600">Admitted Queue</span>
                <span className="font-mono font-bold tabular-nums text-black">{admittedCount}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-600">Surging Units</span>
                <span
                  className={`font-mono font-bold tabular-nums ${
                    surgeCount > 0 ? "text-red-700" : "text-black"
                  }`}
                >
                  {surgeCount}
                </span>
              </div>
            </div>
          </div>
        </nav>

        <div className="border-t border-neutral-300 p-3 space-y-2.5">
          <label className="flex items-center justify-between gap-2 rounded-lg border border-neutral-300 bg-white px-2.5 py-2 text-xs font-medium text-black">
            <span className="inline-flex items-center gap-1.5 text-neutral-600">
              <UserCheck className="h-4 w-4 text-blue-700" />
              Staff
            </span>
            <select
              value={staffName}
              onChange={(e) => setStaffName(e.target.value)}
              className="max-w-[140px] truncate bg-transparent font-semibold text-black focus:outline-none"
            >
              {CLINICIANS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>

          <div
            className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium ${
              healthError
                ? "border-black bg-black text-white"
                : health?.gemini_configured
                  ? "border-blue-300 bg-blue-50 text-blue-900"
                  : "border-neutral-400 bg-neutral-100 text-black"
            }`}
          >
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                healthError
                  ? "bg-white"
                  : health?.gemini_configured
                    ? "bg-blue-700"
                    : "bg-black"
              }`}
            />
            {healthError ? (
              <span>Backend Offline</span>
            ) : health?.gemini_configured ? (
              <span className="truncate">Ready · {health.gemini_model}</span>
            ) : (
              <span>Offline Fallback Mode</span>
            )}
          </div>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-neutral-300 bg-white px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="rounded-lg border border-neutral-300 p-1.5 text-black hover:bg-neutral-100 lg:hidden"
              aria-label="Open navigation sidebar"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div>
              <h2 className="text-sm font-bold text-black">
                {activeView === "intake"
                  ? "Multimodal Clinical Intake & Synthesis"
                  : "Live Priority Queue & Surge Monitor"}
              </h2>
              <p className="text-xs text-neutral-600">
                Voice STT + Gemini Vision + OpenCV Distress Heuristics + Protocol RAG
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={simulatingSurge}
              onClick={() => void handleSimulateSurge()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <Zap className="h-3.5 w-3.5" />
              {simulatingSurge ? "Simulating..." : "Simulate Patient Surge"}
            </button>

            <button
              type="button"
              disabled={resetting}
              onClick={() => void handleResetDemo()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-semibold text-black hover:bg-neutral-100 disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {resetting ? "Resetting..." : "Reset Demo"}
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 space-y-4 px-4 py-6 sm:px-6">
          <ErrorBanner error={bannerError} onDismiss={() => setBannerError("")} />

          {statusNotice && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-blue-300 bg-blue-50 px-4 py-2.5 text-xs font-medium text-blue-950">
              <span>{statusNotice}</span>
              <button
                type="button"
                onClick={() => setStatusNotice("")}
                className="font-semibold text-blue-800 hover:underline"
              >
                Dismiss
              </button>
            </div>
          )}

          {activeView === "intake" ? (
            <MultimodalIntakeWorkspace
              staffName={staffName}
              onTriageCreated={(created) => {
                setSelectedRecord(created);
                setStatusNotice(
                  `Created ${created.triage_code} (${created.triage_level}) in PENDING_VERIFICATION.`
                );
                void refreshAll();
              }}
            />
          ) : (
            <QueueAndSurgeMonitor
              dashboard={dashboard}
              loading={loadingQueue}
              onRefresh={() => void refreshAll()}
              onSelectRecord={setSelectedRecord}
            />
          )}
        </main>

        <footer className="border-t border-neutral-300 bg-white py-3">
          <div className="mx-auto flex max-w-7xl items-center justify-center gap-2 px-4 text-center text-xs text-neutral-600">
            <ShieldAlert className="h-4 w-4 shrink-0 text-blue-700" />
            <span>
              Academic Clinical Triage Prototype — Synthetic data only. Mandatory HITL gate:
              outputs hold at <code>PENDING_VERIFICATION</code> until staff sign-off.
            </span>
          </div>
        </footer>
      </div>

      <HitlVerificationDrawer
        record={selectedRecord}
        staffName={staffName}
        onClose={() => setSelectedRecord(null)}
        onVerified={(updated) => {
          setSelectedRecord(null);
          setStatusNotice(
            `${updated.triage_code} marked ${updated.status} in ${updated.recommended_department} by ${updated.verified_by}.`
          );
          void refreshAll();
          setActiveView("queue");
        }}
      />
    </div>
  );
}
