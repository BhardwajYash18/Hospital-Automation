import {
  Activity,
  LogOut,
  Menu,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useMemo, useState } from "react";
import { apiGetJson, apiPostJson, clearStoredToken, getStoredToken } from "./api/client";
import { fetchTriageQueue, resetTriageDemo, simulatePatientSurge } from "./api/hospiqApi";
import AdminDashboard from "./components/AdminDashboard";
import { AiAssistantDrawer } from "./components/AiAssistantDrawer";
import AppointmentsPanel from "./components/AppointmentsPanel";
import HitlVerificationDrawer from "./components/HitlVerificationDrawer";
import ImageIntelligencePanel from "./components/ImageIntelligencePanel";
import { AppLoader } from "./components/LoadingSystem";
import LoginPage from "./components/LoginPage";
import MultimodalIntakeWorkspace from "./components/MultimodalIntakeWorkspace";
import PharmacyInventory from "./components/PharmacyInventory";
import QueueAndSurgeMonitor from "./components/QueueAndSurgeMonitor";
import RoleKpiStrip from "./components/RoleKpiStrip";
import SensorDashboard from "./components/SensorDashboard";
import FacilityCommandTab from "./components/FacilityCommandTab";
import { OdourManagementDashboard } from "./components/OdourManagementDashboard";
import { ErrorBanner } from "./components/StatusFeedback";
import VideoIntelligencePanel from "./components/VideoIntelligencePanel";
import VoiceIntelligencePanel from "./components/VoiceIntelligencePanel";
import {
  canAccessRoute,
  getDefaultRoute,
  getRoleNavigation,
  type RouteKey,
} from "./config/roleNavigation";
import type { QueueDashboardResponse, TriageRecord } from "./types/hospiq";
import type { AuthUser } from "./types/platform";
import { isSoundMuted, playClick, setSoundMuted } from "./utils/soundEffects";

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activeTab, setActiveTab] = useState<RouteKey>("appointments");
  const [soundMuted, setSoundMutedState] = useState<boolean>(() => isSoundMuted());

  const [dashboard, setDashboard] = useState<QueueDashboardResponse | null>(null);
  const [loadingQueue, setLoadingQueue] = useState(false);
  const [simulatingSurge, setSimulatingSurge] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<TriageRecord | null>(null);
  const [bannerError, setBannerError] = useState("");
  const [statusNotice, setStatusNotice] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }
    apiGetJson<AuthUser>("/auth/me")
      .then((u) => {
        setUser(u);
        setActiveTab(getDefaultRoute(u.role));
      })
      .catch(() => clearStoredToken())
      .finally(() => setCheckingAuth(false));
  }, []);

  const refreshTriage = useCallback(async () => {
    if (!user || !["DOCTOR", "SUPER_ADMIN"].includes(user.role)) return;
    setLoadingQueue(true);
    try {
      setDashboard(await fetchTriageQueue());
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Unable to sync triage queue.");
    } finally {
      setLoadingQueue(false);
    }
  }, [user]);

  useEffect(() => {
    if (user && ["DOCTOR", "SUPER_ADMIN"].includes(user.role)) {
      void refreshTriage();
    }
  }, [user, refreshTriage]);

  const visibleNav = useMemo(
    () => (user ? getRoleNavigation(user.role) : []),
    [user]
  );

  // Enforce route authorization if activeTab is ever unauthorized
  useEffect(() => {
    if (user && !canAccessRoute(user.role, activeTab)) {
      setActiveTab(getDefaultRoute(user.role));
    }
  }, [user, activeTab]);

  const handleLogout = async () => {
    try {
      await apiPostJson("/auth/logout", {});
    } catch {
      /* ignore */
    }
    clearStoredToken();
    setUser(null);
    setDashboard(null);
    setSelectedRecord(null);
  };

  if (checkingAuth) {
    return <AppLoader />;
  }

  if (!user) {
    return (
      <LoginPage
        onLoginSuccess={(loggedInUser) => {
          setUser(loggedInUser);
          setActiveTab(getDefaultRoute(loggedInUser.role));
        }}
      />
    );
  }

  const safeTab = canAccessRoute(user.role, activeTab) ? activeTab : getDefaultRoute(user.role);

  return (
    <div className="min-h-screen flex bg-[#F7F9FC] text-[#172B4D]">
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Role-Specific Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col border-r border-[#D8E3F2] bg-white transition-transform duration-150 motion-reduce:transition-none lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between border-b border-[#D8E3F2] px-4 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#2563EB] text-white">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-[#172B4D]">HOSPIQ AI</h1>
              <span className="inline-block rounded border border-[#2563EB]/25 bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] font-semibold text-[#1E40AF]">
                {user.role_label}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="rounded p-1 text-[#64748B] hover:bg-[#F7F9FC] lg:hidden"
            aria-label="Close sidebar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto space-y-1 px-3 py-3" aria-label="Role Navigation">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = safeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setActiveTab(item.key);
                  setSidebarOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-semibold transition ${
                  active
                    ? "bg-[#2563EB] text-white"
                    : "text-[#172B4D] hover:bg-[#EFF6FF] hover:text-[#1E40AF]"
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.key === "triage" && dashboard?.pending_verification.length ? (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                      active ? "bg-white/20 text-white" : "bg-[#EFF6FF] text-[#1E40AF]"
                    }`}
                  >
                    {dashboard.pending_verification.length}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[#D8E3F2] p-3 space-y-2">
          <div className="rounded-lg border border-[#D8E3F2] bg-[#F7F9FC] px-3 py-2">
            <p className="text-xs font-bold text-[#172B4D] truncate">{user.full_name}</p>
            <p className="text-[11px] text-[#64748B] truncate">
              {user.department_name || user.role_label}
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#D8E3F2] bg-white px-3 py-2 text-xs font-semibold text-[#172B4D] hover:bg-[#C83F45]/10 hover:text-[#C83F45] transition"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-[#D8E3F2] bg-white px-4 sm:px-6 py-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="rounded-lg border border-[#D8E3F2] p-1.5 text-[#172B4D] lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h2 className="text-sm font-bold text-[#172B4D]">
              {visibleNav.find((n) => n.key === safeTab)?.label}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            {["DOCTOR", "SUPER_ADMIN"].includes(user.role) && safeTab === "triage" && (
              <>
                <button
                  type="button"
                  disabled={simulatingSurge}
                  onClick={async () => {
                    setSimulatingSurge(true);
                    try {
                      const res = await simulatePatientSurge(user.full_name);
                      setStatusNotice(res.message);
                      await refreshTriage();
                    } finally {
                      setSimulatingSurge(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#2563EB] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF]"
                >
                  <Zap className="h-3.5 w-3.5" />
                  {simulatingSurge ? "Simulating..." : "Simulate Surge"}
                </button>
                <button
                  type="button"
                  disabled={resetting}
                  onClick={async () => {
                    setResetting(true);
                    try {
                      const res = await resetTriageDemo();
                      setSelectedRecord(null);
                      setStatusNotice(res.message);
                      await refreshTriage();
                    } finally {
                      setResetting(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#D8E3F2] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#172B4D]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset Demo
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                const next = !soundMuted;
                setSoundMuted(next);
                setSoundMutedState(next);
                if (!next) playClick();
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#D8E3F2] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#172B4D] hover:bg-[#EFF6FF] transition-colors"
              title={soundMuted ? "Unmute subtle UI sounds" : "Mute UI sounds"}
            >
              {soundMuted ? (
                <VolumeX className="h-3.5 w-3.5 text-[#64748B]" />
              ) : (
                <Volume2 className="h-3.5 w-3.5 text-[#2563EB]" />
              )}
              <span className="hidden md:inline">{soundMuted ? "Muted" : "Audio On"}</span>
            </button>
            <span className="hidden sm:inline-block rounded-full bg-[#EFF6FF] border border-[#2563EB]/25 px-2.5 py-1 text-[11px] font-semibold text-[#1E40AF]">
              Synthetic Prototype
            </span>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto space-y-5">
          {bannerError && <ErrorBanner error={bannerError} onDismiss={() => setBannerError("")} />}
          {statusNotice && (
            <div className="rounded-lg border border-[#2563EB]/30 bg-[#EFF6FF] px-4 py-2 text-xs font-semibold text-[#1E40AF]">
              {statusNotice}
            </div>
          )}

          <AnimatePresence mode="wait">
            <motion.div
              key={safeTab}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
            >
              {user.role === "SUPER_ADMIN" && safeTab === "overview" && (
                <AdminDashboard section={safeTab} onNavigate={setActiveTab} />
              )}

              {safeTab === "appointments" && (
                <AppointmentsPanel user={user} onNavigate={setActiveTab} />
              )}

              {safeTab.startsWith("patient_") && (
                <AppointmentsPanel
                  user={user}
                  patientSection={safeTab.replace("patient_", "") as "dashboard" | "book" | "appointments" | "payments" | "profile"}
                />
              )}

              {safeTab === "inventory" && <PharmacyInventory onNavigate={setActiveTab} />}

              {safeTab === "triage" && (
                <div className="space-y-6 animate-fade-in-up">
                  <MultimodalIntakeWorkspace
                    staffName={user.full_name}
                    onTriageCreated={(created: TriageRecord) => {
                      setSelectedRecord(created);
                      void refreshTriage();
                    }}
                  />
                  <QueueAndSurgeMonitor
                    dashboard={dashboard}
                    loading={loadingQueue}
                    onRefresh={refreshTriage}
                    onSelectRecord={setSelectedRecord}
                    onNavigate={setActiveTab}
                  />
                </div>
              )}

              {safeTab === "voice" && (
                <div className="space-y-5">
                  {user.role === "NURSE" && (
                    <RoleKpiStrip
                      role="NURSE"
                      onCardAction={(action) => {
                        if (action === "unverified_intakes") setActiveTab("voice");
                        else if (action === "distress_events" || action === "ward_crowd" || action === "waiting_queue") {
                          setActiveTab("image");
                        }
                      }}
                    />
                  )}
                  <VoiceIntelligencePanel staffName={user.full_name} />
                </div>
              )}

              {safeTab === "image" && (
                <div className="space-y-5">
                  {user.role === "NURSE" && (
                    <RoleKpiStrip
                      role="NURSE"
                      onCardAction={(action) => {
                        if (action === "unverified_intakes") setActiveTab("voice");
                        else if (action === "waiting_queue") setActiveTab("image");
                      }}
                    />
                  )}
                  <ImageIntelligencePanel />
                </div>
              )}

              {safeTab === "video" && <VideoIntelligencePanel />}

              {safeTab === "sensor" && (
  <div className="space-y-6">
    <SensorDashboard />
    <FacilityCommandTab staffName={user.full_name} />
    <OdourManagementDashboard />
  </div>
)}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      <AiAssistantDrawer
        role={user.role}
        userName={user.full_name}
        onNavigate={(tab) => setActiveTab(tab as RouteKey)}
      />

      {selectedRecord && (
        <HitlVerificationDrawer
          record={selectedRecord}
          staffName={user.full_name}
          canApprove={["DOCTOR", "SUPER_ADMIN"].includes(user.role)}
          onClose={() => setSelectedRecord(null)}
          onVerified={() => {
            setSelectedRecord(null);
            void refreshTriage();
          }}
        />
      )}
    </div>
  );
}
