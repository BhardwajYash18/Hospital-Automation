import {
  AlertCircle,
  Bell,
  Bot,
  CheckSquare,
  Clock,
  FileCheck,
  Send,
  Sparkles,
} from "lucide-react";
import { useState } from "react";
import { askAssistant } from "../api/hospiqApi";
import { SeverityBadge, VerificationPill } from "../components/SeverityBadge";
import { ConfidencePill, ErrorBanner, LoadingPanel } from "../components/StatusFeedback";
import type { AssistantAskResponse, SeverityLevel, SourceType, SupportingRecord } from "../types/hospiq";

const SAMPLE_QUESTIONS = [
  "Summarize all pending_review discrepancies across Cardiology, Pharmacy, and OPD.",
  "Which medication clarification calls came in after 6 PM?",
  "What caused the 10:15 AM OPD registration bottleneck?",
];

const FINDING_BORDER: Record<SeverityLevel, string> = {
  Red: "border-l-4 border-l-red-500 border-red-200 bg-red-50/40",
  Amber: "border-l-4 border-l-amber-500 border-amber-200 bg-amber-50/40",
  Green: "border-l-4 border-l-emerald-500 border-emerald-200 bg-emerald-50/40",
};

const SOURCE_TYPE_LABELS: Record<string, string> = {
  voice: "Voice Event",
  image: "Image Event",
  video: "Video Event",
  task: "Task",
  alert: "Alert",
  correlation: "Correlation",
};

const KEY_LABEL_OVERRIDES: Record<string, string> = {
  waiting_count: "Waiting",
  estimated_waiting_count: "Waiting",
  observed_active_counters: "Active Counters",
  active_counters: "Active Counters",
  congestion_level: "Congestion",
  patient_ref: "Patient",
  saline_expected: "Saline Expected",
  saline_observed: "Saline Observed",
  n95_condition: "N95 Condition",
};

