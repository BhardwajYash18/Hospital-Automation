import { BedDouble, CheckCircle2, RefreshCw, Sparkles, UserPlus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { allocateBed, fetchBeds, updateBedStatus } from "../api/hospiqApi";
import { ErrorBanner, LoadingPanel } from "../components/StatusFeedback";
import type { BedItem, BedStatus } from "../types/hospiq";

const BED_BADGE: Record<BedStatus, string> = {
  Available: "bg-emerald-100 text-emerald-800 border-emerald-300",
  Occupied: "bg-sky-100 text-sky-800 border-sky-300",
  Cleaning: "bg-amber-100 text-amber-800 border-amber-300",
  Reserved: "bg-indigo-100 text-indigo-800 border-indigo-300",
};

export default function BedsTab({ onMutated }: { onMutated: () => void }) {
  const [beds, setBeds] = useState<BedItem[]>([]);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedBedId, setSelectedBedId] = useState<number>(0);
  const [patientRef, setPatientRef] = useState("Bed-New-PT-SYN-091");
  const [acuity, setAcuity] = useState<"Critical" | "High" | "Standard">("High");
  const [submitting, setSubmitting] = useState(false);

  const loadBeds = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetchBeds();
      const list = res.beds || [];
      setBeds(list);
      setSummary(res.summary || {});
      const firstAvail = list.find((b) => b.status === "Available");
      if (firstAvail) setSelectedBedId(firstAvail.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load beds");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBeds();
  }, [loadBeds]);

  const handleAllocate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBedId || !patientRef.trim()) return;
    setSubmitting(true);
    setError("");
    try {
      await allocateBed({
        bed_id: selectedBedId,
        patient_ref: patientRef.trim(),
        acuity_level: acuity,
        notes: "Admitted via HOSPIQ Receptionist Bed Board",
      });
      await loadBeds();
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Allocation failed");
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (bedId: number, status: BedStatus) => {
    setError("");
    try {
      await updateBedStatus(bedId, { status });
      await loadBeds();
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Status update failed");
    }
  };

  const availableBeds = beds.filter((b) => b.status === "Available");
  const groupedByWard = beds.reduce<Record<string, BedItem[]>>((acc, b) => {
    (acc[b.ward_name] ||= []).push(b);
    return acc;
  }, {});

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Bed Management, Ward Allocation &amp; Admission
          </h2>
          <p className="text-sm text-slate-600">
            Real-time ward capacity board with synthetic patient admission and audit trail.
          </p>
        </div>
        <button
          type="button"
          onClick={loadBeds}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-4 w-4" /> Refresh
        </button>
      </div>

      <ErrorBanner error={error} onDismiss={() => setError("")} />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(["Available", "Occupied", "Cleaning", "Reserved"] as BedStatus[]).map((st) => (
          <div key={st} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase text-slate-500">{st}</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">{summary[st] ?? 0}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Quick Admission Panel */}
        <form
          onSubmit={handleAllocate}
          className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4 h-fit"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <UserPlus className="h-4 w-4 text-sky-600" />
              Admit &amp; Allocate Bed
            </h3>
            <span className="inline-flex items-center gap-1 text-xs text-sky-700">
              <Sparkles className="h-3.5 w-3.5" /> Synthetic ID
            </span>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">Available Bed</label>
            <select
              value={selectedBedId}
              onChange={(e) => setSelectedBedId(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {availableBeds.length === 0 ? (
                <option value={0}>No Available Beds</option>
              ) : (
                availableBeds.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bed_number} ({b.ward_name} · {b.acuity_level})
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">Synthetic Patient Ref</label>
            <input
              type="text"
              required
              value={patientRef}
              onChange={(e) => setPatientRef(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">Acuity Level</label>
            <select
              value={acuity}
              onChange={(e) => setAcuity(e.target.value as "Critical" | "High" | "Standard")}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="Critical">Critical</option>
              <option value="High">High</option>
              <option value="Standard">Standard</option>
            </select>
          </div>

          <button
            type="submit"
            disabled={submitting || availableBeds.length === 0}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            {submitting ? "Allocating..." : "Confirm Admission"}
          </button>
        </form>

        {/* Visual Ward Grid */}
        <div className="lg:col-span-8 space-y-4">
          {loading ? (
            <LoadingPanel message="Loading ward bed status..." />
          ) : (
            Object.entries(groupedByWard).map(([wardName, wardBeds]) => (
              <div key={wardName} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <BedDouble className="h-4 w-4 text-sky-600" />
                  {wardName}
                </h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {wardBeds.map((b) => (
                    <div key={b.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-sm font-bold text-slate-900">{b.bed_number}</span>
                        <span className={`rounded-full border px-2 py-0.5 font-semibold ${BED_BADGE[b.status]}`}>
                          {b.status}
                        </span>
                      </div>
                      <p className="text-slate-600">
                        Patient: <strong>{b.patient_ref || "Unassigned"}</strong> · Acuity: {b.acuity_level}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {b.status === "Occupied" && (
                          <button
                            type="button"
                            onClick={() => handleStatusChange(b.id, "Cleaning")}
                            className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 font-medium text-amber-800 hover:bg-amber-100"
                          >
                            Discharge → Cleaning
                          </button>
                        )}
                        {b.status === "Cleaning" && (
                          <button
                            type="button"
                            onClick={() => handleStatusChange(b.id, "Available")}
                            className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-medium text-emerald-800 hover:bg-emerald-100"
                          >
                            Mark Available
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
