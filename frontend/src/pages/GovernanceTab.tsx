import {
  CheckCircle2,
  ClipboardList,
  GitCompare,
  PlusCircle,
  Shield,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  completeTask,
  createTask,
  fetchAuditLogs,
  fetchCorrelations,
  fetchTasks,
  runCorrelation,
  verifyCorrelation,
  verifyTask,
} from "../api/hospiqApi";
import { getSeverityStyle, SeverityBadge, VerificationPill } from "../components/SeverityBadge";
import { ErrorBanner, LoadingPanel } from "../components/StatusFeedback";
import type { AuditLogItem, CorrelationItem, TaskItem, UserRole } from "../types/hospiq";

export default function GovernanceTab({
  activeRole,
  onMutated,
}: {
  activeRole: UserRole;
  onMutated: () => void;
}) {
  const [correlations, setCorrelations] = useState<CorrelationItem[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Run Correlation controls
  const [corrType, setCorrType] = useState<CorrelationItem["correlation_type"]>("voice_vs_orders");
  const [corrRef, setCorrRef] = useState("ORD-2026-1042");
  const [runningCorr, setRunningCorr] = useState(false);

  // New Task form
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDesc, setTaskDesc] = useState("");
  const [taskDept, setTaskDept] = useState("Cardiology");
  const [taskPriority, setTaskPriority] = useState<TaskItem["priority"]>("High");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [cRes, tRes] = await Promise.all([fetchCorrelations(), fetchTasks()]);
      setCorrelations(cRes.correlations || []);
      setTasks(tRes.tasks || []);
      if (activeRole === "Admin") {
        const aRes = await fetchAuditLogs();
        setAuditLogs(aRes.audit_logs || []);
      } else {
        setAuditLogs([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load governance data");
    } finally {
      setLoading(false);
    }
  }, [activeRole]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleRunCorrelation = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunningCorr(true);
    setError("");
    try {
      await runCorrelation({ correlation_type: corrType, reference_id: corrRef });
      await loadAll();
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Correlation failed");
    } finally {
      setRunningCorr(false);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim() || !taskDesc.trim()) return;
    setError("");
    try {
      await createTask({
        title: taskTitle.trim(),
        description: taskDesc.trim(),
        department: taskDept,
        assigned_role: activeRole,
        priority: taskPriority,
      });
      setTaskTitle("");
      setTaskDesc("");
      await loadAll();
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Task creation failed");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">
          Correlations, Task Approvals &amp; Governance
        </h2>
        <p className="text-sm text-slate-600">
          Verify cross-source AI findings, approve/complete draft tasks, and inspect audit logs.
        </p>
      </div>

      <ErrorBanner error={error} onDismiss={() => setError("")} />

      {loading ? (
        <LoadingPanel message="Loading correlations and operational tasks..." />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Cross-Source Correlations */}
          <div className="lg:col-span-6 space-y-4">
            <form
              onSubmit={handleRunCorrelation}
              className="rounded-xl border border-neutral-300 bg-white p-4 space-y-3"
            >
              <h3 className="text-sm font-bold text-black flex items-center gap-1.5">
                <GitCompare className="h-4 w-4 text-blue-700" />
                Run Cross-Source Correlation
              </h3>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <select
                  value={corrType}
                  onChange={(e) => {
                    const v = e.target.value as CorrelationItem["correlation_type"];
                    setCorrType(v);
                    setCorrRef(
                      v === "voice_vs_orders"
                        ? "ORD-2026-1042"
                        : v === "image_vs_requisition"
                          ? "REQ-2026-309"
                          : "OPD-WAIT-MAIN"
                    );
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="voice_vs_orders">Voice vs. Patient Orders</option>
                  <option value="image_vs_requisition">Image vs. Supply Requisition</option>
                  <option value="video_vs_opd">Video Crowd vs. OPD Logs</option>
                </select>
                <input
                  type="text"
                  value={corrRef}
                  onChange={(e) => setCorrRef(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={runningCorr}
                className="w-full rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {runningCorr ? "Correlating via AI..." : "Run Correlation Check"}
              </button>
            </form>

            <div className="space-y-3">
              {correlations.map((c) => (
                <div key={c.id} className={`rounded-xl border p-4 space-y-2 ${getSeverityStyle(c.severity).card}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <SeverityBadge severity={c.severity} />
                      <span className="font-mono text-xs font-semibold text-neutral-800">{c.correlation_type}</span>
                      <VerificationPill status={c.verification_status} />
                    </div>
                    {c.verification_status === "pending_review" && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            await verifyCorrelation(c.id, "verified");
                            await loadAll();
                            onMutated();
                          }}
                          className="inline-flex items-center gap-1 rounded bg-blue-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-800"
                        >
                          <CheckCircle2 className="h-3 w-3" /> Verify
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await verifyCorrelation(c.id, "rejected");
                            await loadAll();
                            onMutated();
                          }}
                          className="inline-flex items-center gap-1 rounded bg-black px-2.5 py-1 text-xs font-semibold text-white hover:bg-neutral-800"
                        >
                          <XCircle className="h-3 w-3" /> Reject
                        </button>
                      </div>
                    )}
                  </div>
                  <p className="text-xs text-black">{c.finding}</p>
                  <p className="rounded bg-neutral-100 border border-neutral-300 px-2 py-1 font-mono text-[11px] text-neutral-700">
                    Evidence: {c.evidence_ref} · Events: {c.related_event_ids.join(", ")}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Right: Tasks & Approvals */}
          <div className="lg:col-span-6 space-y-4">
            <form
              onSubmit={handleCreateTask}
              className="rounded-xl border border-neutral-300 bg-white p-4 space-y-2.5"
            >
              <h3 className="text-sm font-bold text-black flex items-center gap-1.5">
                <PlusCircle className="h-4 w-4 text-blue-700" />
                Create Draft Operational Task
              </h3>
              <input
                type="text"
                required
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="Task title (e.g., Verify Bed-4 lab draw)"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <input
                type="text"
                required
                value={taskDesc}
                onChange={(e) => setTaskDesc(e.target.value)}
                placeholder="Actionable description..."
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={taskDept}
                  onChange={(e) => setTaskDept(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                />
                <select
                  value={taskPriority}
                  onChange={(e) => setTaskPriority(e.target.value as TaskItem["priority"])}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                >
                  <option value="STAT">STAT</option>
                  <option value="High">High</option>
                  <option value="Medium">Medium</option>
                  <option value="Low">Low</option>
                </select>
              </div>
              <button
                type="submit"
                className="w-full rounded-lg bg-black px-3 py-2 text-xs font-semibold text-white hover:bg-neutral-800"
              >
                Create Draft Task (pending_review)
              </button>
            </form>

            <div className="space-y-2.5">
              {tasks.map((t) => (
                <div key={t.id} className="rounded-xl border border-neutral-300 bg-white p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ClipboardList className="h-4 w-4 text-blue-700" />
                      <span className="text-sm font-bold text-black">{t.title}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-neutral-100 border border-neutral-300 px-2 py-0.5 text-[11px] font-bold">{t.priority}</span>
                      <VerificationPill status={t.approval_status} />
                    </div>
                  </div>
                  <p className="text-xs text-neutral-700">{t.description}</p>
                  <p className="font-mono text-[11px] text-neutral-600">
                    {t.department} · Assigned: {t.assigned_role} · Ref: {t.evidence_ref}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {t.approval_status === "pending_review" && (
                      <button
                        type="button"
                        onClick={async () => {
                          await verifyTask(t.id, "verified");
                          await loadAll();
                          onMutated();
                        }}
                        className="rounded bg-blue-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-800"
                      >
                        Approve / Verify
                      </button>
                    )}
                    {t.completion_status === "open" ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await completeTask(t.id);
                          await loadAll();
                          onMutated();
                        }}
                        className="rounded border border-neutral-300 px-2.5 py-1 text-xs font-semibold text-black hover:bg-neutral-100"
                      >
                        Mark Completed
                      </button>
                    ) : (
                      <span className="text-xs font-semibold text-blue-800">✓ Completed</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Admin Audit Logs Viewer */}
      {activeRole === "Admin" && (
        <div className="rounded-xl border border-neutral-300 bg-white p-5 space-y-3">
          <h3 className="text-sm font-bold text-black flex items-center gap-2">
            <Shield className="h-4 w-4 text-blue-700" />
            Admin System RBAC &amp; Audit Logs
          </h3>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-neutral-300 text-xs">
              <thead className="bg-neutral-100">
                <tr>
                  <th className="px-3 py-2 text-left">Timestamp</th>
                  <th className="px-3 py-2 text-left">Role</th>
                  <th className="px-3 py-2 text-left">Action</th>
                  <th className="px-3 py-2 text-left">Target</th>
                  <th className="px-3 py-2 text-left">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {auditLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="px-3 py-2 font-mono text-neutral-600">{a.created_at}</td>
                    <td className="px-3 py-2 font-semibold">{a.user_role}</td>
                    <td className="px-3 py-2 font-mono text-blue-800">{a.action}</td>
                    <td className="px-3 py-2 font-mono">{a.target_type}:{a.target_id}</td>
                    <td className="px-3 py-2 text-neutral-700">{a.notes || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
