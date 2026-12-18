import type { ReactNode } from "react";
import type { SpeakerRole, SpeakerSegment } from "../types/hospiq";

const ROLE_ORDER: SpeakerRole[] = ["Clinician", "Patient", "Companion"];
const ROLE_BADGE_STYLE: Record<SpeakerRole, string> = {
  Clinician: "border-blue-300 bg-blue-50 text-blue-900 hover:bg-blue-100",
  Patient: "border-black bg-black text-white hover:bg-neutral-800",
  Companion: "border-neutral-400 bg-white text-black hover:bg-neutral-100",
};

const LANG_LABEL_MAP: Record<string, string> = {
  mr: "Marathi (mr)",
  hi: "Hindi (hi)",
  en: "English (en)",
  gu: "Gujarati (gu)",
  ta: "Tamil (ta)",
  hinglish: "Hinglish",
  mixed: "Mixed (mixed)",
};

function formatLangBadge(code?: string | null): string {
  if (!code || code === "auto") return "Auto";
  const key = code.trim().toLowerCase();
  return LANG_LABEL_MAP[key] || `${key.toUpperCase()} (${key})`;
}

function formatSegSec(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = (sec % 60).toFixed(1).padStart(4, "0");
  return `${String(mins).padStart(2, "0")}:${rem}`;
}

export function formatDoctorTranscript(segs: SpeakerSegment[]): string {
  return segs
    .map((s) => {
      const english = (s.english_text ?? s.text ?? s.native_text ?? "").trim();
      return english ? `[${s.role}] ${english}` : "";
    })
    .filter(Boolean)
    .join("\n");
}

interface DualTranscriptPanelProps {
  englishTranscript: string;
  onEnglishTranscriptChange: (nextText: string) => void;
  segments: SpeakerSegment[];
  onSegmentsChange: (nextSegments: SpeakerSegment[]) => void;
  detectedLanguage?: string | null;
  disabled?: boolean;
  doctorPlaceholder?: string;
  doctorActions?: ReactNode;
  headerBadge?: ReactNode;
}

