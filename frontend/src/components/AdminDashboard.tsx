import {
  Activity,
  BarChart3,
  CheckCircle2,
  Cpu,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { apiGetJson, apiPatchJson, apiPostJson } from "../api/client";
import { resetTriageDemo } from "../api/hospiqApi";
import type { RouteKey } from "../config/roleNavigation";
import { SkeletonCard, SkeletonTable } from "./LoadingSystem";
import { AnimatedCounter, MotionSection, StaggerGrid, StaggerItem } from "./MotionPrimitives";
import RoleKpiStrip from "./RoleKpiStrip";
import { playConfirm } from "../utils/soundEffects";

interface AdminDashboardProps {
  section: RouteKey;
  onNavigate: (key: RouteKey) => void;
}

export default function AdminDashboard({ section, onNavigate }: AdminDashboardProps) {
  const [overview, setOverview] = useState<any>(null);
  const [apiHealth, setApiHealth] = useState<any>(null);
  const [selectedDeptId, setSelectedDeptId] = useState<string | null>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [mlModels, setMlModels] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  // Create user form
  const [showAddUser, setShowAddUser] = useState(false);
  const [uUsername, setUUsername] = useState("");
  const [uEmail, setUEmail] = useState("");
  const [uFullName, setUFullName] = useState("");
  const [uPassword, setUPassword] = useState("");
  const [uRole, setURole] = useState("NURSE");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      if (section === "overview") {
        const [ov, hl] = await Promise.all([
          apiGetJson("/admin/overview"),
          apiGetJson("/api/v1/health").catch(() => null),
        ]);
        setOverview(ov);
        setApiHealth(hl);
      } else if (section === "users") {
        setUsers(await apiGetJson<any[]>("/admin/users"));
      } else if (section === "ml_audit") {
        const [ml, logs] = await Promise.all([
          apiGetJson("/admin/ml-models"),
          apiGetJson<any[]>("/admin/audit-logs?limit=40"),
        ]);
        setMlModels(ml);
        setAuditLogs(logs);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load administrator data");
    } finally {
      setLoading(false);
    }
  }, [section]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");
    try {
      await apiPostJson("/admin/users", {
        username: uUsername,
        email: uEmail,
        full_name: uFullName,
        password: uPassword,
        role: uRole,
      });
      setNotice(`Created user @${uUsername} (${uRole}).`);
      setShowAddUser(false);
      setUUsername("");
      setUEmail("");
      setUFullName("");
      setUPassword("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create user");
    }
  };

  if (section === "users") {
    return (
      <div className="space-y-5 animate-fade-in-up">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Users className="h-5 w-5 text-[#2563EB]" />
            <div>
              <h2 className="text-base font-bold text-[#172B4D]">User & Role Management (RBAC)</h2>
              <p className="text-xs text-[#64748B]">Super Administrator access only</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowAddUser((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF]"
          >
            <Plus className="h-3.5 w-3.5" /> Add Staff / User
          </button>
        </div>

        {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">{error}</div>}
        {notice && <div className="rounded-lg border border-[#D8E3F2] bg-[#EFF6FF] px-4 py-2 text-xs text-[#1E40AF]">{notice}</div>}

        {showAddUser && (
          <form onSubmit={handleCreateUser} className="grid grid-cols-1 sm:grid-cols-6 gap-2.5 rounded-xl border border-[#D8E3F2] bg-white p-4">
            <input required placeholder="Username" value={uUsername} onChange={(e) => setUUsername(e.target.value)} className="rounded border border-[#D8E3F2] px-2.5 py-1.5 text-xs" />
            <input required type="email" placeholder="Email" value={uEmail} onChange={(e) => setUEmail(e.target.value)} className="rounded border border-[#D8E3F2] px-2.5 py-1.5 text-xs" />
            <input required placeholder="Full Name" value={uFullName} onChange={(e) => setUFullName(e.target.value)} className="rounded border border-[#D8E3F2] px-2.5 py-1.5 text-xs" />
            <input required type="password" placeholder="Password (min 6)" value={uPassword} onChange={(e) => setUPassword(e.target.value)} className="rounded border border-[#D8E3F2] px-2.5 py-1.5 text-xs" />
            <select value={uRole} onChange={(e) => setURole(e.target.value)} className="rounded border border-[#D8E3F2] px-2.5 py-1.5 text-xs">
              <option value="RECEPTIONIST">RECEPTIONIST</option>
              <option value="NURSE">NURSE</option>
              <option value="DOCTOR">DOCTOR</option>
              <option value="PATIENT">PATIENT</option>
              <option value="SUPER_ADMIN">SUPER_ADMIN</option>
            </select>
            <button type="submit" className="rounded bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white">Create</button>
          </form>
        )}

        {loading ? (
          <SkeletonTable rows={5} />
        ) : (
          <div className="rounded-xl border border-[#D8E3F2] bg-white p-5 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#D8E3F2] text-[11px] uppercase text-[#64748B]">
                <tr>
                  <th className="py-2 pr-3">Username</th>
                  <th className="py-2 pr-3">Full Name</th>
                  <th className="py-2 pr-3">Role</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D8E3F2]">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 pr-3 font-mono font-semibold">{u.username}</td>
                    <td className="py-2.5 pr-3">{u.full_name}</td>
                    <td className="py-2.5 pr-3">
                      <span className="rounded bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-bold text-[#1E40AF]">
                        {u.role}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3">{u.is_active ? "Active" : "Disabled"}</td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={async () => {
                          await apiPatchJson(`/admin/users/${u.id}`, { is_active: !u.is_active });
                          await load();
                        }}
                        className="rounded border border-[#D8E3F2] px-2.5 py-1 text-[11px] font-semibold hover:bg-[#EFF6FF]"
                      >
                        {u.is_active ? "Disable" : "Enable"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  if (section === "ml_audit") {
    return (
      <div className="space-y-6 animate-fade-in-up">
        <div className="flex items-center gap-2.5">
          <BarChart3 className="h-5 w-5 text-[#2563EB]" />
          <div>
            <h2 className="text-base font-bold text-[#172B4D]">ML Models & Security Audit Trail</h2>
            <p className="text-xs text-[#64748B]">
              Hardware: {mlModels?.hardware?.gpu_name || "CPU"} ({mlModels?.hardware?.device?.toUpperCase() || "CPU"})
            </p>
          </div>
        </div>

        {(mlModels?.models || []).map((m: any) => (
          <div key={m.model_key} className="rounded-xl border border-[#D8E3F2] bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#172B4D]">
                  {m.model_key} ({m.modality})
                </h3>
                <p className="text-xs text-[#64748B]">
                  Dataset: {m.dataset_name} • {m.sample_count} samples • Best: <strong>{m.best_algorithm}</strong>
                </p>
              </div>
              <span className="rounded-full bg-[#EFF6FF] border border-[#D8E3F2] px-2.5 py-0.5 text-[11px] font-bold text-[#1E40AF]">
                Test F1: {m.best_test_f1}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#D8E3F2] text-[11px] uppercase text-[#64748B]">
                  <tr>
                    <th className="py-1.5 pr-3">Algorithm</th>
                    <th className="py-1.5 pr-3">Precision</th>
                    <th className="py-1.5 pr-3">Recall</th>
                    <th className="py-1.5 pr-3">F1</th>
                    <th className="py-1.5">Accuracy</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D8E3F2]">
                  {(m.algorithms_compared || []).map((a: any) => (
                    <tr key={a.algorithm}>
                      <td className="py-1.5 pr-3 font-semibold">{a.algorithm}</td>
                      <td className="py-1.5 pr-3">{a.test_precision ?? a.test_precision_macro}</td>
                      <td className="py-1.5 pr-3">{a.test_recall ?? a.test_recall_macro}</td>
                      <td className="py-1.5 pr-3 font-bold text-[#2563EB]">{a.test_f1 ?? a.test_f1_macro}</td>
                      <td className="py-1.5">{a.test_accuracy}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}

        <div className="rounded-xl border border-[#D8E3F2] bg-white p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[#2563EB]" />
            <h3 className="text-sm font-bold text-[#172B4D]">System Audit Logs</h3>
          </div>
          <div className="space-y-1.5 max-h-64 overflow-y-auto text-xs">
            {auditLogs.map((log) => (
              <div key={log.id} className="flex justify-between border-b border-[#D8E3F2]/60 py-1.5">
                <span>
                  <strong>{log.action}</strong> ({log.target_id}) by {log.staff_name}
                </span>
                <span className="text-[11px] text-[#64748B]">{log.created_at}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Operational secondary Admin views (insights, tasks, lab, facility)
  if (["insights", "tasks", "lab", "facility"].includes(section)) {
    return (
      <div className="rounded-xl border border-[#D8E3F2] bg-white p-6 space-y-3 animate-fade-in-up">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-[#172B4D] capitalize">
            Administrator {section.replace("_", " ")} Operations
          </h2>
          <button
            type="button"
            onClick={() => onNavigate("overview")}
            className="rounded-lg bg-[#EFF6FF] px-3 py-1.5 text-xs font-semibold text-[#1E40AF]"
          >
            Back to Overview
          </button>
        </div>
        <p className="text-xs text-[#64748B]">
          Super Administrator consolidated view. Use Overview, Clinical Triage & HITL, Sensor Intelligence, Pharmacy & Stores, or ML Models & Audit for live interactive controls.
        </p>
      </div>
    );
  }

  // Default: Super Administrator Overview
  if (loading && !overview) {
    return (
      <div className="space-y-4">
        <SkeletonCard count={4} />
        <SkeletonTable rows={4} />
      </div>
    );
  }

  const kpis = overview?.kpis || {};
  const health = overview?.system_health || {};
  const departments = overview?.departments || [];
  const activeDept =
    departments.find((d: any) => String(d.id) === selectedDeptId) || departments[0] || null;

  const totalBeds = departments.reduce((acc: number, d: any) => acc + (Number(d.capacity) || 0), 0);
  const occupiedBeds = departments.reduce((acc: number, d: any) => acc + (Number(d.occupied) || 0), 0);
  const availableBeds = Math.max(totalBeds - occupiedBeds, 0);

  const aiServices = [
    {
      name: "Clinical Triage AI",
      detail: health.gemini_configured ? health.gemini_model : "Local ML + Rule Fallback",
      active: health.database === "connected",
      route: "triage" as RouteKey,
    },
    {
      name: "Voice Processing",
      detail: "Whisper / Speech Intake",
      active: apiHealth?.status === "ok" || health.database === "connected",
      route: "voice" as RouteKey,
    },
    {
      name: "Image Analysis",
      detail: "Vision Injury & Slip Triage",
      active: apiHealth?.status === "ok" || health.database === "connected",
      route: "image" as RouteKey,
    },
    {
      name: "Video Intelligence",
      detail: "CSRNet (best.pt) + YOLOv8s",
      active: apiHealth?.status === "ok" || health.database === "connected",
      route: "video" as RouteKey,
    },
    {
      name: "Sensor Monitoring",
      detail: `${kpis.sensors_monitored ?? 0} telemetry nodes`,
      active: (kpis.sensors_monitored ?? 0) > 0,
      route: "sensor" as RouteKey,
    },
  ];

  return (
    <MotionSection className="space-y-6">
      {/* Command Center Header */}
      <div className="rounded-2xl bg-gradient-to-r from-[#0F1F38] via-[#142B4D] to-[#1E40AF] p-5 text-white shadow-md border border-blue-400/20 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex h-2 w-2 rounded-full bg-cyan-400 animate-pulse" />
            <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
              Live Operations Command Center
            </span>
          </div>
          <h2 className="mt-1 text-xl font-bold tracking-tight">Super Administrator Overview</h2>
          <p className="text-xs text-blue-200/85 mt-0.5">
            Real-time database & service telemetry • Synthetic Demo Mode:{" "}
            <strong className="text-white">{health.demo_mode ? "Enabled" : "Disabled"}</strong>
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              playConfirm();
              void load();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/20 transition-colors"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button
            type="button"
            onClick={async () => {
              const res = await resetTriageDemo();
              playConfirm();
              setNotice(res.message);
              await load();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white hover:bg-blue-500 transition-colors shadow-sm"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset Demo Data
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-lg border border-[#D8E3F2] bg-[#EFF6FF] px-4 py-2 text-xs font-semibold text-[#1E40AF]">
          {notice}
        </div>
      )}

      {/* Live Role-Scoped Admin KPI Strip */}
      <RoleKpiStrip
        role="ADMIN"
        onCardAction={(action) => {
          if (action === "surge_status" || action === "hitl_compliance") onNavigate("triage");
          else if (action === "facility_odour_alerts") onNavigate("sensor");
        }}
      />

      {/* Animated KPI Grid */}
      <StaggerGrid className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: "Total Registered Patients", value: Number(kpis.total_patients ?? 0), accent: "border-l-[#2563EB]" },
          { label: "Today's Appointments", value: Number(kpis.todays_appointments ?? 0), accent: "border-l-cyan-500" },
          { label: "Pending Clinical Verifications", value: Number(kpis.pending_verifications ?? 0), accent: "border-l-[#D99A28]" },
          { label: "Available Beds (All Depts)", value: availableBeds, accent: "border-l-emerald-500" },
          { label: "Active Staff Accounts", value: Number(kpis.active_staff ?? 0), accent: "border-l-[#2563EB]" },
          { label: "Active Sensor Alerts", value: Number(kpis.active_sensor_alerts ?? 0), accent: Number(kpis.active_sensor_alerts ?? 0) > 0 ? "border-l-[#C83F45]" : "border-l-emerald-500" },
          { label: "Sensors Monitored", value: Number(kpis.sensors_monitored ?? 0), accent: "border-l-cyan-500" },
          { label: "Pharmacy Stock Alerts", value: Number(kpis.pharmacy_alerts ?? 0), accent: "border-l-[#D99A28]" },
        ].map((card) => (
          <StaggerItem key={card.label}>
            <div
              className={`rounded-xl border border-[#D8E3F2] border-l-4 ${card.accent} bg-white p-4 shadow-sm hover:-translate-y-0.5 hover:shadow-md transition-all`}
            >
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                {card.label}
              </p>
              <p className="mt-1.5 text-2xl font-bold text-[#172B4D]">
                <AnimatedCounter value={card.value} />
              </p>
            </div>
          </StaggerItem>
        ))}
      </StaggerGrid>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Interactive Department Floor / Capacity Overview */}
        <div className="rounded-xl border border-[#D8E3F2] bg-white p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#2563EB]" />
              <h3 className="text-sm font-bold text-[#172B4D]">Interactive Department Capacity</h3>
            </div>
            <span className="text-[11px] font-medium text-[#64748B]">
              {occupiedBeds}/{totalBeds} total beds occupied
            </span>
          </div>
          <div className="space-y-2.5">
            {departments.map((d: any) => {
              const pct = Math.round((d.occupied / Math.max(d.capacity, 1)) * 100);
              const isSelected = activeDept && String(activeDept.id) === String(d.id);
              const isSurge = pct >= d.surge_threshold_pct;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setSelectedDeptId(String(d.id))}
                  className={`w-full text-left rounded-lg p-2.5 border transition-all ${
                    isSelected
                      ? "border-[#2563EB] bg-[#F5F8FF] shadow-sm"
                      : "border-transparent hover:border-[#D8E3F2] hover:bg-slate-50"
                  }`}
                >
                  <div className="flex justify-between text-xs mb-1">
                    <span className="font-semibold text-[#172B4D]">{d.name}</span>
                    <span className={isSurge ? "font-bold text-[#C83F45]" : "text-[#64748B]"}>
                      {d.occupied}/{d.capacity} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-[#EFF6FF] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        isSurge ? "bg-[#C83F45]" : "bg-[#2563EB]"
                      }`}
                      style={{ width: `${Math.min(100, pct)}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
          {activeDept && (
            <div className="rounded-lg bg-[#EFF6FF] border border-[#D8E3F2] p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-bold text-[#142B4D]">{activeDept.name}</span>
                <span className="text-[#64748B] ml-2">
                  Surge threshold: {activeDept.surge_threshold_pct}% • Free:{" "}
                  {Math.max((activeDept.capacity || 0) - (activeDept.occupied || 0), 0)} beds
                </span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate("triage")}
                className="text-[11px] font-semibold text-[#2563EB] hover:underline"
              >
                Open Triage Queue →
              </button>
            </div>
          )}
        </div>

        {/* AI System Status & Recent Audit */}
        <div className="rounded-xl border border-[#D8E3F2] bg-white p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-[#2563EB]" />
              <h3 className="text-sm font-bold text-[#172B4D]">AI System Status & Audit Stream</h3>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
              <CheckCircle2 className="h-3 w-3" /> {health.database === "connected" ? "DB Connected" : "Degraded"}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {aiServices.map((svc) => (
              <button
                key={svc.name}
                type="button"
                onClick={() => onNavigate(svc.route)}
                className="flex items-center justify-between rounded-lg border border-[#D8E3F2] px-3 py-2 text-left hover:bg-[#F5F8FF] transition-colors"
              >
                <div className="min-w-0 pr-2">
                  <div className="text-xs font-semibold text-[#172B4D] truncate">{svc.name}</div>
                  <div className="text-[10px] text-[#64748B] truncate">{svc.detail}</div>
                </div>
                <span
                  className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    svc.active
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : "bg-slate-100 text-slate-600 border border-slate-200"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      svc.active ? "bg-emerald-500" : "bg-slate-400"
                    }`}
                  />
                  {svc.active ? "Online" : "Idle"}
                </span>
              </button>
            ))}
          </div>

          <div className="space-y-1.5 max-h-40 overflow-y-auto text-xs pt-2 border-t border-[#D8E3F2]">
            {(overview?.recent_audit || []).map((a: any) => (
              <div key={a.id} className="flex justify-between text-[11px]">
                <span className="truncate pr-2">
                  <strong>{a.action}</strong> ({a.target_id}) — {a.staff_name}
                </span>
                <span className="text-[#64748B] shrink-0">{a.created_at}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </MotionSection>
  );
}
