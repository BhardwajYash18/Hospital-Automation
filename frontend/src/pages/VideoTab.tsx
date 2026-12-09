import {
  Activity,
  Clock,
  Film,
  GitCompare,
  ShieldAlert,
  ShieldCheck,
  Video as VideoIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  fetchOpdCounterLogs,
  runVideoAsk,
  runVideoCorrelate,
  runVideoHighlights,
} from "../api/hospiqApi";
import MediaDropzone from "../components/MediaDropzone";
import { getSeverityStyle, SeverityBadge, VerificationPill } from "../components/SeverityBadge";
import { ConfidencePill, ErrorBanner, LoadingPanel } from "../components/StatusFeedback";
import type { OpdCounterLogItem, SeverityLevel } from "../types/hospiq";

const SAMPLE_CROWD_CHART = [
  { timestamp: "09:45", waiting_count: 11, active_counters: 3 },
  { timestamp: "10:00", waiting_count: 18, active_counters: 2 },
  { timestamp: "10:15", waiting_count: 26, active_counters: 1 },
  { timestamp: "10:30", waiting_count: 22, active_counters: 2 },
  { timestamp: "11:00", waiting_count: 14, active_counters: 3 },
];

export default function VideoTab({ onMutated }: { onMutated: () => void }) {
  const [mode, setMode] = useState<"ask" | "highlights" | "correlate">("ask");
  const [counterLogs, setCounterLogs] = useState<OpdCounterLogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Record<string, unknown> | null>(null);

  const [qaVideo, setQaVideo] = useState<File | null>(null);
  const [question, setQuestion] = useState(
    "Are there crowd bottlenecks or blocked emergency exits in this clip?"
  );
  const [qaZoneId, setQaZoneId] = useState("OPD-WAIT-MAIN");

  const [hlVideo, setHlVideo] = useState<File | null>(null);
  const [hlZoneId, setHlZoneId] = useState("OPD-WAIT-MAIN");
  const [hlShift, setHlShift] = useState("10:00-11:30");

  const [corrVideo, setCorrVideo] = useState<File | null>(null);
  const [selectedLogId, setSelectedLogId] = useState<number>(0);

  useEffect(() => {
    fetchOpdCounterLogs()
      .then((res) => {
        const list = res.opd_counter_logs || [];
        setCounterLogs(list);
        if (list.length > 0) {
          const slot = list.find((l) => l.time_slot === "10:00-11:30");
          setSelectedLogId((slot || list[0]).id);
        }
      })
      .catch(() => {});
  }, []);

  const selectedLog = counterLogs.find((c) => c.id === selectedLogId);

  const handleModeSwitch = (next: "ask" | "highlights" | "correlate") => {
    setMode(next);
    setResult(null);
    setError("");
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qaVideo || !question.trim()) return;
    setLoading(true);
    setError("");
    try {
      const data = await runVideoAsk({ videoFile: qaVideo, question: question.trim(), zoneId: qaZoneId });
      setResult(data);
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Video query failed");
    } finally {
      setLoading(false);
    }
  };

  const handleHighlights = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hlVideo) return;
    setLoading(true);
    setError("");
    try {
      const data = await runVideoHighlights({ videoFile: hlVideo, zoneId: hlZoneId, shiftLabel: hlShift });
      setResult(data);
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Highlight generation failed");
    } finally {
      setLoading(false);
    }
  };

  const handleCorrelate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!corrVideo || !selectedLogId) return;
    setLoading(true);
    setError("");
    try {
      const data = await runVideoCorrelate({ videoFile: corrVideo, counterLogId: selectedLogId });
      setResult(data);
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Video correlation failed");
    } finally {
      setLoading(false);
    }
  };

  const chartData =
    mode === "highlights" && Array.isArray(result?.timeline_events) && result.timeline_events.length > 0
      ? (result.timeline_events as { timestamp: string; waiting_count: number; active_counters_observed: number }[]).map(
          (t) => ({
            timestamp: t.timestamp,
            waiting_count: t.waiting_count,
            active_counters: t.active_counters_observed,
          })
        )
      : SAMPLE_CROWD_CHART;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Flow, Crowd &amp; Safety Analytics (Video + Text)
          </h2>
          <p className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-900 bg-blue-50 border border-blue-300 rounded-full px-2.5 py-0.5 mt-1">
            <ShieldCheck className="h-3.5 w-3.5" />
            Privacy Guardrail: Aggregate crowd density &amp; queue counts only — zero face recognition.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-neutral-300 bg-white p-1">
          {[
            { id: "ask", label: "Footage Q&A", Icon: VideoIcon },
            { id: "highlights", label: "Crowd Timeline", Icon: Film },
            { id: "correlate", label: "OPD Bottleneck Correlator", Icon: GitCompare },
          ].map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => handleModeSwitch(id as "ask" | "highlights" | "correlate")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                mode === id ? "bg-blue-700 text-white" : "text-neutral-700 hover:bg-neutral-100"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      <ErrorBanner error={error} onDismiss={() => setError("")} />

      {/* Recharts Crowd Congestion Chart */}
      <div className="rounded-xl border border-neutral-300 bg-white p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-black">
              Waiting Area Crowd Density &amp; Active Counters ({hlZoneId})
            </h3>
            <p className="text-xs text-neutral-600">
              {mode === "highlights" && result ? "Live video timeline extraction" : "Baseline OPD 10:00–11:30 synthetic congestion curve"}
            </p>
          </div>
          <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-900 border border-blue-200">
            Recharts Live Timeline
          </span>
        </div>
        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#d4d4d4" />
              <XAxis dataKey="timestamp" tick={{ fontSize: 12, fill: "#171717" }} />
              <YAxis tick={{ fontSize: 12, fill: "#171717" }} />
              <Tooltip />
              <Area type="monotone" dataKey="waiting_count" name="Waiting Count" stroke="#1d4ed8" fill="#dbeafe" />
              <Area type="monotone" dataKey="active_counters" name="Active Counters" stroke="#111827" fill="#e5e7eb" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5 space-y-4">
          {mode === "ask" && (
            <form onSubmit={handleAsk} className="rounded-xl border border-neutral-300 bg-white p-5 space-y-4">
              <h3 className="text-sm font-bold text-black">Corridor &amp; Waiting-Area Q&amp;A</h3>
              <MediaDropzone file={qaVideo} onFileSelect={setQaVideo} accept=".mp4,.webm,.mov,video/*" mediaType="video" maxSizeLabel="30 MB" />
              <input type="text" value={qaZoneId} onChange={(e) => setQaZoneId(e.target.value)} placeholder="Zone ID" className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm" />
              <textarea rows={3} required value={question} onChange={(e) => setQuestion(e.target.value)} className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm" />
              <button type="submit" disabled={loading || !qaVideo} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
                <VideoIcon className="h-4 w-4" />
                {loading ? "Analyzing Clip..." : "Query Footage"}
              </button>
            </form>
          )}

          {mode === "highlights" && (
            <form onSubmit={handleHighlights} className="rounded-xl border border-neutral-300 bg-white p-5 space-y-4">
              <h3 className="text-sm font-bold text-black">Generate Crowd Highlight Reel</h3>
              <MediaDropzone file={hlVideo} onFileSelect={setHlVideo} accept=".mp4,.webm,.mov,video/*" mediaType="video" maxSizeLabel="30 MB" />
              <div className="grid grid-cols-2 gap-3">
                <input type="text" required value={hlZoneId} onChange={(e) => setHlZoneId(e.target.value)} placeholder="Zone ID" className="rounded-lg border border-neutral-300 px-3 py-2 text-sm" />
                <input type="text" required value={hlShift} onChange={(e) => setHlShift(e.target.value)} placeholder="Shift" className="rounded-lg border border-neutral-300 px-3 py-2 text-sm" />
              </div>
              <button type="submit" disabled={loading || !hlVideo} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
                <Film className="h-4 w-4" />
                {loading ? "Extracting Highlights..." : "Build Crowd Timeline"}
              </button>
            </form>
          )}

          {mode === "correlate" && (
            <form onSubmit={handleCorrelate} className="rounded-xl border border-neutral-300 bg-white p-5 space-y-4">
              <h3 className="text-sm font-bold text-black">OPD Bottleneck Correlator</h3>
              <select value={selectedLogId} onChange={(e) => setSelectedLogId(Number(e.target.value))} className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm">
                {counterLogs.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.time_slot} — {l.counter_name} ({l.status})
                  </option>
                ))}
              </select>
              {selectedLog && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
                  <p className="font-semibold">{selectedLog.zone_id} · Counters: {selectedLog.active_counters}/{selectedLog.total_counters}</p>
                  <p>Tokens: {selectedLog.tokens_served}/{selectedLog.tokens_issued} served · Wait: {selectedLog.avg_wait_mins} mins</p>
                </div>
              )}
              <MediaDropzone file={corrVideo} onFileSelect={setCorrVideo} accept=".mp4,.webm,.mov,video/*" mediaType="video" maxSizeLabel="30 MB" />
              <button type="submit" disabled={loading || !corrVideo || !selectedLogId} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
                <GitCompare className="h-4 w-4" />
                {loading ? "Correlating Video vs. OPD..." : "Correlate Crowd vs. Counter Logs"}
              </button>
            </form>
          )}
        </div>

        <div className="lg:col-span-7 space-y-4">
          {loading && <LoadingPanel message="Uploading & inspecting video clip via HOSPIQ AI..." />}

          {!loading && !result && (
            <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-10 text-center text-sm text-neutral-600">
              Upload a short MP4/WebM clip (up to 30 MB) to analyze crowd density, queues, and bottlenecks.
            </div>
          )}

          {!loading && result && mode === "ask" && (
            <div className="rounded-xl border border-neutral-300 bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-black">Footage Q&amp;A Result</h3>
                <ConfidencePill confidence={result.confidence as number} />
              </div>
              <p className="text-sm text-neutral-800">{String(result.answer || "")}</p>
              {Array.isArray(result.safety_hazards) && result.safety_hazards.length > 0 && (
                <div className="rounded-lg border-2 border-black bg-neutral-100 p-3 text-xs text-black">
                  <strong className="flex items-center gap-1"><ShieldAlert className="h-3.5 w-3.5" /> Safety Hazards:</strong>
                  <ul className="mt-1 list-disc pl-4">{(result.safety_hazards as string[]).map((h, i) => <li key={i}>{h}</li>)}</ul>
                </div>
              )}
              {Array.isArray(result.timestamps) && (
                <div className="space-y-1.5">
                  {(result.timestamps as { start_sec: string; end_sec: string; observation: string }[]).map((t, i) => (
                    <div key={i} className="flex items-start gap-2 rounded bg-neutral-100 p-2 text-xs">
                      <span className="inline-flex items-center gap-1 rounded bg-blue-50 border border-blue-200 px-2 py-0.5 font-mono font-semibold text-blue-900">
                        <Clock className="h-3 w-3" /> {t.start_sec}-{t.end_sec}
                      </span>
                      <span>{t.observation}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {!loading && result && mode === "highlights" && (
            <div className="rounded-xl border border-neutral-300 bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-black">
                  Highlight Timeline ({String(result.event_code)})
                </h3>
                <VerificationPill status={String(result.verification_status || "pending_review")} />
              </div>
              <p className="text-sm text-neutral-800">{String(result.executive_summary || "")}</p>
            </div>
          )}

          {!loading && result && mode === "correlate" && (
            <div className={`rounded-xl border p-5 space-y-3 ${getSeverityStyle((result.severity as SeverityLevel) || "Amber").card}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SeverityBadge severity={(result.severity as SeverityLevel) || "Amber"} showSubLabel />
                  <VerificationPill status={String(result.verification_status || "pending_review")} />
                </div>
                <ConfidencePill confidence={result.confidence as number} />
              </div>
              <h3 className="text-base font-bold text-black">
                {String(result.status)} — {String(result.zone_id)}
              </h3>
              <p className="font-mono text-xs text-neutral-700">{String(result.evidence_ref)}</p>
              <div className="rounded border border-neutral-300 bg-white p-3 text-xs space-y-1">
                <p className="font-bold text-blue-800 flex items-center gap-1"><Activity className="h-3.5 w-3.5" /> Staffing Recommendation:</p>
                <p>{String(result.recommended_action)}</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
