import {
  Activity,
  BedDouble,
  Bot,
  FileImage,
  GitCompare,
  LayoutDashboard,
  Mic,
  ShieldAlert,
  UserCheck,
  Video,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { setAuthContext } from "./api/client";
import { fetchDashboardOverview, fetchHealth, loginWithRole } from "./api/hospiqApi";
import AssistantTab from "./pages/AssistantTab";
import BedsTab from "./pages/BedsTab";
import GovernanceTab from "./pages/GovernanceTab";
import ImageTab from "./pages/ImageTab";
import OverviewTab from "./pages/OverviewTab";
import VideoTab from "./pages/VideoTab";
import VoiceTab from "./pages/VoiceTab";
import type { HealthStatus, UserRole } from "./types/hospiq";

type TabId = "overview" | "voice" | "image" | "video" | "beds" | "governance" | "assistant";

const ROLES: UserRole[] = ["Doctor", "Nurse", "Pharmacist", "Receptionist", "Admin"];

const ALL_TABS: { id: TabId; label: string; Icon: typeof LayoutDashboard }[] = [
  { id: "overview", label: "Overview & Events", Icon: LayoutDashboard },
  { id: "voice", label: "Voice & Rounds", Icon: Mic },
  { id: "image", label: "Forms & Stores", Icon: FileImage },
  { id: "video", label: "Crowd & Video", Icon: Video },
  { id: "beds", label: "Bed Allocation", Icon: BedDouble },
  { id: "governance", label: "Tasks & Correlations", Icon: GitCompare },
  { id: "assistant", label: "AI Assistant", Icon: Bot },
];

const ROLE_TABS: Record<UserRole, TabId[]> = {
  Doctor: ["overview", "voice", "image", "governance", "assistant"],
  Nurse: ["overview", "voice", "image", "governance", "assistant"],
  Pharmacist: ["overview", "image", "voice", "governance", "assistant"],
  Receptionist: ["overview", "video", "voice", "image", "beds", "assistant"],
  Admin: ["overview", "voice", "image", "video", "beds", "governance", "assistant"],
};

export default function App() {
  const [activeRole, setActiveRole] = useState<UserRole>("Doctor");
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthError, setHealthError] = useState(false);
  const [pendingAlerts, setPendingAlerts] = useState<number>(0);

  const visibleTabs = useMemo(
    () => ALL_TABS.filter((t) => ROLE_TABS[activeRole].includes(t.id)),
    [activeRole]
  );

  const refreshStatus = useCallback(async () => {
    try {
      const [h, ov] = await Promise.all([fetchHealth(), fetchDashboardOverview()]);
      setHealth(h);
      setHealthError(false);
      setPendingAlerts(ov.kpis?.pending_alerts ?? 0);
    } catch {
      setHealthError(true);
    }
  }, []);

  const handleRoleSwitch = async (nextRole: UserRole) => {
    setActiveRole(nextRole);
    setAuthContext(nextRole);
    try {
      const loginRes = await loginWithRole(nextRole);
      setAuthContext(nextRole, loginRes.access_token);
    } catch {
      // Header fallback still works when backend is restarting
    }
    if (!ROLE_TABS[nextRole].includes(activeTab)) {
      setActiveTab("overview");
    }
    refreshStatus();
  };

  useEffect(() => {
    setAuthContext(activeRole);
    refreshStatus();
  }, [activeRole, refreshStatus]);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-600 text-white shadow-sm">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-slate-900">HOSPIQ AI</h1>
                <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 border border-sky-200">
                  3 Modalities · No Sensors
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Multimodal Hospital Operations, Triage &amp; Care Coordination
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${
                healthError
                  ? "border-red-200 bg-red-50 text-red-800"
                  : health?.gemini_configured || health?.model_provider === "dgx"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-amber-200 bg-amber-50 text-amber-800"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  healthError
                    ? "bg-red-500"
                    : health?.gemini_configured || health?.model_provider === "dgx"
                      ? "bg-emerald-500"
                      : "bg-amber-500"
                }`}
              />
              {healthError ? (
                <span>Backend Offline</span>
              ) : health?.model_provider === "dgx" ? (
                <span>DGX Provider Ready</span>
              ) : health?.gemini_configured ? (
                <span>Ready · {health.gemini_model}</span>
              ) : (
                <span>Backend Up · Set GEMINI_API_KEY</span>
              )}
            </div>

            <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-sm">
              <UserCheck className="h-4 w-4 text-sky-600" />
              <span className="text-slate-500">Role:</span>
              <select
                value={activeRole}
                onChange={(e) => handleRoleSwitch(e.target.value as UserRole)}
                className="bg-transparent font-semibold text-slate-900 focus:outline-none"
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <nav className="flex gap-1 overflow-x-auto" aria-label="HOSPIQ AI Navigation">
            {visibleTabs.map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition ${
                    active
                      ? "border-sky-600 text-sky-700"
                      : "border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{label}</span>
                  {id === "overview" && pendingAlerts > 0 && (
                    <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-bold text-red-700">
                      {pendingAlerts}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        {activeTab === "overview" && (
          <OverviewTab activeRole={activeRole} onMutated={refreshStatus} />
        )}
        {activeTab === "voice" && <VoiceTab onMutated={refreshStatus} />}
        {activeTab === "image" && <ImageTab onMutated={refreshStatus} />}
        {activeTab === "video" && <VideoTab onMutated={refreshStatus} />}
        {activeTab === "beds" && <BedsTab onMutated={refreshStatus} />}
        {activeTab === "governance" && (
          <GovernanceTab activeRole={activeRole} onMutated={refreshStatus} />
        )}
        {activeTab === "assistant" && (
          <AssistantTab
            onNavigateTab={(target) => {
              if (ROLE_TABS[activeRole].includes(target)) {
                setActiveTab(target);
              }
            }}
          />
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white py-3">
        <div className="mx-auto flex max-w-7xl items-center justify-center gap-2 px-4 text-center text-xs text-slate-500">
          <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600" />
          <span>
            Academic Prototype — Uses synthetic data only. AI outputs require human staff
            verification (<code>pending_review</code> &rarr; <code>verified</code>).
          </span>
        </div>
      </footer>
    </div>
  );
}
