import { Loader2, Mic, MicOff, Radio, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { transcribeLiveVoice } from "../api/hospiqApi";

interface SpeechRecognitionAlternativeLike {
  transcript?: string;
}

interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  0?: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results?: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onaudiostart: (() => void) | null;
  onsoundstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onspeechend: (() => void) | null;
  onsoundend: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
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
  onEngineUsed?: (engine: string) => void;
  staffName?: string;
  disabled?: boolean;
  label?: string;
}

const VAD_RMS_THRESHOLD = 0.02;
const BAR_COUNT = 16;

function formatTimer(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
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
  currentText,
  onTextChange,
  onListeningStop,
  onEngineUsed,
  staffName = "Dr. A. Sharma",
  disabled = false,
  label = "Live Speech-to-Text Dictation",
}: LiveVoiceRecorderProps) {
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [voiceDetected, setVoiceDetected] = useState(false);
  const [modeLabel, setModeLabel] = useState<"browser" | "server">("browser");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(BAR_COUNT).fill(8));
  const [interimSnippet, setInterimSnippet] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const isMountedRef = useRef(true);
  const isStartingRef = useRef(false);
  const activeModeRef = useRef<"browser" | "server" | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const sampleRateRef = useRef(16000);
  const timerRef = useRef<number | null>(null);
  const meterTimerRef = useRef<number | null>(null);
  const baseTextRef = useRef("");
  const latestFullTextRef = useRef("");
  const manualStopRef = useRef(false);
  const speechActiveRef = useRef(false);

  const SpeechRecCtor =
    typeof window !== "undefined"
      ? window.SpeechRecognition || window.webkitSpeechRecognition
      : undefined;

  const stopAllHardware = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (meterTimerRef.current !== null) {
      window.clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // ignore stop race
      }
      recognitionRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (audioContextRef.current) {
      const ctx = audioContextRef.current;
      audioContextRef.current = null;
      if (ctx.state !== "closed") {
        ctx.close().catch(() => {});
      }
    }
    speechActiveRef.current = false;
    activeModeRef.current = null;
    if (isMountedRef.current) {
      setVoiceDetected(false);
      setInterimSnippet("");
      setLevels(Array(BAR_COUNT).fill(8));
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopAllHardware();
    };
  }, [stopAllHardware]);

  const startServerMicFallback = useCallback(async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setErrorMessage(
        "Microphone capture is unavailable in this browser context. Please type in the box below."
      );
      return;
    }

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

      activeModeRef.current = "server";
      setModeLabel("server");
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
    }
  }, [stopAllHardware]);

  const stopListening = useCallback(async () => {
    manualStopRef.current = true;
    const mode = activeModeRef.current;
    const capturedChunks = mode === "server" ? [...pcmChunksRef.current] : [];
    const capturedRate = sampleRateRef.current;

    stopAllHardware();
    if (isMountedRef.current) setIsListening(false);

    if (mode === "server" && capturedChunks.length > 0) {
      setIsTranscribing(true);
      setErrorMessage("");
      try {
        const wavBlob = encodeWav16kMono(capturedChunks, capturedRate);
        const wavFile = new File([wavBlob], "live_dictation.wav", { type: "audio/wav" });
        const res = await transcribeLiveVoice(wavFile, staffName);
        if (res.engine && onEngineUsed && isMountedRef.current) {
          onEngineUsed(res.engine);
        }
        const spoken = (res.transcript || "").trim();
        if (spoken && isMountedRef.current) {
          const combined = [baseTextRef.current, spoken].filter(Boolean).join(" ").trim();
          latestFullTextRef.current = combined;
          onTextChange(combined);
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
  }, [onListeningStop, onTextChange, onEngineUsed, staffName, stopAllHardware]);

  const startBrowserSpeech = useCallback(
    (lang: string): boolean => {
      if (!SpeechRecCtor) return false;
      try {
        const recognition = new SpeechRecCtor();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = lang;

        recognition.onaudiostart = () => {
          if (!isMountedRef.current) return;
          activeModeRef.current = "browser";
          setModeLabel("browser");
          setIsListening(true);
        };

        recognition.onsoundstart = () => {
          speechActiveRef.current = true;
          if (isMountedRef.current) setVoiceDetected(true);
        };

        recognition.onspeechstart = () => {
          speechActiveRef.current = true;
          if (isMountedRef.current) setVoiceDetected(true);
        };

        recognition.onspeechend = () => {
          speechActiveRef.current = false;
          if (isMountedRef.current) setVoiceDetected(false);
        };

        recognition.onsoundend = () => {
          speechActiveRef.current = false;
          if (isMountedRef.current) setVoiceDetected(false);
        };

        recognition.onresult = (event) => {
          if (!isMountedRef.current || !event?.results) return;
          let sessionFinal = "";
          let sessionInterim = "";
          for (let i = 0; i < event.results.length; i += 1) {
            const item = event.results[i];
            const phrase = item?.[0]?.transcript;
            if (!phrase) continue;
            if (item.isFinal) {
              sessionFinal += `${phrase.trim()} `;
            } else {
              sessionInterim += `${phrase} `;
            }
          }
          const cleanFinal = sessionFinal.trim();
          const cleanInterim = sessionInterim.trim();
          setInterimSnippet(cleanInterim);

          const combined = [baseTextRef.current, cleanFinal, cleanInterim]
            .filter(Boolean)
            .join(" ")
            .replace(/\s{2,}/g, " ")
            .trim();
          latestFullTextRef.current = combined;
          onTextChange(combined);
        };

        recognition.onerror = (ev) => {
          const code = ev?.error || "";
          if (!isMountedRef.current) return;

          if (code === "no-speech" || code === "aborted") {
            return;
          }
          if (code === "language-not-supported" && lang !== "en-US") {
            stopAllHardware();
            if (startBrowserSpeech("en-US")) return;
          }
          if (
            code === "network" ||
            code === "service-not-allowed" ||
            code === "audio-capture"
          ) {
            // Browser cloud speech unavailable or mic conflict -> switch cleanly to backend mic fallback
            stopAllHardware();
            setIsListening(false);
            void startServerMicFallback();
            return;
          }
          if (code === "not-allowed") {
            stopAllHardware();
            setIsListening(false);
            setErrorMessage("Microphone permission was denied. Allow mic access or type below.");
          }
        };

        recognition.onend = () => {
          if (!manualStopRef.current && activeModeRef.current === "browser") {
            stopAllHardware();
            if (isMountedRef.current) setIsListening(false);
          }
        };

        recognition.start();
        recognitionRef.current = recognition;
        activeModeRef.current = "browser";
        setModeLabel("browser");
        setIsListening(true);

        timerRef.current = window.setInterval(() => {
          if (isMountedRef.current) setElapsedSeconds((prev) => prev + 1);
        }, 1000);

        meterTimerRef.current = window.setInterval(() => {
          if (!isMountedRef.current) return;
          const active = speechActiveRef.current;
          setLevels(
            Array.from({ length: BAR_COUNT }, () =>
              active ? Math.floor(35 + Math.random() * 60) : Math.floor(8 + Math.random() * 14)
            )
          );
        }, 110);

        return true;
      } catch {
        stopAllHardware();
        return false;
      }
    },
    [SpeechRecCtor, onTextChange, startServerMicFallback, stopAllHardware]
  );

  const startListening = async () => {
    if (isStartingRef.current || isListening || isTranscribing) return;
    isStartingRef.current = true;
    setErrorMessage("");
    baseTextRef.current = currentText.trim();
    latestFullTextRef.current = baseTextRef.current;
    manualStopRef.current = false;
    setElapsedSeconds(0);
    setInterimSnippet("");

    try {
      const startedBrowser = startBrowserSpeech("en-IN");
      if (!startedBrowser) {
        await startServerMicFallback();
      }
    } finally {
      isStartingRef.current = false;
    }
  };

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
                Transcribing...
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
            Stop &amp; Transcribe
          </button>
        )}

        <span className="text-[11px] text-neutral-600">
          {isTranscribing
            ? "Converting captured speech into editable text..."
            : isListening
              ? modeLabel === "server"
                ? "Recording 16kHz WAV for Whisper LoRA..."
                : interimSnippet
                  ? `Hearing: "${interimSnippet}"`
                  : "Dictating into editable verification box..."
              : "Loads into editable box below — requires staff Verify & Analyze."}
        </span>
      </div>
    </div>
  );
}
