import { AudioLines, CheckCircle2, FileAudio, Mic, Sparkles, Upload } from "lucide-react";
import { useState } from "react";
import { transcribeLiveVoice } from "../api/hospiqApi";
import type { SpeakerSegment, VoiceLanguage, VoiceTask } from "../types/hospiq";
import DualTranscriptPanel from "./DualTranscriptPanel";
import LiveVoiceRecorder from "./LiveVoiceRecorder";
import { AILoadingIndicator, ButtonLoader } from "./LoadingSystem";
import { AiOrb, MotionSection } from "./MotionPrimitives";
import { playConfirm, playVoiceStart } from "../utils/soundEffects";

interface VoiceIntelligencePanelProps {
  staffName: string;
}

export default function VoiceIntelligencePanel({ staffName }: VoiceIntelligencePanelProps) {
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioPreviewUrl, setAudioPreviewUrl] = useState("");
  const [transcript, setTranscript] = useState("");
  const [segments, setSegments] = useState<SpeakerSegment[]>([]);
  const [voiceLanguage, setVoiceLanguage] = useState<VoiceLanguage>("auto");
  const [voiceTask, setVoiceTask] = useState<VoiceTask>("transcribe");
  const [detectedLang, setDetectedLang] = useState<string>("auto");
  const [recordingBusy, setRecordingBusy] = useState(false);
  const [engine, setEngine] = useState("");
  const [durationSec, setDurationSec] = useState<number | null>(null);
  const [verified, setVerified] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleAudioSelected = async (file: File) => {
    playVoiceStart();
    setAudioFile(file);
    setAudioPreviewUrl(URL.createObjectURL(file));
    setVerified(false);
    setError("");
    setLoading(true);
    try {
      const res = await transcribeLiveVoice(file, staffName, {
        language: voiceLanguage,
        task: voiceTask,
      });
      setTranscript(res.english_transcript || res.transcript);
      setSegments(res.segments || []);
      setDetectedLang(res.conversation_patient_language || res.language || voiceLanguage);
      setEngine(res.engine);
      setDurationSec(res.duration_sec);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Audio transcription failed.");
    } finally {
      setLoading(false);
    }
  };

  const activeStep = loading
    ? 3
    : verified
      ? 6
      : transcript.trim()
        ? 5
        : audioFile
          ? 2
          : 0;

  const workflowSteps = [
    "Ready",
    "Recording",
    "Processing",
    "Transcribing",
    "Extracting",
    "Structured",
    "Clinician Review",
  ];

  return (
    <MotionSection className="space-y-6">
      <div className="rounded-xl border border-[#D8E3F2] bg-white p-6 shadow-sm space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#D8E3F2] pb-4">
          <div className="flex items-center gap-3.5">
            <AiOrb
              state={loading ? "processing" : verified ? "speaking" : "idle"}
              size="md"
            />
            <div>
              <h2 className="text-base font-bold text-[#172B4D] flex items-center gap-2">
                <Mic className="h-4 w-4 text-[#2563EB]" />
                Voice Intelligence — Speech-to-Text Intake
              </h2>
              <p className="text-xs text-[#64748B]">
                Supported formats: WAV, MP3, WebM • Live microphone waveform & clinician transcript verification
              </p>
            </div>
          </div>
          <span className="rounded-full bg-[#EFF6FF] border border-[#D8E3F2] px-3 py-1 text-[11px] font-bold text-[#1E40AF]">
            Whisper / Gemini / Offline STT
          </span>
        </div>

        {/* 7-Step Clinical Voice Workflow */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-1.5">
          {workflowSteps.map((step, idx) => {
            const done = idx < activeStep;
            const current = idx === activeStep;
            return (
              <div
                key={step}
                className={`rounded-lg px-2 py-1.5 text-center text-[10px] font-semibold border transition-colors ${
                  current
                    ? "bg-[#2563EB] text-white border-[#2563EB] shadow-sm"
                    : done
                      ? "bg-[#EFF6FF] text-[#1E40AF] border-[#D8E3F2]"
                      : "bg-[#F7F9FC] text-[#64748B] border-[#D8E3F2]/60"
                }`}
              >
                {idx + 1}. {step}
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-4">
            <LiveVoiceRecorder
              currentText={transcript}
              onTextChange={(nextText) => {
                setTranscript(nextText);
                setVerified(false);
              }}
              segments={segments}
              onSegmentsChange={(nextSegs) => {
                setSegments(nextSegs);
                setVerified(false);
              }}
              onDetectedLanguage={(lang) => setDetectedLang(lang)}
              onListeningStateChange={(active) => setRecordingBusy(active)}
              onEngineUsed={(eng) => setEngine(eng)}
              voiceLanguage={voiceLanguage}
              voiceTask={voiceTask}
              onLanguageModeChange={(lang, task) => {
                setVoiceLanguage(lang);
                setVoiceTask(task);
              }}
              staffName={staffName}
              disabled={loading}
            />

            <label className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#D8E3F2] bg-[#F5F8FF]/70 p-5 text-center cursor-pointer hover:border-[#2563EB] transition">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white border border-[#D8E3F2] text-[#2563EB]">
                <Upload className="h-5 w-5" />
              </div>
              <span className="text-xs font-bold text-[#172B4D]">
                {audioFile ? audioFile.name : "Upload .wav, .mp3, or .webm audio file"}
              </span>
              <span className="text-[11px] text-[#64748B]">Click to browse local audio recordings</span>
              <input
                type="file"
                accept="audio/*"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleAudioSelected(f);
                }}
                className="hidden"
              />
            </label>

            {audioPreviewUrl ? (
              <div className="rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] p-3.5 space-y-1.5">
                <p className="text-xs font-bold text-[#172B4D]">Audio Playback</p>
                <audio src={audioPreviewUrl} controls className="w-full" />
              </div>
            ) : (
              <div className="rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] p-4 flex items-center gap-3 text-xs text-[#64748B]">
                <AudioLines className="h-6 w-6 text-[#2563EB] shrink-0" />
                <div>
                  <p className="font-semibold text-[#172B4D]">Audio Waveform & Playback Ready</p>
                  <p>Record via microphone or upload an audio clip to inspect playback and speech-to-text output.</p>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-4">
            {loading && <AILoadingIndicator label="Transcribing and translating audio..." />}
            {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">{error}</div>}

            <DualTranscriptPanel
              englishTranscript={transcript}
              onEnglishTranscriptChange={(nextText) => {
                setTranscript(nextText);
                setVerified(false);
              }}
              segments={segments}
              onSegmentsChange={(nextSegs) => {
                setSegments(nextSegs);
                setVerified(false);
              }}
              detectedLanguage={detectedLang}
              disabled={recordingBusy || loading}
              doctorPlaceholder="Transcribed English speech will appear here for clinician review and editing..."
              headerBadge={
                engine ? (
                  <span className="rounded bg-[#EFF6FF] border border-[#D8E3F2] px-2 py-0.5 text-[10px] font-semibold text-[#1E40AF]">
                    Engine: {engine} {durationSec ? `• ${durationSec}s` : ""}
                  </span>
                ) : null
              }
              doctorActions={
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={!transcript.trim() || loading}
                    onClick={() => {
                      playConfirm();
                      setVerified(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50"
                  >
                    {loading ? (
                      <ButtonLoader label="Processing..." />
                    ) : verified ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" /> Transcript Verified
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5" /> Verify Transcript
                      </>
                    )}
                  </button>
                  <span className="inline-flex items-center gap-1 text-[11px] text-[#64748B]">
                    <FileAudio className="h-3.5 w-3.5 text-[#2563EB]" />
                    1. Provide audio → 2. Dual view → 3. Verify transcript
                  </span>
                </div>
              }
            />
          </div>
        </div>
      </div>
    </MotionSection>
  );
}
