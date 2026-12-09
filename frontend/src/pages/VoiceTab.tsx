import {
  AlertTriangle,
  ClipboardCheck,
  FileAudio,
  MessageSquareText,
  Mic,
  Send,
  Sparkles,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  fetchPatientOrders,
  fetchVoiceLogs,
  runVoiceAsk,
  runVoiceCrossCheck,
  runVoiceSummarize,
} from "../api/hospiqApi";
import LiveVoiceRecorder from "../components/LiveVoiceRecorder";
import MediaDropzone from "../components/MediaDropzone";
import { getSeverityStyle, SeverityBadge, VerificationPill } from "../components/SeverityBadge";
import { ConfidencePill, ErrorBanner, LoadingPanel } from "../components/StatusFeedback";
import type { PatientOrderItem, SeverityLevel, VoiceLogSummary } from "../types/hospiq";

const QUICK_PROMPTS = [
  "Which medication clarification calls came in after 6 PM?",
  "What was discussed for ICU Bed-4 during the evening shift?",
  "Any verbal order conflicts flagged for Ward 3B Bed-14B?",
];

export default function VoiceTab({ onMutated }: { onMutated: () => void }) {
  const [mode, setMode] = useState<"ask" | "summarize" | "cross-check">("ask");
  const [orders, setOrders] = useState<PatientOrderItem[]>([]);
  const [voiceLogs, setVoiceLogs] = useState<VoiceLogSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Record<string, unknown> | null>(null);

  const [question, setQuestion] = useState(QUICK_PROMPTS[0]);
  const [qaWard, setQaWard] = useState("");
  const [qaAudio, setQaAudio] = useState<File | null>(null);
  const [qaScope, setQaScope] = useState<"uploaded_only" | "all_logs">("all_logs");

  const [handoffAudio, setHandoffAudio] = useState<File | null>(null);
  const [handoffTranscript, setHandoffTranscript] = useState("");
  const [ward, setWard] = useState("ICU");
  const [shift, setShift] = useState("Evening 15:00-23:00");
  const [recordedAt, setRecordedAt] = useState("2026-12-08T19:15:00Z");

  const [crossAudio, setCrossAudio] = useState<File | null>(null);
  const [crossTranscript, setCrossTranscript] = useState("");
  const [selectedOrderCode, setSelectedOrderCode] = useState("");

  const loadBaseline = async () => {
    try {
      const [ordRes, logRes] = await Promise.all([fetchPatientOrders(), fetchVoiceLogs()]);
      const list = ordRes.patient_orders || [];
      setOrders(list);
      if (list.length > 0 && !selectedOrderCode) {
        const bed4 = list.find((o) => o.patient_ref.includes("Bed-4"));
        setSelectedOrderCode((bed4 || list[0]).order_code);
      }
      setVoiceLogs(logRes.voice_logs || []);
    } catch {
      // handled gracefully
    }
  };

  useEffect(() => {
    loadBaseline();
  }, []);

  const selectedOrder = orders.find((o) => o.order_code === selectedOrderCode);

  const handleModeSwitch = (next: "ask" | "summarize" | "cross-check") => {
    setMode(next);
    setResult(null);
    setError("");
  };

  const handleQaAudioChange = (file: File | null) => {
    setQaAudio(file);
    setQaScope(file ? "uploaded_only" : "all_logs");
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    setLoading(true);
    setError("");
    try {
      const data = await runVoiceAsk({
        question: question.trim(),
        audioFile: qaAudio,
        ward: qaWard.trim(),
        scope: qaScope,
      });
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Voice query failed");
    } finally {
      setLoading(false);
    }
  };

  const handleSummarize = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!handoffAudio && !handoffTranscript.trim()) return;
    setLoading(true);
    setError("");
    try {
      const data = await runVoiceSummarize({
        audioFile: handoffAudio,
        transcriptText: handoffTranscript,
        ward,
        shift,
        recordedAt,
      });
      setResult(data);
      await loadBaseline();
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Voice summarization failed");
    } finally {
      setLoading(false);
    }
  };

  const handleCrossCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrderCode || (!crossAudio && !crossTranscript.trim())) return;
    setLoading(true);
    setError("");
    try {
      const data = await runVoiceCrossCheck({
        audioFile: crossAudio,
        transcriptText: crossTranscript,
        orderCode: selectedOrderCode,
      });
      setResult(data);
      await loadBaseline();
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Order cross-check failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Voice &amp; Rounds Copilot (Voice + Text)</h2>
          <p className="text-sm text-slate-600">
            Query timestamped call logs, convert ward rounds into ISBAR tasks, and audit spoken vs. digital orders.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
          {[
            { id: "ask", label: "Shift & Triage Query", Icon: MessageSquareText },
            { id: "summarize", label: "Rounds & Handoff", Icon: FileAudio },
            { id: "cross-check", label: "Order-to-Action Tracker", Icon: ClipboardCheck },
          ].map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => handleModeSwitch(id as "ask" | "summarize" | "cross-check")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                mode === id ? "bg-sky-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      <ErrorBanner error={error} onDismiss={() => setError("")} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5 space-y-4">
          {mode === "ask" && (
            <form onSubmit={handleAsk} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">Query Call Logs &amp; Rounds</h3>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-sky-700">
                  <Sparkles className="h-3.5 w-3.5" /> Works with SQLite logs
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {QUICK_PROMPTS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setQuestion(chip)}
                    className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-left text-xs text-sky-800 hover:bg-sky-100"
                  >
                    {chip}
                  </button>
                ))}
              </div>

              <LiveVoiceRecorder
                currentText={question}
                onTextChange={setQuestion}
                disabled={loading}
                label="Dictate Triage Question"
              />
              <textarea
                rows={3}
                required
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none"
              />
              <input
                type="text"
                value={qaWard}
                onChange={(e) => setQaWard(e.target.value)}
                disabled={qaScope === "uploaded_only"}
                placeholder={
                  qaScope === "uploaded_only"
                    ? "Ward filter disabled in Uploaded Audio Only mode"
                    : "Optional ward filter (e.g. ICU, Ward 3B)"
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100 disabled:text-slate-400"
              />
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">Query Scope</span>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-semibold">
                    <button
                      type="button"
                      disabled={!qaAudio}
                      onClick={() => setQaScope("uploaded_only")}
                      title={qaAudio ? "Answer strictly from uploaded audio" : "Attach an audio file first"}
                      className={`rounded-md px-2.5 py-1 transition ${
                        qaScope === "uploaded_only"
                          ? "bg-sky-600 text-white shadow-sm"
                          : "text-slate-600 hover:text-slate-900 disabled:opacity-40"
                      }`}
                    >
                      Uploaded Audio Only
                    </button>
                    <button
                      type="button"
                      onClick={() => setQaScope("all_logs")}
                      className={`rounded-md px-2.5 py-1 transition ${
                        qaScope === "all_logs"
                          ? "bg-slate-900 text-white shadow-sm"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      All Shift Logs (SQLite)
                    </button>
                  </div>
                </div>
                <MediaDropzone
                  file={qaAudio}
                  onFileSelect={handleQaAudioChange}
                  accept=".wav,.mp3,.m4a,.ogg,.webm,audio/*"
                  mediaType="audio"
                  maxSizeLabel="15 MB"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                {loading ? "Querying Voice Logs..." : "Ask Voice Query Bot"}
              </button>
            </form>
          )}

          {mode === "summarize" && (
            <form onSubmit={handleSummarize} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">Ward Rounds &amp; Shift Handoff</h3>
                <button
                  type="button"
                  onClick={() => {
                    setWard("ICU");
                    setShift("Evening 15:00-23:00");
                    setRecordedAt(new Date().toISOString());
                  }}
                  className="rounded bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-700 hover:bg-sky-100"
                >
                  Load Sample Metadata
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input type="text" required value={ward} onChange={(e) => setWard(e.target.value)} placeholder="Ward" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                <input type="text" required value={shift} onChange={(e) => setShift(e.target.value)} placeholder="Shift" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <input type="text" value={recordedAt} onChange={(e) => setRecordedAt(e.target.value)} placeholder="Recorded At ISO" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <LiveVoiceRecorder
                currentText={handoffTranscript}
                onTextChange={setHandoffTranscript}
                onListeningStop={() => setRecordedAt(new Date().toISOString())}
                disabled={loading}
                label="Live Round Dictation"
              />
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Live Round Transcript (Review &amp; Edit before analyzing)
                </label>
                <textarea
                  rows={4}
                  value={handoffTranscript}
                  onChange={(e) => setHandoffTranscript(e.target.value)}
                  placeholder="Click Start Listening to dictate, or type/fix errors here before generating handoff..."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none"
                />
              </div>
              <MediaDropzone file={handoffAudio} onFileSelect={setHandoffAudio} accept=".wav,.mp3,.m4a,.ogg,.webm,audio/*" mediaType="audio" maxSizeLabel="15 MB" />
              <button
                type="submit"
                disabled={loading || (!handoffAudio && !handoffTranscript.trim())}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
              >
                <Mic className="h-4 w-4" />
                {loading ? "Generating Shift Handoff..." : "Generate Shift Handoff"}
              </button>
            </form>
          )}

          {mode === "cross-check" && (
            <form onSubmit={handleCrossCheck} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">Order-to-Action Tracker</h3>
                <button
                  type="button"
                  onClick={() => {
                    const bed4 = orders.find((o) => o.patient_ref === "Bed-4");
                    if (bed4) setSelectedOrderCode(bed4.order_code);
                  }}
                  className="rounded bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-700 hover:bg-sky-100"
                >
                  Select Bed-4
                </button>
              </div>
              <select
                value={selectedOrderCode}
                onChange={(e) => setSelectedOrderCode(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {orders.map((o) => (
                  <option key={o.order_code} value={o.order_code}>
                    {o.order_code} — {o.patient_ref} ({o.ward}, {o.priority})
                  </option>
                ))}
              </select>
              {selectedOrder && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
                  <p className="font-semibold text-slate-800">{selectedOrder.ward} · Status: {selectedOrder.status}</p>
                  <ul className="list-disc pl-4 text-slate-600">
                    {selectedOrder.order_items.map((it, idx) => <li key={idx}>{it}</li>)}
                  </ul>
                </div>
              )}
              <LiveVoiceRecorder
                currentText={crossTranscript}
                onTextChange={setCrossTranscript}
                disabled={loading || !selectedOrderCode}
                label="Dictate Clinical Instruction"
              />
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Spoken Clinical Instruction (Review &amp; Edit before cross-checking)
                </label>
                <textarea
                  rows={3}
                  value={crossTranscript}
                  onChange={(e) => setCrossTranscript(e.target.value)}
                  placeholder="Click Start Listening to dictate spoken instructions, edit typos (e.g., Patient 108), then cross-check..."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none"
                />
              </div>
              <MediaDropzone file={crossAudio} onFileSelect={setCrossAudio} accept=".wav,.mp3,.m4a,.ogg,.webm,audio/*" mediaType="audio" maxSizeLabel="15 MB" />
              <button
                type="submit"
                disabled={loading || !selectedOrderCode || (!crossAudio && !crossTranscript.trim())}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
              >
                <ClipboardCheck className="h-4 w-4" />
                {loading ? "Cross-Checking..." : "Run Order Cross-Check"}
              </button>
            </form>
          )}
        </div>

        <div className="lg:col-span-7 space-y-4">
          {loading && <LoadingPanel message="Analyzing audio & SQLite logs..." />}

          {!loading && result && mode === "ask" && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-slate-900">Grounded Answer</h3>
                  <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                    {qaScope === "uploaded_only" ? "Uploaded Audio Only" : "All Shift Logs (SQLite)"}
                  </span>
                </div>
                <ConfidencePill confidence={result.confidence as number} />
              </div>
              <p className="text-sm text-slate-800">{String(result.answer || "")}</p>
              {typeof result.uncertainty_note === "string" && result.uncertainty_note && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                  <strong>Note:</strong> {result.uncertainty_note}
                </p>
              )}
              {(() => {
                const rawCitations = (
                  Array.isArray(result.citations) && result.citations.length > 0
                    ? result.citations
                    : Array.isArray(result.cited_logs)
                      ? result.cited_logs
                      : []
                ) as { log_id: string; ward: string; timestamp_ref: string; excerpt: string }[];
                if (rawCitations.length === 0) return null;
                return (
                  <div className="space-y-2">
                    {rawCitations.map((c, idx) => (
                      <div key={idx} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs">
                        <span className="font-mono font-bold text-sky-700">{c.log_id} @ {c.timestamp_ref}</span> ({c.ward}): {c.excerpt}
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          )}

          {!loading && result && mode === "summarize" && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-bold text-slate-900">
                  ISBAR Handoff ({String(result.event_code)})
                </h3>
                <div className="flex items-center gap-2">
                  <VerificationPill status={String(result.verification_status || "pending_review")} />
                  <ConfidencePill confidence={result.confidence as number} />
                </div>
              </div>
              <p className="font-mono text-xs text-slate-600">{String(result.evidence_ref || "")}</p>
              {Array.isArray(result.critical_flags) && result.critical_flags.length > 0 && (
                <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-900">
                  <strong className="flex items-center gap-1"><AlertTriangle className="h-3.5 w-3.5" /> Escalations:</strong>
                  <ul className="mt-1 list-disc pl-4">{(result.critical_flags as string[]).map((f, i) => <li key={i}>{f}</li>)}</ul>
                </div>
              )}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {Object.entries((result.isbar as Record<string, string>) || {}).map(([k, v]) => (
                  <div key={k} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs">
                    <p className="font-bold uppercase text-sky-800">{k}</p>
                    <p className="mt-0.5 text-slate-700">{v}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!loading && result && mode === "cross-check" && (
            <div className={`rounded-xl border p-5 shadow-sm space-y-3 ${getSeverityStyle((result.severity as SeverityLevel) || "Amber").card}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SeverityBadge severity={(result.severity as SeverityLevel) || "Amber"} showSubLabel />
                  <VerificationPill status={String(result.verification_status || "pending_review")} />
                </div>
                <ConfidencePill confidence={result.confidence as number} />
              </div>
              <h3 className="text-base font-bold text-slate-900">
                {String(result.status)} — {String(result.order_code)} ({String(result.patient_ref)})
              </h3>
              <p className="font-mono text-xs text-slate-700">{String(result.evidence_ref)}</p>
              <p className="rounded bg-white p-3 text-xs text-slate-800"><strong>Recommended Action:</strong> {String(result.recommended_action)}</p>
            </div>
          )}

          {/* Stored Voice Logs */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-bold text-slate-900">Stored Voice Logs (with Timestamps)</h3>
            <div className="mt-3 space-y-2">
              {voiceLogs.map((vl) => (
                <div key={vl.id} className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs">
                  <div className="flex flex-wrap justify-between font-semibold text-slate-800">
                    <span className="font-mono text-sky-700">VLOG-{vl.id} · {vl.call_type}</span>
                    <span>{vl.ward} · {vl.shift}</span>
                  </div>
                  <p className="mt-1 text-slate-700">{vl.transcript}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