export default function DualTranscriptPanel({
  englishTranscript,
  onEnglishTranscriptChange,
  segments,
  onSegmentsChange,
  detectedLanguage,
  disabled = false,
  doctorPlaceholder = "Speak using the mic, upload audio, or type observed intake symptoms here...",
  doctorActions,
  headerBadge,
}: DualTranscriptPanelProps) {
  const resolvedLang =
    detectedLanguage && detectedLanguage !== "auto"
      ? detectedLanguage
      : segments.find((s) => s.detected_language && s.detected_language !== "en")
          ?.detected_language ||
        segments[0]?.detected_language ||
        "en";

  const commitSegments = (next: SpeakerSegment[]) => {
    onSegmentsChange(next);
    const formatted = formatDoctorTranscript(next);
    onEnglishTranscriptChange(formatted);
  };

  const cycleRole = (index: number) => {
    if (disabled) return;
    const next = segments.map((seg, idx) => {
      if (idx !== index) return seg;
      const cur = ROLE_ORDER.indexOf(seg.role);
      return { ...seg, role: ROLE_ORDER[(cur + 1) % ROLE_ORDER.length] };
    });
    commitSegments(next);
  };

  const updateEnglish = (index: number, nextVal: string) => {
    if (disabled) return;
    const next = segments.map((seg, idx) =>
      idx === index ? { ...seg, text: nextVal, english_text: nextVal } : seg
    );
    commitSegments(next);
  };

  const updateNative = (index: number, nextVal: string) => {
    if (disabled) return;
    const next = segments.map((seg, idx) =>
      idx === index ? { ...seg, native_text: nextVal } : seg
    );
    onSegmentsChange(next);
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Box 1 (Top): Doctor View (English) */}
      <div className="rounded-xl border border-blue-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-100 pb-2">
          <div>
            <h3 className="text-sm font-bold text-black">Doctor View (English)</h3>
            <p className="text-[11px] text-neutral-600">
              Verified English turns feed directly into triage synthesis.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {headerBadge}
            {segments.length > 0 && (
              <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-blue-900">
                {segments.length} {segments.length === 1 ? "turn" : "turns"}
              </span>
            )}
          </div>
        </div>

        {segments.length > 0 ? (
          <div className="max-h-60 space-y-2 overflow-y-auto pr-0.5">
            {segments.map((seg, idx) => (
              <div
                key={`doc-${seg.speaker_id}-${seg.start}-${idx}`}
                className="rounded-lg border border-neutral-300 bg-neutral-50 p-2 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => cycleRole(idx)}
                    title={
                      disabled
                        ? "Role badge unlocks when recording stops"
                        : "Click to reassign role (Clinician / Patient / Companion)"
                    }
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition disabled:opacity-65 ${ROLE_BADGE_STYLE[seg.role]}`}
                  >
                    {seg.role}
                  </button>
                  <span className="font-mono text-[11px] tabular-nums text-neutral-600">
                    {formatSegSec(seg.start)} - {formatSegSec(seg.end)} · {seg.speaker_id}
                  </span>
                </div>
                <input
                  type="text"
                  disabled={disabled}
                  value={seg.english_text ?? seg.text}
                  onChange={(e) => updateEnglish(idx, e.target.value)}
                  aria-label={`Doctor English view ${seg.role} turn ${idx + 1}`}
                  className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-black focus:border-blue-700 focus:outline-none disabled:bg-neutral-100 disabled:text-neutral-700"
                />
              </div>
            ))}
          </div>
        ) : (
          <textarea
            rows={5}
            disabled={disabled}
            value={englishTranscript}
            onChange={(e) => onEnglishTranscriptChange(e.target.value)}
            placeholder={doctorPlaceholder}
            className="w-full rounded-xl border border-neutral-300 px-3.5 py-2.5 text-xs text-black focus:border-blue-700 focus:outline-none disabled:bg-neutral-100"
          />
        )}

        {doctorActions && <div className="pt-1">{doctorActions}</div>}
      </div>

      {/* Box 2 (Bottom): Patient View (Detected Native Language) */}
      <div className="rounded-xl border border-neutral-300 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-2">
          <div>
            <h3 className="text-sm font-bold text-black">
              Patient View (Detected Native Language)
            </h3>
            <p className="text-[11px] text-neutral-600">
              Patient speech and Clinician questions translated into the patient&apos;s language.
            </p>
          </div>
          <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-bold text-blue-900">
            {formatLangBadge(resolvedLang)}
          </span>
        </div>

        {segments.length > 0 ? (
          <div className="max-h-60 space-y-2 overflow-y-auto pr-0.5">
            {segments.map((seg, idx) => (
              <div
                key={`pat-${seg.speaker_id}-${seg.start}-${idx}`}
                className="rounded-lg border border-neutral-300 bg-neutral-50 p-2 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => cycleRole(idx)}
                    title={
                      disabled
                        ? "Role badge unlocks when recording stops"
                        : "Click to reassign role (Clinician / Patient / Companion)"
                    }
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition disabled:opacity-65 ${ROLE_BADGE_STYLE[seg.role]}`}
                  >
                    {seg.role}
                  </button>
                  <span className="font-mono text-[11px] tabular-nums text-neutral-600">
                    {formatSegSec(seg.start)} - {formatSegSec(seg.end)} ·{" "}
                    {formatLangBadge(seg.detected_language || resolvedLang)}
                  </span>
                </div>
                <input
                  type="text"
                  disabled={disabled}
                  value={seg.native_text ?? seg.text}
                  onChange={(e) => updateNative(idx, e.target.value)}
                  aria-label={`Patient native view ${seg.role} turn ${idx + 1}`}
                  className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-black focus:border-blue-700 focus:outline-none disabled:bg-neutral-100 disabled:text-neutral-700"
                />
              </div>
            ))}
          </div>
        ) : (
          <p className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-xs text-neutral-600">
            Patient-language speaker turns and bidirectional translations of Clinician questions appear here once audio is captured.
          </p>
        )}
      </div>
    </div>
  );
}
