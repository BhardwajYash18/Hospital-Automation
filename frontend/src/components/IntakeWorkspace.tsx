import {
  Activity,
  AlertTriangle,
  Camera,
  CheckCircle2,
  FileAudio,
  Image as ImageIcon,
  Loader2,
  Mic,
  Send,
  Sparkles,
  Square,
  Video as VideoIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  analyzeDistressVideo,
  analyzeInjuryImage,
  synthesizeTriage,
  transcribeLiveVoice,
} from "../api/hospiqApi";
import type {
  ArrivalMode,
  ImageTriageResponse,
  TriageRecord,
  VideoTriageResponse,
} from "../types/hospiq";
import {
  generateSyntheticInjuryImage,
  generateSyntheticWavSample,
} from "../utils/demoSampleGenerators";
import LiveVoiceRecorder from "./LiveVoiceRecorder";
import MediaDropzone from "./MediaDropzone";
import { VisualSeverityBadge } from "./SeverityBadge";
import { ConfidencePill, ErrorBanner, LoadingPanel } from "./StatusFeedback";

type ModalityTab = "voice" | "image" | "video";

interface IntakeWorkspaceProps {
  staffName: string;
  onTriageCreated: (record: TriageRecord) => void;
}

export default function IntakeWorkspace({
  staffName,
  onTriageCreated,
}: IntakeWorkspaceProps) {
  const [activeModality, setActiveModality] = useState<ModalityTab>("voice");

  // Patient context
  const [patientName, setPatientName] = useState("Arjun Mehta (Synthetic)");
  const [age, setAge] = useState<string>("54");
  const [sex, setSex] = useState<string>("M");
  const [arrivalMode, setArrivalMode] = useState<ArrivalMode>("Walk-in");

  // Module 1: Voice state
  const [voiceFile, setVoiceFile] = useState<File | null>(null);
  const [transcript, setTranscript] = useState("");
  const [voiceEngine, setVoiceEngine] = useState<string>("");
  const [voiceVerified, setVoiceVerified] = useState(false);
  const [voiceLoading, setVoiceLoading] = useState(false);

  // Module 2: Image state
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imageNote, setImageNote] = useState("");
  const [imageResult, setImageResult] = useState<ImageTriageResponse | null>(null);
  const [imageLoading, setImageLoading] = useState(false);

  // Module 3: Video state
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoZone, setVideoZone] = useState("ED Waiting Bay A");
  const [videoResult, setVideoResult] = useState<VideoTriageResponse | null>(null);
  const [videoLoading, setVideoLoading] = useState(false);

  // 5s Webcam capture state
  const [isRecordingWebcam, setIsRecordingWebcam] = useState(false);
  const [webcamCountdown, setWebcamCountdown] = useState(5.0);
  const webcamVideoRef = useRef<HTMLVideoElement | null>(null);
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const countdownTimerRef = useRef<number | null>(null);

  // Module 4: Synthesis state
  const [synthesizing, setSynthesizing] = useState(false);
  const [error, setError] = useState("");

  const cleanupWebcam = () => {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    if (webcamStreamRef.current) {
      webcamStreamRef.current.getTracks().forEach((t) => t.stop());
      webcamStreamRef.current = null;
    }
    if (webcamVideoRef.current) {
      webcamVideoRef.current.srcObject = null;
    }
    setIsRecordingWebcam(false);
  };

  useEffect(() => {
    return () => cleanupWebcam();
  }, []);

  const handleTranscribeFile = async (targetFile?: File) => {
    const chosen = targetFile || voiceFile;
    if (!chosen) return;
    setVoiceLoading(true);
    setError("");
    try {
      const res = await transcribeLiveVoice(chosen, staffName);
      setTranscript(res.transcript);
      setVoiceEngine(res.engine);
      setVoiceVerified(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Voice transcription failed.");
    } finally {
      setVoiceLoading(false);
    }
  };

  const handleAnalyzeImage = async (overrideFile?: File, overrideNote?: string) => {
    const chosen = overrideFile || imageFile;
    if (!chosen) return;
    setImageLoading(true);
    setError("");
    try {
      const res = await analyzeInjuryImage(chosen, overrideNote ?? imageNote);
      setImageResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Image triage analysis failed.");
    } finally {
      setImageLoading(false);
    }
  };

  const handleAnalyzeVideo = async (overrideFile?: File) => {
    const chosen = overrideFile || videoFile;
    if (!chosen) return;
    setVideoLoading(true);
    setError("");
    try {
      const res = await analyzeDistressVideo(chosen, videoZone);
      setVideoResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "OpenCV video analysis failed.");
    } finally {
      setVideoLoading(false);
    }
  };

  const handleRecord5sWebcam = async () => {
    if (isRecordingWebcam) {
      cleanupWebcam();
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError("Webcam capture is not available in this browser context. Upload a .mp4/.webm clip instead.");
      return;
    }

    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      webcamStreamRef.current = stream;
      setIsRecordingWebcam(true);
      setWebcamCountdown(5.0);

      // Attach stream after render tick
      window.setTimeout(() => {
        if (webcamVideoRef.current) {
          webcamVideoRef.current.srcObject = stream;
          webcamVideoRef.current.play().catch(() => {});
        }
      }, 40);

      const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp8")
        ? "video/webm;codecs=vp8"
        : "video/webm";
      const recorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = recorder;
      const chunks: BlobPart[] = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onstop = () => {
        if (countdownTimerRef.current !== null) {
          window.clearInterval(countdownTimerRef.current);
          countdownTimerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        webcamStreamRef.current = null;
        setIsRecordingWebcam(false);

        if (chunks.length > 0) {
          const blob = new Blob(chunks, { type: "video/webm" });
          const recordedFile = new File([blob], `webcam_5s_${Date.now()}.webm`, {
            type: "video/webm",
          });
          setVideoFile(recordedFile);
          void handleAnalyzeVideo(recordedFile);
        }
      };

      recorder.start(250);
      const startedAt = Date.now();
      countdownTimerRef.current = window.setInterval(() => {
        const remaining = Math.max(0, 5.0 - (Date.now() - startedAt) / 1000);
        setWebcamCountdown(Number(remaining.toFixed(1)));
        if (remaining <= 0 && recorder.state === "recording") {
          recorder.stop();
        }
      }, 100);
    } catch (err) {
      cleanupWebcam();
      setError(
        err instanceof Error
          ? `Webcam access denied or unavailable: ${err.message}`
          : "Unable to access webcam."
      );
    }
  };

  const handleVerifyAndAnalyze = async () => {
    const cleanTranscript = transcript.trim();
    if (!cleanTranscript && !imageResult && !videoResult) {
      setError(
        "Enter or transcribe patient symptoms, or attach an analyzed image/video before running triage synthesis."
      );
      return;
    }

    setVoiceVerified(true);
    setSynthesizing(true);
    setError("");
    try {
      const parsedAge = age.trim() ? Number(age) : null;
      const record = await synthesizeTriage({
        patient_name: patientName.trim() || "Walk-in Patient (Synthetic)",
        age: parsedAge !== null && !Number.isNaN(parsedAge) ? parsedAge : null,
        sex: sex || null,
        arrival_mode: arrivalMode,
        staff_name: staffName,
        voice_transcript: cleanTranscript,
        image_result: imageResult,
        video_result: videoResult,
      });
      onTriageCreated(record);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Triage synthesis failed.");
    } finally {
      setSynthesizing(false);
    }
  };

  const handleResetInputs = () => {
    setVoiceFile(null);
    setTranscript("");
    setVoiceEngine("");
    setVoiceVerified(false);
    setImageFile(null);
    setImageNote("");
    setImageResult(null);
    setVideoFile(null);
    setVideoResult(null);
    setError("");
  };

  return (
    <section className="flex flex-col rounded-2xl border border-slate-200 bg-white shadow-sm">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="text-base font-bold tracking-tight text-slate-900">
            Multimodal Triage Intake
          </h2>
          <p className="text-xs text-slate-600">
            Capture voice, clinical photo, or corridor video · HITL verification required
          </p>
        </div>
        <button
          type="button"
          onClick={handleResetInputs}
          className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
        >
          Clear Intake
        </button>
      </div>

      {/* Patient Context Strip */}
      <div className="grid grid-cols-1 gap-2.5 border-b border-slate-200 bg-slate-50/60 px-5 py-3 sm:grid-cols-12">
        <div className="sm:col-span-5">
          <label className="mb-1 block text-[11px] font-semibold text-slate-700">
            Patient Name (Synthetic)
          </label>
          <input
            type="text"
            value={patientName}
            onChange={(e) => setPatientName(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-sky-700 focus:outline-none"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="mb-1 block text-[11px] font-semibold text-slate-700">Age</label>
          <input
            type="number"
            min={0}
            max={120}
            value={age}
            onChange={(e) => setAge(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums text-slate-900 focus:border-sky-700 focus:outline-none"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="mb-1 block text-[11px] font-semibold text-slate-700">Sex</label>
          <select
            value={sex}
            onChange={(e) => setSex(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-sky-700 focus:outline-none"
          >
            <option value="M">M</option>
            <option value="F">F</option>
            <option value="Other">Other</option>
          </select>
        </div>
        <div className="sm:col-span-3">
          <label className="mb-1 block text-[11px] font-semibold text-slate-700">Arrival</label>
          <select
            value={arrivalMode}
            onChange={(e) => setArrivalMode(e.target.value as ArrivalMode)}
            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-sky-700 focus:outline-none"
          >
            <option value="Walk-in">Walk-in</option>
            <option value="Ambulance">Ambulance</option>
            <option value="Wheelchair">Wheelchair</option>
          </select>
        </div>
      </div>

      {/* Modality Switcher Tabs */}
      <div className="grid grid-cols-3 border-b border-slate-200 bg-white px-5 pt-2">
        {(
          [
            {
              id: "voice",
              label: "1. Voice Intake",
              Icon: Mic,
              done: Boolean(transcript.trim()),
            },
            {
              id: "image",
              label: "2. Injury Photo",
              Icon: ImageIcon,
              done: Boolean(imageResult),
            },
            {
              id: "video",
              label: "3. Video Distress",
              Icon: VideoIcon,
              done: Boolean(videoResult),
            },
          ] as const
        ).map(({ id, label, Icon, done }) => {
          const active = activeModality === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveModality(id)}
              className={`flex items-center justify-center gap-2 border-b-2 px-2 py-2.5 text-xs font-semibold transition ${
                active
                  ? "border-sky-700 text-sky-800"
                  : "border-transparent text-slate-600 hover:text-slate-900"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
              {done && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />}
            </button>
          );
        })}
      </div>

      {/* Active Modality Body */}
      <div className="flex-1 space-y-4 p-5">
        {error && <ErrorBanner error={error} onDismiss={() => setError("")} />}

        {/* -------------------- VOICE PANEL -------------------- */}
        {activeModality === "voice" && (
          <div className="space-y-4">
            <LiveVoiceRecorder
              currentText={transcript}
              staffName={staffName}
              onEngineUsed={(eng) => setVoiceEngine(eng)}
              onTextChange={(next) => {
                setTranscript(next);
                setVoiceVerified(false);
              }}
            />

            <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <FileAudio className="h-3.5 w-3.5 text-slate-600" />
                  Or Upload Intake Audio (.wav / .webm / .mp3)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const sample = generateSyntheticWavSample();
                    setVoiceFile(sample);
                    void handleTranscribeFile(sample);
                  }}
                  className="text-xs font-medium text-sky-700 hover:text-sky-900 hover:underline"
                >
                  Load Demo Chest-Pain WAV
                </button>
              </div>

              <MediaDropzone
                file={voiceFile}
                onFileSelect={setVoiceFile}
                accept=".wav,.mp3,.webm,.ogg,.m4a"
                mediaType="audio"
                maxSizeLabel="15 MB"
              />

              {voiceFile && (
                <button
                  type="button"
                  disabled={voiceLoading}
                  onClick={() => void handleTranscribeFile()}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {voiceLoading ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Running Whisper / Gemini STT...
                    </>
                  ) : (
                    <>
                      <Mic className="h-3.5 w-3.5" />
                      Transcribe Uploaded Audio
                    </>
                  )}
                </button>
              )}
            </div>

            {/* Mandatory HITL Editable Verification Box */}
            <div className="rounded-xl border border-slate-300 bg-slate-50 p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="verified-transcript-box"
                  className="text-xs font-bold text-slate-900"
                >
                  Editable Verification Transcript (HITL Check)
                </label>
                <div className="flex items-center gap-1.5">
                  {voiceEngine && (
                    <span className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-700">
                      {voiceEngine}
                    </span>
                  )}
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                      voiceVerified
                        ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                        : "border-amber-300 bg-amber-50 text-amber-900"
                    }`}
                  >
                    {voiceVerified ? "Verified" : "PENDING_VERIFICATION"}
                  </span>
                </div>
              </div>

              <textarea
                id="verified-transcript-box"
                rows={4}
                value={transcript}
                onChange={(e) => {
                  setTranscript(e.target.value);
                  setVoiceVerified(false);
                }}
                placeholder="Transcribed speech loads here for staff correction. You can also dictate or type chief complaint directly..."
                className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-sky-700 focus:outline-none"
              />
            </div>
          </div>
        )}

        {/* -------------------- IMAGE PANEL -------------------- */}
        {activeModality === "image" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">
                Clinical Injury / Intake Slip Vision Triage
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const f = await generateSyntheticInjuryImage("critical_laceration");
                    setImageFile(f);
                    void handleAnalyzeImage(f, "Deep bleeding forearm laceration");
                  }}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  Demo: Critical Laceration
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const f = await generateSyntheticInjuryImage("moderate_sprain");
                    setImageFile(f);
                    void handleAnalyzeImage(f, "Swollen right ankle after slip");
                  }}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  Demo: Ankle Edema
                </button>
              </div>
            </div>

            <MediaDropzone
              file={imageFile}
              onFileSelect={(f) => {
                setImageFile(f);
                setImageResult(null);
              }}
              accept=".jpg,.jpeg,.png,.webp"
              mediaType="image"
              maxSizeLabel="10 MB"
            />

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Visual Context Note (Optional)
              </label>
              <input
                type="text"
                value={imageNote}
                onChange={(e) => setImageNote(e.target.value)}
                placeholder="e.g., Left forearm laceration after fall, or intake vitals slip..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-sky-700 focus:outline-none"
              />
            </div>

            <button
              type="button"
              disabled={!imageFile || imageLoading}
              onClick={() => void handleAnalyzeImage()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-50"
            >
              {imageLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Analyzing with Gemini 2.5 Flash Vision...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  Analyze Injury Image
                </>
              )}
            </button>

            {imageLoading && <LoadingPanel message="Evaluating injury severity and department..." />}

            {imageResult && !imageLoading && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <VisualSeverityBadge severity={imageResult.visual_severity} />
                  <div className="flex items-center gap-2">
                    <ConfidencePill confidence={imageResult.confidence} />
                    <span className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-600">
                      {imageResult.source_mode}
                    </span>
                  </div>
                </div>
                <p className="text-sm font-medium text-slate-900">{imageResult.finding_summary}</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {imageResult.detected_conditions.map((cond, idx) => (
                    <span
                      key={idx}
                      className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-700"
                    >
                      {cond}
                    </span>
                  ))}
                </div>
                <p className="text-xs text-slate-600">
                  Suggested Department:{" "}
                  <strong className="text-slate-900">{imageResult.suggested_department}</strong>
                </p>
              </div>
            )}
          </div>
        )}

        {/* -------------------- VIDEO PANEL -------------------- */}
        {activeModality === "video" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div>
                <p className="text-xs font-semibold text-slate-900">
                  Live Webcam Stage Capture (OpenCV Fall / Immobility)
                </p>
                <p className="text-[11px] text-slate-600">
                  Records a 5-second clip and runs sliding-window aspect-ratio + optical-flow heuristics
                </p>
              </div>
              <button
                type="button"
                disabled={videoLoading}
                onClick={() => void handleRecord5sWebcam()}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold text-white transition ${
                  isRecordingWebcam
                    ? "bg-red-700 hover:bg-red-800"
                    : "bg-slate-900 hover:bg-slate-800"
                }`}
              >
                {isRecordingWebcam ? (
                  <>
                    <Square className="h-3.5 w-3.5 fill-current" />
                    Stop ({webcamCountdown.toFixed(1)}s)
                  </>
                ) : (
                  <>
                    <Camera className="h-3.5 w-3.5" />
                    Record 5s Webcam Clip
                  </>
                )}
              </button>
            </div>

            {isRecordingWebcam && (
              <div className="overflow-hidden rounded-xl border border-red-300 bg-slate-950 p-2">
                <div className="mb-1.5 flex items-center justify-between px-1 text-xs font-semibold text-white">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-red-500" />
                    Recording Webcam Clip...
                  </span>
                  <span className="font-mono tabular-nums">{webcamCountdown.toFixed(1)}s left</span>
                </div>
                <video
                  ref={webcamVideoRef}
                  muted
                  playsInline
                  className="max-h-48 w-full rounded-lg object-cover"
                />
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-5">
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Camera Zone Label
                </label>
                <input
                  type="text"
                  value={videoZone}
                  onChange={(e) => setVideoZone(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-sky-700 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-7 flex items-end">
                <p className="text-[11px] text-slate-500">
                  Sampling at ~3 FPS · Detects sharp bbox drop (FALL_COLLAPSE) &amp; 5s near-zero optical flow (IMMOBILITY).
                </p>
              </div>
            </div>

            <MediaDropzone
              file={videoFile}
              onFileSelect={(f) => {
                setVideoFile(f);
                setVideoResult(null);
              }}
              accept=".mp4,.webm,.mov"
              mediaType="video"
              maxSizeLabel="30 MB"
            />

            <button
              type="button"
              disabled={!videoFile || videoLoading}
              onClick={() => void handleAnalyzeVideo()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-50"
            >
              {videoLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Running OpenCV Sliding-Window Heuristics...
                </>
              ) : (
                <>
                  <Activity className="h-4 w-4" />
                  Run OpenCV Distress Analysis
                </>
              )}
            </button>

            {videoLoading && <LoadingPanel message="Sampling frames and computing optical flow..." />}

            {videoResult && !videoLoading && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <VisualSeverityBadge severity={videoResult.max_severity} />
                  <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                    {videoResult.frames_analyzed} frames @ {videoResult.fps_sampled} FPS ·{" "}
                    {videoResult.duration_sec}s
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-900">{videoResult.summary}</p>

                {videoResult.events.length > 0 ? (
                  <div className="space-y-2">
                    {videoResult.events.map((ev, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-red-200 bg-white p-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-bold text-red-800">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            {ev.event_type}
                          </span>
                          <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                            @{ev.timestamp} · {Math.round(ev.confidence * 100)}% conf
                          </span>
                        </div>
                        <p className="mt-1 text-slate-700">{ev.description}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">No distress events flagged in this clip.</p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Multimodal Synthesis Action Bar */}
      <div className="border-t border-slate-200 bg-slate-50/90 px-5 py-4 space-y-3 rounded-b-2xl">
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="font-semibold text-slate-600">Attached Inputs:</span>
          <span
            className={`rounded-full border px-2 py-0.5 font-medium ${
              transcript.trim()
                ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                : "border-slate-200 bg-white text-slate-500"
            }`}
          >
            Voice: {transcript.trim() ? "Ready" : "Empty"}
          </span>
          <span
            className={`rounded-full border px-2 py-0.5 font-medium ${
              imageResult
                ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                : "border-slate-200 bg-white text-slate-500"
            }`}
          >
            Image: {imageResult ? imageResult.visual_severity : "None"}
          </span>
          <span
            className={`rounded-full border px-2 py-0.5 font-medium ${
              videoResult
                ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                : "border-slate-200 bg-white text-slate-500"
            }`}
          >
            Video: {videoResult ? `${videoResult.events.length} alert(s)` : "None"}
          </span>
        </div>

        <button
          type="button"
          disabled={synthesizing || (!transcript.trim() && !imageResult && !videoResult)}
          onClick={() => void handleVerifyAndAnalyze()}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {synthesizing ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Synthesizing Multimodal Triage &amp; Retrieving Protocols...
            </>
          ) : (
            <>
              <Send className="h-4 w-4" />
              Verify &amp; Analyze Triage
            </>
          )}
        </button>
      </div>
    </section>
  );
}
