import { Activity, AlertTriangle, RefreshCw, Thermometer } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { apiGetJson, apiPostJson } from "../api/client";
import { SkeletonCard, SkeletonTable } from "./LoadingSystem";
import { MotionSection, StaggerGrid, StaggerItem } from "./MotionPrimitives";
import { playConfirm } from "../utils/soundEffects";

export default function SensorDashboard() {
  const [devices, setDevices] = useState<any[]>([]);
  const [readings, setReadings] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [simulating, setSimulating] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    setLoading(true);
    try {
      const [d, r, a] = await Promise.all([
        apiGetJson<any[]>("/sensors"),
        apiGetJson<any[]>("/sensors/readings"),
        apiGetJson<any[]>("/sensors/alerts"),
      ]);
      setDevices(d);
      setReadings(r);
      setAlerts(a);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load sensor telemetry");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSimulate = async () => {
    setSimulating(true);
    try {
      await apiPostJson("/sensors/simulate", {});
      playConfirm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Simulation failed");
    } finally {
      setSimulating(false);
    }
  };

  return (
    <MotionSection className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#2563EB]">
            <Thermometer className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[#172B4D]">Sensor Intelligence & Environmental Telemetry</h2>
            <p className="text-xs text-[#64748B]">
              Clearly labeled synthetic telemetry (ready for IoT MQTT/HTTP integration)
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={simulating}
          onClick={handleSimulate}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${simulating ? "animate-spin" : ""}`} />
          {simulating ? "Simulating..." : "Simulate Telemetry Tick"}
        </button>
      </div>

      {error && <div className="rounded-lg border border-[#C83F45]/30 bg-[#C83F45]/10 px-4 py-2 text-xs text-[#C83F45]">{error}</div>}

      {loading && devices.length === 0 ? (
        <div className="space-y-4">
          <SkeletonCard count={4} />
          <SkeletonTable rows={4} />
        </div>
      ) : null}

      <StaggerGrid className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {devices.map((d) => {
          const val = Number(d.latest_value ?? 0);
          const min = Number(d.min_threshold ?? 0);
          const max = Number(d.max_threshold ?? 100);
          const ratio = Math.min(1, Math.max(0.05, (val - min) / Math.max(max - min, 1)));
          const r = 18;
          const circ = 2 * Math.PI * r;
          const strokeDashoffset = circ * (1 - ratio);
          const gaugeColor =
            d.status === "CRITICAL" ? "#C83F45" : d.status === "WARNING" ? "#D99A28" : "#2563EB";
          const sensorHistory = readings
            .filter((x) => x.sensor_code === d.sensor_code)
            .slice(0, 8)
            .reverse();
          return (
            <StaggerItem key={d.id}>
              <div className="rounded-xl border border-[#D8E3F2] bg-white p-4 space-y-2.5 shadow-sm hover:-translate-y-0.5 hover:shadow-md transition-all">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] font-bold text-[#1E40AF]">{d.sensor_code}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold inline-flex items-center gap-1 ${
                      d.status === "CRITICAL"
                        ? "bg-[#C83F45]/15 text-[#C83F45]"
                        : d.status === "WARNING"
                        ? "bg-[#D99A28]/20 text-[#9a6b13]"
                        : "bg-[#EFF6FF] text-[#1E40AF]"
                    }`}
                  >
                    {d.status === "CRITICAL" && (
                      <span className="h-1.5 w-1.5 rounded-full bg-[#C83F45] animate-ping" />
                    )}
                    {d.status}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-[#172B4D]">{d.name}</p>
                    <p className="text-xl font-bold text-[#2563EB] mt-0.5">
                      {d.latest_value ?? "--"} {d.unit}
                    </p>
                  </div>
                  <svg width="46" height="46" viewBox="0 0 46 46" className="shrink-0">
                    <circle cx="23" cy="23" r={r} fill="none" stroke="#EFF6FF" strokeWidth="4.5" />
                    <circle
                      cx="23"
                      cy="23"
                      r={r}
                      fill="none"
                      stroke={gaugeColor}
                      strokeWidth="4.5"
                      strokeDasharray={circ}
                      strokeDashoffset={strokeDashoffset}
                      strokeLinecap="round"
                      transform="rotate(-90 23 23)"
                      className="transition-all duration-500"
                    />
                  </svg>
                </div>
                {sensorHistory.length > 1 && (
                  <div className="flex items-end gap-1 h-5 pt-1">
                    {sensorHistory.map((pt, i) => {
                      const hPct = Math.min(
                        100,
                        Math.max(15, Math.round(((Number(pt.value) - min) / Math.max(max - min, 1)) * 100))
                      );
                      return (
                        <div
                          key={pt.id || i}
                          className="flex-1 rounded-t bg-[#2563EB]/25 hover:bg-[#2563EB] transition-colors"
                          style={{ height: `${hPct}%` }}
                          title={`${pt.value} ${d.unit}`}
                        />
                      );
                    })}
                  </div>
                )}
                <p className="text-[11px] text-[#64748B]">
                  {d.location_name} • Target [{d.min_threshold}, {d.max_threshold}] • Simulated
                </p>
              </div>
            </StaggerItem>
          );
        })}
      </StaggerGrid>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-[#D8E3F2] bg-white p-5 space-y-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-[#D99A28]" />
            <h3 className="text-sm font-bold text-[#172B4D]">Threshold Alert History</h3>
          </div>
          <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
            {alerts.map((a) => (
              <div key={a.id} className="rounded-lg border border-[#D8E3F2] bg-[#F7F9FC] p-2.5">
                <div className="flex justify-between font-bold">
                  <span className={a.severity === "CRITICAL" ? "text-[#C83F45]" : "text-[#9a6b13]"}>
                    {a.severity} • {a.sensor_code}
                  </span>
                  <span className="text-[10px] text-[#64748B]">{a.created_at}</span>
                </div>
                <p className="text-[#172B4D] mt-0.5">{a.message}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-[#D8E3F2] bg-white p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#2563EB]" />
            <h3 className="text-sm font-bold text-[#172B4D]">Recent Telemetry Readings</h3>
          </div>
          <div className="overflow-x-auto max-h-64 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#D8E3F2] text-[10px] uppercase text-[#64748B]">
                <tr>
                  <th className="py-1.5 pr-2">Sensor</th>
                  <th className="py-1.5 pr-2">Reading</th>
                  <th className="py-1.5 pr-2">Status</th>
                  <th className="py-1.5">Origin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D8E3F2]/60">
                {readings.slice(0, 15).map((r) => (
                  <tr key={r.id}>
                    <td className="py-1.5 pr-2 font-mono">{r.sensor_code}</td>
                    <td className="py-1.5 pr-2 font-semibold">{r.value} {r.unit}</td>
                    <td className="py-1.5 pr-2">{r.status}</td>
                    <td className="py-1.5 text-[#64748B]">{r.is_simulated ? "Simulated" : "Live"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </MotionSection>
  );
}
