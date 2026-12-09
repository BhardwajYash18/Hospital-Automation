import {
  Activity,
  BedDouble,
  Bot,
  FileImage,
  GitCompare,
  LayoutDashboard,
  Menu,
  Mic,
  ShieldAlert,
  UserCheck,
  Video,
  X,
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
  const [sidebarOpen, setSidebarOpen] = useState(false);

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

  const activeTabMeta = useMemo(
    () => ALL_TABS.find((t) => t.id === activeTab),
    [activeTab]
  );

  return (
    <div className="min-h-screen flex bg-neutral-50 text-black">
      {/* Mobile Sidebar Overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left Sidebar Navigation */}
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
              <span className="inline-block rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-900 border border-blue-200">
                3 Modalities · No Sensors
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

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="HOSPIQ AI Navigation">
          <p className="px-3 pb-1 text-[11px] font-bold uppercase tracking-wider text-neutral-500">
            Workspaces
          </p>
          {visibleTabs.map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setActiveTab(id);
                  setSidebarOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm font-semibold transition ${
                  active
                    ? "bg-blue-700 text-white"
                    : "text-neutral-700 hover:bg-blue-50 hover:text-blue-900"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{label}</span>
                </span>
                {id === "overview" && pendingAlerts > 0 && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                      active ? "bg-white text-black" : "bg-black text-white"
                    }`}
                  >
                    {pendingAlerts}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-neutral-300 p-3 space-y-2.5">
          <label className="flex items-center justify-between gap-2 rounded-lg border border-neutral-300 bg-white px-2.5 py-2 text-xs font-medium text-black">
            <span className="inline-flex items-center gap-1.5 text-neutral-600">
              <UserCheck className="h-4 w-4 text-blue-700" />
              Role
            </span>
            <select
              value={activeRole}
              onChange={(e) => handleRoleSwitch(e.target.value as UserRole)}
              className="bg-transparent font-semibold text-black focus:outline-none"
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>

          <div
            className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium ${
              healthError
                ? "border-black bg-black text-white"
                : health?.gemini_configured || health?.model_provider === "dgx"
                  ? "border-blue-300 bg-blue-50 text-blue-900"
                  : "border-neutral-400 bg-neutral-100 text-black"
            }`}
          >
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                healthError
                  ? "bg-white"
                  : health?.gemini_configured || health?.model_provider === "dgx"
                    ? "bg-blue-700"
                    : "bg-black"
              }`}
            />
            {healthError ? (
              <span>Backend Offline</span>
            ) : health?.model_provider === "dgx" ? (
              <span>DGX Provider Ready</span>
            ) : health?.gemini_configured ? (
              <span className="truncate">Ready · {health.gemini_model}</span>
            ) : (
              <span>Backend Up · Set Key</span>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Top Header (Mobile Menu + Active View Context) */}
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-neutral-300 bg-white px-4 py-3 sm:px-6">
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
                {activeTabMeta?.label || "HOSPIQ AI"}
              </h2>
              <p className="text-xs text-neutral-600">
                Multimodal Hospital Operations, Triage &amp; Care Coordination
              </p>
            </div>
          </div>

          <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-900">
            Active Role: {activeRole}
          </span>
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

        <footer className="border-t border-neutral-300 bg-white py-3">
          <div className="mx-auto flex max-w-7xl items-center justify-center gap-2 px-4 text-center text-xs text-neutral-600">
            <ShieldAlert className="h-4 w-4 shrink-0 text-blue-700" />
            <span>
              Academic Prototype — Uses synthetic data only. AI outputs require human staff
              verification (<code>pending_review</code> &rarr; <code>verified</code>).
            </span>
          </div>
        </footer>
      </div>
    </div>
  );
}
