import { Loader2, Mic, MicOff, Radio, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { transcribeLiveVoice } from "../api/hospiqApi";
import type {
  SpeakerRole,
  SpeakerSegment,
  VoiceLanguage,
  VoiceTask,
} from "../types/hospiq";

type VoiceModeValue =
  | "auto:transcribe"
  | "auto:translate"
  | "en:transcribe"
  | "hi:transcribe"
  | "mr:transcribe";

const VOICE_MODE_OPTIONS: Array<{
  value: VoiceModeValue;
  label: string;
  language: VoiceLanguage;
  task: VoiceTask;
}> = [
  { value: "auto:transcribe", label: "Auto-Detect", language: "auto", task: "transcribe" },
  { value: "auto:translate", label: "Translate -> English", language: "auto", task: "translate" },
  { value: "en:transcribe", label: "English", language: "en", task: "transcribe" },
  { value: "hi:transcribe", label: "Hindi (हिन्दी)", language: "hi", task: "transcribe" },
  { value: "mr:transcribe", label: "Marathi (मराठी)", language: "mr", task: "transcribe" },
];

interface LiveVoiceRecorderProps {
  currentText: string;
  onTextChange: (nextText: string) => void;
  segments?: SpeakerSegment[];
  onSegmentsChange?: (nextSegments: SpeakerSegment[]) => void;
  onListeningStop?: (finalText: string) => void;
  onEngineUsed?: (engine: string) => void;
  voiceLanguage?: VoiceLanguage;
  voiceTask?: VoiceTask;
  onLanguageModeChange?: (language: VoiceLanguage, task: VoiceTask) => void;
  staffName?: string;
  disabled?: boolean;
  label?: string;
}

const VAD_RMS_THRESHOLD = 0.02;
const BAR_COUNT = 16;
const PARTIAL_INTERVAL_MS = 3500;
const PARTIAL_MAX_SECONDS = 15;
const MIN_PARTIAL_SECONDS = 0.8;
const ACTIVE_TAIL_LOCK_SEC = 4.0;

function promoteLockedTurns(
  sessionSegs: SpeakerSegment[],
  existingLocked: SpeakerSegment[],
  lockCutoffSec: number
): { locked: SpeakerSegment[]; lockedUntil: number } {
  const locked = [...existingLocked];
  let lockedUntil =
    locked.length > 0 ? Math.max(...locked.map((seg) => seg.end)) : 0;

  for (const seg of sessionSegs) {
    if (
      seg.text.trim().length > 0 &&
      seg.end <= lockCutoffSec &&
      seg.end > lockedUntil + 0.05
    ) {
      locked.push({ ...seg });
      lockedUntil = seg.end;
    }
  }
  return { locked, lockedUntil };
}

function selectActiveTailSegments(
  absSegs: SpeakerSegment[],
  lockedCount: number,
  lockedUntil: number
): SpeakerSegment[] {
  if (lockedCount === 0) return absSegs;
  return absSegs
    .filter((seg) => {
      const mid = (seg.start + seg.end) / 2;
      return mid > lockedUntil + 0.05 && seg.end > lockedUntil + 0.25;
    })
    .map((seg) =>
      seg.start < lockedUntil
        ? { ...seg, start: Number(lockedUntil.toFixed(2)) }
        : seg
    );
}

function dedupeSegments(segs: SpeakerSegment[]): SpeakerSegment[] {
  const out: SpeakerSegment[] = [];
  for (const seg of segs) {
    const cleanText = seg.text.trim();
    if (!cleanText) continue;
    const prev = out[out.length - 1];
    if (
      prev &&
      Math.abs(prev.start - seg.start) <= 0.25 &&
      prev.text.trim().toLowerCase() === cleanText.toLowerCase()
    ) {
      continue;
    }
    out.push({ ...seg, text: cleanText });
  }
  return out;
}

const ROLE_ORDER: SpeakerRole[] = ["Clinician", "Patient", "Companion"];
const ROLE_BADGE_STYLE: Record<SpeakerRole, string> = {
  Clinician: "border-blue-300 bg-blue-50 text-blue-900 hover:bg-blue-100",
  Patient: "border-black bg-black text-white hover:bg-neutral-800",
  Companion: "border-neutral-400 bg-white text-black hover:bg-neutral-100",
};

function formatTimer(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatSegSec(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = (sec % 60).toFixed(1).padStart(4, "0");
  return `${String(mins).padStart(2, "0")}:${rem}`;
}

function formatSegmentsToTranscript(segs: SpeakerSegment[]): string {
  return segs
    .filter((s) => s.text.trim().length > 0)
    .map((s) => `[${s.role}] ${s.text.trim()}`)
    .join("\n");
}

function sliceLatestSeconds(
  chunks: Float32Array[],
  sampleRate: number,
  maxSeconds: number
): { sliced: Float32Array[]; totalSamples: number } {
  const maxSamples = Math.floor(sampleRate * maxSeconds);
  const collected: Float32Array[] = [];
  let count = 0;

  for (let i = chunks.length - 1; i >= 0; i -= 1) {
    const c = chunks[i];
    if (count + c.length >= maxSamples) {
      const keep = maxSamples - count;
      if (keep > 0) {
        collected.unshift(c.subarray(c.length - keep));
        count += keep;
      }
      break;
    }
    collected.unshift(c);
    count += c.length;
  }

  return { sliced: collected, totalSamples: count };
}

function encodeWav16kMono(chunks: Float32Array[], sourceSampleRate: number): Blob {
  let totalLength = 0;
  for (const c of chunks) totalLength += c.length;
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  const targetRate = 16000;
  const ratio = sourceSampleRate / targetRate;
  const outputLength = Math.max(1, Math.floor(merged.length / ratio));
  const pcm = new Int16Array(outputLength);
  for (let i = 0; i < outputLength; i += 1) {
    const srcIdx = Math.min(merged.length - 1, Math.floor(i * ratio));
    const clamped = Math.max(-1, Math.min(1, merged[srcIdx]));
    pcm[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  const writeStr = (pos: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(pos + i, str.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i += 1) {
    view.setInt16(44 + i * 2, pcm[i], true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

export default function LiveVoiceRecorder({
  currentText: _currentText,
  onTextChange,
  segments: controlledSegments,
  onSegmentsChange,
  onListeningStop,
  onEngineUsed,
  voiceLanguage,
  voiceTask,
  onLanguageModeChange,
  staffName = "Dr. A. Sharma",
  disabled = false,
  label = "Live Streaming Diarization & Dictation",
}: LiveVoiceRecorderProps) {
  const [internalMode, setInternalMode] = useState<VoiceModeValue>("auto:transcribe");
  const selectedModeValue: VoiceModeValue =
    voiceLanguage && voiceTask
      ? (`${voiceLanguage}:${voiceTask}` as VoiceModeValue)
      : internalMode;
  const activeMode =
    VOICE_MODE_OPTIONS.find((opt) => opt.value === selectedModeValue) ?? VOICE_MODE_OPTIONS[0];

  const handleModeSelect = (val: VoiceModeValue) => {
    setInternalMode(val);
    const chosen = VOICE_MODE_OPTIONS.find((opt) => opt.value === val);
    if (chosen && onLanguageModeChange) {
      onLanguageModeChange(chosen.language, chosen.task);
    }
  };
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isStreamingPartial, setIsStreamingPartial] = useState(false);
  const [voiceDetected, setVoiceDetected] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(BAR_COUNT).fill(8));
  const [errorMessage, setErrorMessage] = useState("");
  const [localSegments, setLocalSegments] = useState<SpeakerSegment[]>([]);

  const activeSegments = controlledSegments ?? localSegments;

  const isMountedRef = useRef(true);
  const isStartingRef = useRef(false);
  const isChunkInFlightRef = useRef(false);
  const partialAbortRef = useRef<AbortController | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const sampleRateRef = useRef(16000);
  const totalCapturedSamplesRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const meterTimerRef = useRef<number | null>(null);
  const partialTimerRef = useRef<number | null>(null);
  const baseTextRef = useRef("");
  const baseSegmentsRef = useRef<SpeakerSegment[]>([]);
  const lockedTurnsRef = useRef<SpeakerSegment[]>([]);
  const sessionSegmentsRef = useRef<SpeakerSegment[]>([]);
  const latestFullTextRef = useRef("");

  const stopAllHardware = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (meterTimerRef.current !== null) {
      window.clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    if (partialTimerRef.current !== null) {
      window.clearInterval(partialTimerRef.current);
      partialTimerRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore disconnect error
      }
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (audioContextRef.current) {
      void audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    pcmChunksRef.current = [];
    if (isMountedRef.current) {
      setVoiceDetected(false);
      setLevels(Array(BAR_COUNT).fill(8));
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      partialAbortRef.current?.abort();
      stopAllHardware();
    };
  }, [stopAllHardware]);

  const commitSegments = useCallback(
    (next: SpeakerSegment[]) => {
      setLocalSegments(next);
      onSegmentsChange?.(next);
      const formatted = formatSegmentsToTranscript(next);
      latestFullTextRef.current = formatted;
      onTextChange(formatted);
    },
    [onSegmentsChange, onTextChange]
  );

  const cycleSegmentRole = (index: number) => {
    if (isListening || isTranscribing) return;
    const next = activeSegments.map((seg, idx) => {
      if (idx !== index) return seg;
      const curPos = ROLE_ORDER.indexOf(seg.role);
      const nextRole = ROLE_ORDER[(curPos + 1) % ROLE_ORDER.length];
      return { ...seg, role: nextRole };
    });
    commitSegments(next);
  };

  const updateSegmentText = (index: number, nextText: string) => {
    if (isListening || isTranscribing) return;
    const next = activeSegments.map((seg, idx) =>
      idx === index ? { ...seg, text: nextText } : seg
    );
    commitSegments(next);
  };

  const sendPartialChunk = useCallback(async () => {
    if (!isMountedRef.current || isChunkInFlightRef.current) return;
    const sr = sampleRateRef.current;
    const { sliced, totalSamples } = sliceLatestSeconds(
      pcmChunksRef.current,
      sr,
      PARTIAL_MAX_SECONDS
    );
    if (totalSamples < Math.floor(sr * MIN_PARTIAL_SECONDS)) return;

    const totalCapturedSec = totalCapturedSamplesRef.current / Math.max(1, sr);
    const slicedSec = totalSamples / Math.max(1, sr);
    const windowOffsetSec = Math.max(0, totalCapturedSec - slicedSec);

    const controller = new AbortController();
    partialAbortRef.current = controller;
    isChunkInFlightRef.current = true;
    setIsStreamingPartial(true);

    try {
      const wavBlob = encodeWav16kMono(sliced, sr);
      const chunkFile = new File([wavBlob], "live_stream_chunk.wav", { type: "audio/wav" });
      const res = await transcribeLiveVoice(chunkFile, staffName, {
        partial: true,
        signal: controller.signal,
        language: activeMode.language,
        task: activeMode.task,
      });
      if (!isMountedRef.current || controller.signal.aborted) return;

      if (res.engine && onEngineUsed) {
        onEngineUsed(res.engine);
      }

      if (res.engine === "offline-mock") {
        setErrorMessage(
          "Live voice transcription fell back to offline mock. Verify GEMINI_API_KEY and retry."
        );
        return;
      }

      const lockCutoffSec = Math.max(0, totalCapturedSec - ACTIVE_TAIL_LOCK_SEC);
      const { locked, lockedUntil } = promoteLockedTurns(
        sessionSegmentsRef.current,
        lockedTurnsRef.current,
        lockCutoffSec
      );
      lockedTurnsRef.current = locked;

      const partialSegs = res.segments || [];
      if (partialSegs.length > 0) {
        const absPartialSegs: SpeakerSegment[] = partialSegs.map((seg) => ({
          ...seg,
          start: Number((windowOffsetSec + seg.start).toFixed(2)),
          end: Number((windowOffsetSec + seg.end).toFixed(2)),
        }));
        const activeTail = selectActiveTailSegments(
          absPartialSegs,
          locked.length,
          lockedUntil
        );
        const nextSession = dedupeSegments([...locked, ...activeTail]);
        sessionSegmentsRef.current = nextSession;
        const mergedSegs = dedupeSegments([...baseSegmentsRef.current, ...nextSession]);
        setLocalSegments(mergedSegs);
        onSegmentsChange?.(mergedSegs);
        const formatted = formatSegmentsToTranscript(mergedSegs);
        latestFullTextRef.current = formatted;
        onTextChange(formatted);
      } else if (res.transcript.trim() && locked.length === 0) {
        const combined = [baseTextRef.current, res.transcript.trim()]
          .filter(Boolean)
          .join("\n")
          .trim();
        latestFullTextRef.current = combined;
        onTextChange(combined);
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError") && isMountedRef.current) {
        setErrorMessage(
          err instanceof Error ? err.message : "Live chunk transcription failed."
        );
      }
    } finally {
      if (partialAbortRef.current === controller) {
        partialAbortRef.current = null;
      }
      isChunkInFlightRef.current = false;
      if (isMountedRef.current) {
        setIsStreamingPartial(false);
      }
    }
  }, [
    activeMode.language,
    activeMode.task,
    onEngineUsed,
    onSegmentsChange,
    onTextChange,
    staffName,
  ]);

  const startListening = async () => {
    if (isStartingRef.current || isListening || isTranscribing) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setErrorMessage(
        "Microphone capture is unavailable in this browser context. Upload a .wav file or type below."
      );
      return;
    }

    isStartingRef.current = true;
    setErrorMessage("");
    baseTextRef.current = "";
    baseSegmentsRef.current = [];
    lockedTurnsRef.current = [];
    sessionSegmentsRef.current = [];
    totalCapturedSamplesRef.current = 0;
    latestFullTextRef.current = "";
    setLocalSegments([]);
    onSegmentsChange?.([]);
    onTextChange("");
    setElapsedSeconds(0);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!isMountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      if (audioCtx.state === "suspended") {
        await audioCtx.resume();
      }

      streamRef.current = stream;
      audioContextRef.current = audioCtx;
      sampleRateRef.current = audioCtx.sampleRate || 16000;
      pcmChunksRef.current = [];

      const source = audioCtx.createMediaStreamSource(stream);
      const processor = audioCtx.createScriptProcessor(4096, 1, 1);
      const silentGain = audioCtx.createGain();
      silentGain.gain.value = 0;

      let latestRms = 0;
      processor.onaudioprocess = (ev) => {
        const input = ev.inputBuffer.getChannelData(0);
        pcmChunksRef.current.push(new Float32Array(input));
        totalCapturedSamplesRef.current += input.length;
        let sumSq = 0;
        for (let i = 0; i < input.length; i += 1) {
          sumSq += input[i] * input[i];
        }
        latestRms = Math.sqrt(sumSq / Math.max(1, input.length));
      };

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(audioCtx.destination);
      processorRef.current = processor;

      setIsListening(true);

      timerRef.current = window.setInterval(() => {
        if (isMountedRef.current) setElapsedSeconds((prev) => prev + 1);
      }, 1000);

      meterTimerRef.current = window.setInterval(() => {
        if (!isMountedRef.current) return;
        const speaking = latestRms > VAD_RMS_THRESHOLD;
        setVoiceDetected(speaking);
        const basePct = Math.min(95, Math.max(10, Math.round(latestRms * 750)));
        setLevels(
          Array.from({ length: BAR_COUNT }, (_, i) => {
            const jitter = ((i % 4) + 1) * (speaking ? 12 : 3);
            return Math.min(100, Math.max(8, Math.round(basePct * 0.7 + jitter)));
          })
        );
      }, 100);

      partialTimerRef.current = window.setInterval(() => {
        void sendPartialChunk();
      }, PARTIAL_INTERVAL_MS);
    } catch (err) {
      stopAllHardware();
      const msg =
        err instanceof Error && err.name === "NotAllowedError"
          ? "Microphone permission was denied. Allow mic access in your browser or type below."
          : err instanceof Error && err.name === "NotFoundError"
            ? "No microphone device was found on this system."
            : err instanceof Error
              ? err.message
              : "Unable to open microphone.";
      setErrorMessage(msg);
    } finally {
      isStartingRef.current = false;
    }
  };

  const stopListening = useCallback(async () => {
    partialAbortRef.current?.abort();
    partialAbortRef.current = null;
    isChunkInFlightRef.current = false;
    setIsStreamingPartial(false);

    const capturedChunks = [...pcmChunksRef.current];
    const capturedRate = sampleRateRef.current;
    const totalRecordedSec = totalCapturedSamplesRef.current / Math.max(1, capturedRate);

    stopAllHardware();
    if (isMountedRef.current) setIsListening(false);

    if (capturedChunks.length > 0) {
      setIsTranscribing(true);
      setErrorMessage("");
      const { locked, lockedUntil } = promoteLockedTurns(
        sessionSegmentsRef.current,
        lockedTurnsRef.current,
        Math.max(0, totalRecordedSec - ACTIVE_TAIL_LOCK_SEC)
      );
      lockedTurnsRef.current = locked;

      try {
        const wavBlob = encodeWav16kMono(capturedChunks, capturedRate);
        const wavFile = new File([wavBlob], "live_dictation.wav", { type: "audio/wav" });
        const res = await transcribeLiveVoice(wavFile, staffName, {
          partial: false,
          language: activeMode.language,
          task: activeMode.task,
        });
        if (res.engine && onEngineUsed && isMountedRef.current) {
          onEngineUsed(res.engine);
        }
        if (res.engine === "offline-mock") {
          if (isMountedRef.current) {
            setErrorMessage(
              "Transcription engine returned offline fallback instead of live speech recognition. Check GEMINI_API_KEY / voice server and retry."
            );
          }
          return;
        }
        const finalSegs = res.segments || [];
        if (finalSegs.length > 0 && isMountedRef.current) {
          const finalTail = selectActiveTailSegments(
            finalSegs,
            locked.length,
            lockedUntil
          );
          const resolvedSession = dedupeSegments([...locked, ...finalTail]);
          sessionSegmentsRef.current = resolvedSession;
          const merged = dedupeSegments([
            ...baseSegmentsRef.current,
            ...(resolvedSession.length > 0 ? resolvedSession : sessionSegmentsRef.current),
          ]);
          commitSegments(merged);
        } else if (locked.length > 0 && isMountedRef.current) {
          commitSegments(dedupeSegments([...baseSegmentsRef.current, ...locked]));
        } else {
          const spoken = (res.transcript || "").trim();
          if (spoken && isMountedRef.current) {
            const combined = [baseTextRef.current, spoken].filter(Boolean).join("\n").trim();
            latestFullTextRef.current = combined;
            onTextChange(combined);
          }
        }
      } catch (err) {
        if (isMountedRef.current) {
          setErrorMessage(
            err instanceof Error
              ? `Transcription failed: ${err.message}`
              : "Could not transcribe captured audio."
          );
        }
      } finally {
        if (isMountedRef.current) setIsTranscribing(false);
      }
    }

    if (onListeningStop) {
      onListeningStop(latestFullTextRef.current);
    }
  }, [
    activeMode.language,
    activeMode.task,
    commitSegments,
    onEngineUsed,
    onListeningStop,
    onTextChange,
    staffName,
    stopAllHardware,
  ]);

  const turnsLocked = disabled || isListening || isTranscribing;

  return (
    <div className="rounded-xl border border-neutral-300 bg-white p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Radio className={`h-4 w-4 ${isListening ? "text-red-700" : "text-blue-700"}`} />
          <span className="text-xs font-semibold text-black">{label}</span>
        </div>

        <div className="flex items-center gap-2">
          {isListening && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                voiceDetected
                  ? "border-blue-700 bg-blue-700 text-white"
                  : "border-neutral-300 bg-white text-neutral-700"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  voiceDetected ? "bg-white" : "bg-neutral-400"
                }`}
              />
              {voiceDetected ? "Voice Detected" : "Listening"}
            </span>
          )}
          <span className="rounded-md border border-neutral-300 bg-neutral-50 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-black">
            {formatTimer(elapsedSeconds)}
          </span>
        </div>
      </div>

      {errorMessage && (
        <div className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-2 text-xs text-red-900">
          <MicOff className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Live Volume Meter */}
      <div className="flex h-7 items-end justify-between gap-1 rounded-lg border border-neutral-300 bg-neutral-50 px-2.5 py-1">
        {levels.map((pct, idx) => (
          <div
            key={idx}
            style={{ height: `${pct}%` }}
            className={`w-full rounded-sm transition-all duration-75 ${
              isListening
                ? voiceDetected
                  ? "bg-blue-700"
                  : "bg-blue-300"
                : "bg-neutral-300"
            }`}
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {!isListening ? (
            <button
              type="button"
              disabled={disabled || isTranscribing}
              onClick={() => void startListening()}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {isTranscribing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Finalizing Diarization...
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5" />
                  Start Mic Dictation
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void stopListening()}
              className="inline-flex items-center gap-2 rounded-lg bg-black px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-neutral-800"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              Stop Recording
            </button>
          )}

          <select
            aria-label="Voice language and task"
            disabled={disabled || isListening || isTranscribing}
            value={activeMode.value}
            onChange={(e) => handleModeSelect(e.target.value as VoiceModeValue)}
            className="rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-black focus:border-blue-700 focus:outline-none disabled:opacity-50"
          >
            {VOICE_MODE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <span className="inline-flex items-center gap-1.5 text-[11px] text-neutral-600">
          {isTranscribing ? (
            "Running final authoritative speaker pass..."
          ) : isListening ? (
            <>
              {isStreamingPartial && <Loader2 className="h-3 w-3 animate-spin text-blue-700" />}
              <span>
                {isStreamingPartial
                  ? "Live categorizing..."
                  : "Streaming diarization every 3.5s..."}
              </span>
            </>
          ) : (
            "Loads into editable box below — requires staff Verify & Analyze."
          )}
        </span>
      </div>

      {activeSegments.length > 0 && (
        <div className="space-y-2 border-t border-neutral-200 pt-2.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-neutral-700">
            <span>
              {isListening
                ? "Live Speaker Turns (unlocks for editing on Stop)"
                : "Diarized Speaker Turns (click role badge to reassign)"}
            </span>
            <span className="font-mono tabular-nums text-neutral-600">
              {activeSegments.length} {activeSegments.length === 1 ? "turn" : "turns"}
            </span>
          </div>
          <div className="max-h-52 space-y-2 overflow-y-auto pr-0.5">
            {activeSegments.map((seg, idx) => (
              <div
                key={`${seg.speaker_id}-${seg.start}-${idx}`}
                className="rounded-lg border border-neutral-300 bg-neutral-50 p-2 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={turnsLocked}
                    onClick={() => cycleSegmentRole(idx)}
                    title={
                      isListening
                        ? "Role badge unlocks when recording stops"
                        : "Click to cycle role: Clinician / Patient / Companion"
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
                  disabled={turnsLocked}
                  value={seg.text}
                  onChange={(e) => updateSegmentText(idx, e.target.value)}
                  aria-label={`${seg.role} turn text`}
                  className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1 text-xs text-black focus:border-blue-700 focus:outline-none disabled:bg-neutral-100 disabled:text-neutral-700"
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
