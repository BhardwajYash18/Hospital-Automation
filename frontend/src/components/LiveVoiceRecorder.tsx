import { Mic, MicOff, Radio, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

interface LiveVoiceRecorderProps {
  currentText: string;
  onTextChange: (nextText: string) => void;
  onListeningStop?: (finalText: string) => void;
  disabled?: boolean;
  label?: string;
}

const VAD_RMS_THRESHOLD = 0.022;
const BAR_COUNT = 16;

function formatTimer(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function LiveVoiceRecorder({
  currentText,
  onTextChange,
  onListeningStop,
  disabled = false,
  label = "Live Speech-to-Text Dictation",
}: LiveVoiceRecorderProps) {
  const [isListening, setIsListening] = useState(false);
  const [voiceDetected, setVoiceDetected] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(BAR_COUNT).fill(8));
  const [interimSnippet, setInterimSnippet] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const baseTextRef = useRef("");
  const finalizedRef = useRef("");
  const latestFullTextRef = useRef("");
  const manualStopRef = useRef(false);

  const SpeechRecCtor =
    typeof window !== "undefined"
      ? window.SpeechRecognition || window.webkitSpeechRecognition
      : undefined;

  const stopResources = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // ignore stop race
      }
      recognitionRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    setVoiceDetected(false);
    setInterimSnippet("");
    setLevels(Array(BAR_COUNT).fill(8));
  }, []);

  useEffect(() => {
    return () => {
      stopResources();
    };
  }, [stopResources]);

  const stopListening = useCallback(() => {
    manualStopRef.current = true;
    stopResources();
    setIsListening(false);
    if (onListeningStop) {
      onListeningStop(latestFullTextRef.current);
    }
  }, [onListeningStop, stopResources]);

  const startListening = async () => {
    setErrorMessage("");
    if (!SpeechRecCtor) {
      setErrorMessage(
        "Live SpeechRecognition is unavailable in this browser (try Chrome/Edge), or type/upload audio below."
      );
      return;
    }

    baseTextRef.current = currentText.trim();
    finalizedRef.current = "";
    latestFullTextRef.current = baseTextRef.current;
    manualStopRef.current = false;
    setElapsedSeconds(0);
    setInterimSnippet("");

    // Lightweight Web Audio API volume meter (no MediaRecorder / no audio file recording)
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        streamRef.current = stream;

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const audioCtx = new AudioCtx();
        audioContextRef.current = audioCtx;
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);

        const timeData = new Uint8Array(analyser.fftSize);
        const freqData = new Uint8Array(analyser.frequencyBinCount);

        const updateMeter = () => {
          analyser.getByteTimeDomainData(timeData);
          let sumSq = 0;
          for (let i = 0; i < timeData.length; i += 1) {
            const norm = (timeData[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / timeData.length);
          setVoiceDetected(rms > VAD_RMS_THRESHOLD);

          analyser.getByteFrequencyData(freqData);
          const step = Math.max(1, Math.floor(freqData.length / BAR_COUNT));
          setLevels(
            Array.from({ length: BAR_COUNT }, (_, idx) => {
              const v = freqData[idx * step] || 0;
              return Math.max(8, Math.min(100, Math.round((v / 255) * 100)));
            })
          );
          rafRef.current = requestAnimationFrame(updateMeter);
        };
        rafRef.current = requestAnimationFrame(updateMeter);
      } catch (err) {
        if (err instanceof Error && err.name === "NotAllowedError") {
          setErrorMessage("Microphone permission was denied. Allow mic access or type in the box below.");
          return;
        }
        // Volume meter is cosmetic; continue with SpeechRecognition if mic stream fails
      }
    }

    try {
      const recognition = new SpeechRecCtor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = "en-IN";

      recognition.onresult = (event) => {
        let sessionFinal = "";
        let sessionInterim = "";
        for (let i = 0; i < event.results.length; i += 1) {
          const phrase = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            sessionFinal += `${phrase.trim()} `;
          } else {
            sessionInterim += `${phrase} `;
          }
        }
        finalizedRef.current = sessionFinal.trim();
        const cleanInterim = sessionInterim.trim();
        setInterimSnippet(cleanInterim);

        const parts = [baseTextRef.current, finalizedRef.current, cleanInterim].filter(Boolean);
        const combined = parts.join(" ").replace(/\s{2,}/g, " ").trim();
        latestFullTextRef.current = combined;
        onTextChange(combined);
      };

      recognition.onerror = (ev) => {
        if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
          setErrorMessage("Microphone permission denied for live speech recognition.");
          stopListening();
        }
      };

      recognition.onend = () => {
        if (!manualStopRef.current) {
          // Keep finalized text in editable textarea and stop cleanly on browser end
          stopResources();
          setIsListening(false);
        }
      };

      recognition.start();
      recognitionRef.current = recognition;
      setIsListening(true);
      timerRef.current = window.setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      stopResources();
      setErrorMessage(err instanceof Error ? err.message : "Failed to start live speech dictation.");
    }
  };

  return (
    <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Radio className={`h-4 w-4 ${isListening ? "animate-pulse text-red-600" : "text-sky-600"}`} />
          <span className="text-xs font-bold uppercase tracking-wide text-slate-800">{label}</span>
        </div>

        <div className="flex items-center gap-2">
          {isListening && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                voiceDetected
                  ? "border-emerald-300 bg-emerald-100 text-emerald-800"
                  : "border-slate-300 bg-white text-slate-600"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  voiceDetected ? "animate-ping bg-emerald-500" : "bg-slate-400"
                }`}
              />
              {voiceDetected ? "Voice Detected" : "Listening (Silence)"}
            </span>
          )}
          <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-xs font-bold text-slate-800">
            {formatTimer(elapsedSeconds)}
          </span>
        </div>
      </div>

      {errorMessage && (
        <div className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-2 text-xs text-red-900">
          <MicOff className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Lightweight Live Volume Meter */}
      <div className="flex h-8 items-end justify-between gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1">
        {levels.map((pct, idx) => (
          <div
            key={idx}
            style={{ height: `${pct}%` }}
            className={`w-full rounded-sm transition-all duration-75 ${
              isListening
                ? voiceDetected
                  ? "bg-emerald-500"
                  : "bg-sky-400"
                : "bg-slate-200"
            }`}
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        {!isListening ? (
          <button
            type="button"
            disabled={disabled}
            onClick={startListening}
            className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-sky-700 disabled:opacity-50"
          >
            <Mic className="h-3.5 w-3.5" />
            Start Listening
          </button>
        ) : (
          <button
            type="button"
            onClick={stopListening}
            className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-red-700"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
            Stop Listening
          </button>
        )}

        <span className="text-[11px] text-slate-600">
          {isListening
            ? interimSnippet
              ? `Hearing: "${interimSnippet}"`
              : "Dictating directly into editable text box (en-IN)..."
            : "Review & edit text before submitting — never auto-submits."}
        </span>
      </div>
    </div>
  );
}