function toTitleCaseKey(rawKey: string): string {
  const clean = rawKey.trim().toLowerCase();
  if (KEY_LABEL_OVERRIDES[clean]) return KEY_LABEL_OVERRIDES[clean];
  return clean
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function parseExcerptSnippet(excerpt: string): {
  badges: { label: string; value: string }[];
  prose: string;
} {
  const trimmed = excerpt.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const badges = Object.entries(parsed)
        .filter(([, v]) => v !== null && v !== undefined && typeof v !== "object")
        .map(([k, v]) => ({ label: toTitleCaseKey(k), value: String(v) }));
      return { badges, prose: "" };
    } catch {
      // fall through to regex parser
    }
  }

  const badges: { label: string; value: string }[] = [];
  const snakePairRegex = /\b([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\s*[:=]\s*([^,;|\n]+)/g;
  let remaining = trimmed;
  let match: RegExpExecArray | null;
  while ((match = snakePairRegex.exec(trimmed)) !== null) {
    badges.push({
      label: toTitleCaseKey(match[1]),
      value: match[2].trim().replace(/^["']|["']$/g, ""),
    });
    remaining = remaining.replace(match[0], "");
  }
  const cleanProse = remaining.replace(/^[\s,;|]+|[\s,;|]+$/g, "").replace(/\s{2,}/g, " ");
  return { badges, prose: cleanProse };
}

function formatSourceType(rec: SupportingRecord): string {
  return SOURCE_TYPE_LABELS[rec.source_type] || toTitleCaseKey(rec.source_type);
}

export default function AssistantTab({
  onNavigateTab,
}: {
  onNavigateTab?: (tab: "overview" | "governance") => void;
}) {
  const [question, setQuestion] = useState(SAMPLE_QUESTIONS[0]);
  const [department, setDepartment] = useState("");
  const [sourceType, setSourceType] = useState<SourceType | "">("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [response, setResponse] = useState<AssistantAskResponse | null>(null);
  const [activeRecordId, setActiveRecordId] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    setLoading(true);
    setError("");
    try {
      const res = await askAssistant({
        question: question.trim(),
        department: department.trim() || undefined,
        source_type: sourceType,
      });
      setResponse(res);
      setActiveRecordId(res.supporting_records?.[0]?.record_id || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Assistant query failed");
    } finally {
      setLoading(false);
    }
  };

  const handleJumpToCitation = (eventId: string) => {
    if (!response?.supporting_records?.length) return;
    const exact = response.supporting_records.find(
      (r) => r.record_id === eventId || r.excerpt.includes(eventId)
    );
    if (exact) {
      setActiveRecordId(exact.record_id);
    }
  };

  const selectedRecords =
    response?.supporting_records?.filter(
      (r) => !activeRecordId || r.record_id === activeRecordId
    ) || [];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">
          Unified Cross-Modality Hospital AI Assistant
        </h2>
        <p className="text-sm text-slate-600">
          Ask operational questions across Voice transcripts, Image audits, Video crowd logs, Tasks, and Alerts with scannable findings and source citations.
        </p>
      </div>

      <ErrorBanner error={error} onDismiss={() => setError("")} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4 h-fit"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Bot className="h-4 w-4 text-sky-600" />
              Query Hospital Operations
            </h3>
            <span className="inline-flex items-center gap-1 text-xs text-sky-700">
              <Sparkles className="h-3.5 w-3.5" /> Grounded SQLite
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {SAMPLE_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => setQuestion(q)}
                className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-left text-xs text-sky-800 hover:bg-sky-100"
              >
                {q}
              </button>
            ))}
          </div>

          <textarea
            rows={4}
            required
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none"
          />

          <div className="grid grid-cols-2 gap-3">
            <input
              type="text"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              placeholder="Department filter (optional)"
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <select
              value={sourceType}
              onChange={(e) => setSourceType(e.target.value as SourceType | "")}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">All 3 Modalities</option>
              <option value="voice">Voice Only</option>
              <option value="image">Image Only</option>
              <option value="video">Video Only</option>
            </select>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
            {loading ? "Synthesizing Records..." : "Ask HOSPIQ Assistant"}
          </button>
        </form>

        <div className="lg:col-span-7 space-y-4">
          {loading && <LoadingPanel message="Querying unified hospital_events and structuring clinical findings..." />}

          {!loading && !response && (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
              Select a sample operational question or type your own query to retrieve structured findings and cited records.
            </div>
          )}

          {!loading && response && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
              {/* Header Badges */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700 border border-slate-200">
                    {response.department}
                  </span>
                  <VerificationPill status={response.verification_status} />
                </div>
                <ConfidencePill confidence={response.confidence} />
              </div>

              {/* Bold 1-line Executive Summary Lead */}
              <p className="text-base font-bold leading-snug text-slate-900">
                {response.summary || response.answer}
              </p>

              {/* Structured Finding Cards OR Fallback Answer */}
              {response.findings && response.findings.length > 0 ? (
                <div className="space-y-3">
                  {response.findings.map((finding, idx) => (
                    <div
                      key={`${finding.event_id}-${idx}`}
                      className={`rounded-xl border p-4 shadow-sm space-y-2 ${FINDING_BORDER[finding.severity] || FINDING_BORDER.Amber}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <SeverityBadge severity={finding.severity} />
                          <span className="rounded-md bg-white px-2 py-0.5 text-xs font-semibold text-slate-700 border border-slate-200">
                            {finding.department}
                          </span>
                        </div>
                        {finding.status_note && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-700 border border-slate-200">
                            <AlertCircle className="h-3 w-3 text-amber-600" />
                            {finding.status_note}
                          </span>
                        )}
                      </div>

                      <h4 className="text-sm font-bold text-slate-900">{finding.headline}</h4>
                      <p className="text-xs leading-relaxed text-slate-700">{finding.details}</p>

                      {/* Compact Footer Tags */}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {finding.event_id && (
                          <button
                            type="button"
                            onClick={() => handleJumpToCitation(finding.event_id)}
                            className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-700 border border-sky-200 hover:bg-sky-50"
                          >
                            <FileCheck className="h-3 w-3" />
                            {finding.event_id}
                          </button>
                        )}
                        {finding.alert_id !== null && finding.alert_id !== undefined && (
                          <button
                            type="button"
                            onClick={() => onNavigateTab?.("overview")}
                            className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-red-700 border border-red-200 hover:bg-red-50"
                          >
                            <Bell className="h-3 w-3" />
                            Alert #{finding.alert_id}
                          </button>
                        )}
                        {finding.task_id !== null && finding.task_id !== undefined && (
                          <button
                            type="button"
                            onClick={() => onNavigateTab?.("governance")}
                            className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-700 border border-emerald-200 hover:bg-emerald-50"
                          >
                            <CheckSquare className="h-3 w-3" />
                            Task #{finding.task_id}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                response.answer &&
                response.answer !== response.summary && (
                  <p className="text-sm leading-relaxed text-slate-700">{response.answer}</p>
                )
              )}

              {response.missing_evidence_notice && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <strong>Missing Evidence Notice:</strong> {response.missing_evidence_notice}
                </div>
              )}

              {/* Human-Readable Citation Drawer */}
              {response.supporting_records?.length > 0 && (
                <div className="space-y-2.5 border-t border-slate-100 pt-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Source Citations (Click to Inspect)
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    {response.supporting_records.map((rec) => (
                      <button
                        key={rec.record_id}
                        type="button"
                        onClick={() => setActiveRecordId(rec.record_id)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-mono font-semibold transition ${
                          activeRecordId === rec.record_id
                            ? "border-sky-600 bg-sky-600 text-white"
                            : "border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        <FileCheck className="h-3 w-3" />
                        {rec.record_id} · {rec.timestamp_or_ref}
                      </button>
                    ))}
                  </div>

                  {selectedRecords.map((rec) => {
                    const { badges, prose } = parseExcerptSnippet(rec.excerpt);
                    return (
                      <div
                        key={rec.record_id}
                        className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-sky-700">{rec.record_id}</span>
                            <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 border border-slate-200">
                              {formatSourceType(rec)}
                            </span>
                            <VerificationPill status={rec.verification_status} />
                          </div>
                          <span className="inline-flex items-center gap-1 text-slate-500">
                            <Clock className="h-3 w-3" /> {rec.timestamp_or_ref}
                          </span>
                        </div>

                        {badges.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {badges.map((b, i) => (
                              <span
                                key={i}
                                className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 border border-slate-200"
                              >
                                <span className="text-slate-500">{b.label}:</span>
                                <span className="font-semibold text-slate-900">{b.value}</span>
                              </span>
                            ))}
                          </div>
                        )}

                        {prose && <p className="text-slate-700 leading-relaxed">{prose}</p>}
                      </div>
                    );
                  })}
                </div>
              )}

              <p className="border-t border-slate-100 pt-2 text-[11px] text-slate-500">
                {response.disclaimer}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
