import {
  Activity,
  Camera,
  CheckCircle2,
  Clock,
  FileImage,
  Mic,
  ShieldCheck,
  Sparkles,
  Square,
  Upload,
  Video,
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

type IntakeModalityTab = "voice" | "image" | "video";

interface MultimodalIntakeWorkspaceProps {
  staffName: string;
  onTriageCreated: (record: TriageRecord) => void;
}

export default function MultimodalIntakeWorkspace({
  staffName,
  onTriageCreated,
}: MultimodalIntakeWorkspaceProps) {
  const [activeModality, setActiveModality] = useState<IntakeModalityTab>("voice");

  // Patient Context
  const [patientName, setPatientName] = useState("Walk-in Patient (Synthetic)");
  const [age, setAge] = useState("54");
  const [sex, setSex] = useState("M");
  const [arrivalMode, setArrivalMode] = useState<ArrivalMode>("Walk-in");

  // Module 1: Voice Intake + HITL Verification Gate
  const [voiceFile, setVoiceFile] = useState<File | null>(null);
  const [voiceTranscript, setVoiceTranscript] = useState("");
  const [voiceEngine, setVoiceEngine] = useState("");
  const [voiceVerified, setVoiceVerified] = useState(false);
  const [voiceLoading, setVoiceLoading] = useState(false);

  // Module 2: Image Clinical Triage
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [clinicalNote, setClinicalNote] = useState("");
  const [imageResult, setImageResult] = useState<ImageTriageResponse | null>(null);
  const [imageLoading, setImageLoading] = useState(false);

  // Module 3: Video Distress Detection (Upload + 5s Webcam Capture)
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [zoneLabel, setZoneLabel] = useState("ED Waiting Bay");
  const [videoResult, setVideoResult] = useState<VideoTriageResponse | null>(null);
  const [videoLoading, setVideoLoading] = useState(false);
  const [webcamActive, setWebcamActive] = useState(false);
  const [webcamCountdown, setWebcamCountdown] = useState(0);

  // Module 4: Synthesis State
  const [synthesizing, setSynthesizing] = useState(false);
  const [error, setError] = useState("");

  const webcamVideoRef = useRef<HTMLVideoElement | null>(null);
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const webcamTimerRef = useRef<number | null>(null);

  const stopWebcamHardware = () => {
    if (webcamTimerRef.current !== null) {
      window.clearInterval(webcamTimerRef.current);
      webcamTimerRef.current = null;
    }
    if (webcamStreamRef.current) {
      webcamStreamRef.current.getTracks().forEach((t) => t.stop());
      webcamStreamRef.current = null;
    }
    if (webcamVideoRef.current) {
      webcamVideoRef.current.srcObject = null;
    }
    setWebcamActive(false);
    setWebcamCountdown(0);
  };

  useEffect(() => stopWebcamHardware, []);

  // Voice Handlers
  const handleTranscribeFile = async (fileToProcess: File | null) => {
    if (!fileToProcess) return;
    setVoiceLoading(true);
    setError("");
    try {
      const res = await transcribeLiveVoice(fileToProcess, staffName);
      setVoiceTranscript(res.transcript);
      setVoiceEngine(res.engine);
      setVoiceVerified(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Voice transcription failed");
    } finally {
      setVoiceLoading(false);
    }
  };

  const handleLoadSampleAudio = async () => {
    const sample = generateSyntheticWavSample();
    setVoiceFile(sample);
    await handleTranscribeFile(sample);
  };

  // Image Handlers
  const handleAnalyzeImage = async (fileToAnalyze = imageFile) => {
    if (!fileToAnalyze) return;
    setImageLoading(true);
    setError("");
    try {
      const res = await analyzeInjuryImage(fileToAnalyze, clinicalNote);
      setImageResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Image triage analysis failed");
    } finally {
      setImageLoading(false);
    }
  };

  const handleLoadSampleImage = async (kind: "critical_laceration" | "moderate_sprain") => {
    setError("");
    try {
      const sample = await generateSyntheticInjuryImage(kind);
      setImageFile(sample);
      setClinicalNote(
        kind === "critical_laceration"
          ? "Deep bleeding forearm laceration after fall"
          : "Swollen left ankle after twist on stairs"
      );
      await handleAnalyzeImage(sample);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate sample image");
    }
  };

  // Video Handlers
  const handleAnalyzeVideo = async (fileToAnalyze = videoFile) => {
    if (!fileToAnalyze) return;
    setVideoLoading(true);
    setError("");
    try {
      const res = await analyzeDistressVideo(fileToAnalyze, zoneLabel);
      setVideoResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "OpenCV video analysis failed");
    } finally {
      setVideoLoading(false);
    }
  };

  const handleStartWebcam5s = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Live webcam capture requires getUserMedia and MediaRecorder in Chrome/Edge.");
      return;
    }

    stopWebcamHardware();
    setError("");

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      webcamStreamRef.current = stream;
      setWebcamActive(true);
      setWebcamCountdown(5);

      if (webcamVideoRef.current) {
        webcamVideoRef.current.srcObject = stream;
        void webcamVideoRef.current.play();
      }

      const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp8")
        ? "video/webm;codecs=vp8"
        : MediaRecorder.isTypeSupported("video/webm")
          ? "video/webm"
          : "";
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      const chunks: BlobPart[] = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onstop = () => {
        stopWebcamHardware();
        const blob = new Blob(chunks, { type: recorder.mimeType || "video/webm" });
        const captured = new File([blob], "webcam_distress_5s.webm", {
          type: blob.type || "video/webm",
        });
        setVideoFile(captured);
        void handleAnalyzeVideo(captured);
      };

      recorder.start(250);

      let remaining = 5;
      webcamTimerRef.current = window.setInterval(() => {
        remaining -= 1;
        setWebcamCountdown(Math.max(0, remaining));
        if (remaining <= 0 && recorder.state !== "inactive") {
          recorder.stop();
        }
      }, 1000);
    } catch (err) {
      stopWebcamHardware();
      setError(err instanceof Error ? err.message : "Webcam permission denied or unavailable.");
    }
  };

  // Module 4 Composite Triage Synthesis
  const runTriageSynthesis = async (markVoiceVerifiedNow = false) => {
    const cleanedTranscript = voiceTranscript.trim();
    if (markVoiceVerifiedNow && cleanedTranscript) {
      setVoiceVerified(true);
    }

    const effectiveVoiceReady =
      Boolean(cleanedTranscript) && (voiceVerified || markVoiceVerifiedNow);

    if (cleanedTranscript && !effectiveVoiceReady) {
      setError("Staff HITL rule: review the edited voice transcript and click Verify & Analyze.");
      return;
    }

    if (!effectiveVoiceReady && !imageResult && !videoResult) {
      setError("Provide a verified voice transcript, analyzed injury image, or video distress scan.");
      return;
    }

    setSynthesizing(true);
    setError("");
    try {
      const parsedAge = age.trim() ? Number(age) : null;
      const created = await synthesizeTriage({
        patient_name: patientName.trim() || "Walk-in Patient (Synthetic)",
        age: Number.isFinite(parsedAge) ? parsedAge : null,
        sex: sex.trim() || null,
        arrival_mode: arrivalMode,
        staff_name: staffName,
        voice_transcript: effectiveVoiceReady ? cleanedTranscript : "",
        image_result: imageResult,
        video_result: videoResult,
      });
      onTriageCreated(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Triage synthesis failed");
    } finally {
      setSynthesizing(false);
    }
  };

  const resetIntakeForm = () => {
    setVoiceFile(null);
    setVoiceTranscript("");
    setVoiceEngine("");
    setVoiceVerified(false);
    setImageFile(null);
    setClinicalNote("");
    setImageResult(null);
    setVideoFile(null);
    setVideoResult(null);
    setError("");
  };

  return (
    <div className="space-y-5">
      <ErrorBanner error={error} onDismiss={() => setError("")} />

      {/* Patient Intake Context Strip */}
      <section className="rounded-xl border border-neutral-300 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-black">Patient Intake Demographics</h2>
          <button
            type="button"
            onClick={resetIntakeForm}
            className="text-xs font-semibold text-blue-700 hover:underline"
          >
            Clear All Inputs
          </button>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-xs font-semibold text-neutral-700">Patient Name</label>
            <input
              type="text"
              value={patientName}
              onChange={(e) => setPatientName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-black focus:border-blue-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-neutral-700">Age</label>
            <input
              type="number"
              min={0}
              max={120}
              value={age}
              onChange={(e) => setAge(e.target.value)}
              className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-black focus:border-blue-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-neutral-700">Sex</label>
            <select
              value={sex}
              onChange={(e) => setSex(e.target.value)}
              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-black focus:border-blue-700 focus:outline-none"
            >
              <option value="M">M</option>
              <option value="F">F</option>
              <option value="Other">Other</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-neutral-700">Arrival Mode</label>
            <select
              value={arrivalMode}
              onChange={(e) => setArrivalMode(e.target.value as ArrivalMode)}
              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-black focus:border-blue-700 focus:outline-none"
            >
              <option value="Walk-in">Walk-in</option>
              <option value="Ambulance">Ambulance</option>
              <option value="Wheelchair">Wheelchair</option>
            </select>
          </div>
        </div>
      </section>

      {/* Modality Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-neutral-300 bg-white p-1">
          {[
            { id: "voice" as const, label: "1. Voice Intake", Icon: Mic, done: voiceVerified },
            { id: "image" as const, label: "2. Image Injury Triage", Icon: FileImage, done: Boolean(imageResult) },
            { id: "video" as const, label: "3. Video Distress Monitor", Icon: Video, done: Boolean(videoResult) },
          ].map(({ id, label, Icon, done }) => {
            const active = activeModality === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveModality(id)}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                  active ? "bg-blue-700 text-white" : "text-neutral-800 hover:bg-neutral-100"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
                {done && (
                  <CheckCircle2
                    className={`h-3.5 w-3.5 ${active ? "text-white" : "text-blue-700"}`}
                  />
                )}
              </button>
            );
          })}
        </div>

        <span className="text-xs text-neutral-600">
          Combine any verified modalities below, then synthesize for clinician approval.
        </span>
      </div>

      {/* Active Modality Workspace */}
      {activeModality === "voice" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-5 space-y-4 rounded-xl border border-neutral-300 bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-black">Live Mic or Audio Upload</h3>
              <button
                type="button"
                disabled={voiceLoading}
                onClick={() => void handleLoadSampleAudio()}
                className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-900 hover:bg-blue-100 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Sample Audio
              </button>
            </div>

            <LiveVoiceRecorder
              currentText={voiceTranscript}
              onTextChange={(next) => {
                setVoiceTranscript(next);
                setVoiceVerified(false);
              }}
              onEngineUsed={(eng) => setVoiceEngine(eng)}
              staffName={staffName}
              disabled={voiceLoading || synthesizing}
              label="Capture Patient Speech"
            />

            <MediaDropzone
              file={voiceFile}
              onFileSelect={(f) => {
                setVoiceFile(f);
                if (f) void handleTranscribeFile(f);
              }}
              accept=".wav,.mp3,.m4a,.ogg,.webm,audio/*"
              mediaType="audio"
              maxSizeLabel="15 MB"
            />
          </div>

          <div className="lg:col-span-7 space-y-4 rounded-xl border border-neutral-300 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-black">
                  Editable Verification Transcript (HITL Gate)
                </h3>
                <p className="text-xs text-neutral-600">
                  Correct transcription errors before sending to the clinical triage engine.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {voiceEngine && (
                  <span className="rounded-full border border-neutral-300 bg-neutral-100 px-2.5 py-0.5 font-mono text-[11px] font-medium text-neutral-800">
                    {voiceEngine}
                  </span>
                )}
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    voiceVerified
                      ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                      : "border-amber-400 bg-amber-50 text-amber-900"
                  }`}
                >
                  {voiceVerified ? "VERIFIED" : "PENDING_VERIFICATION"}
                </span>
              </div>
            </div>

            {voiceLoading ? (
              <LoadingPanel message="Transcribing audio with local Whisper / Gemini STT..." />
            ) : (
              <>
                <textarea
                  rows={6}
                  value={voiceTranscript}
                  onChange={(e) => {
                    setVoiceTranscript(e.target.value);
                    setVoiceVerified(false);
                  }}
                  placeholder="Speak using the mic, upload a .wav file, or type observed intake symptoms here..."
                  className="w-full rounded-xl border border-neutral-300 px-3.5 py-2.5 text-sm text-black focus:border-blue-700 focus:outline-none"
                />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    disabled={!voiceTranscript.trim() || voiceVerified}
                    onClick={() => setVoiceVerified(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-400 bg-white px-3.5 py-2 text-xs font-semibold text-black hover:bg-neutral-100 disabled:opacity-40"
                  >
                    <ShieldCheck className="h-4 w-4 text-blue-700" />
                    {voiceVerified ? "Transcript Verified" : "Lock Verified Text (Add Image/Video)"}
                  </button>

                  <button
                    type="button"
                    disabled={!voiceTranscript.trim() || synthesizing}
                    onClick={() => void runTriageSynthesis(true)}
                    className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                  >
                    <Activity className="h-4 w-4" />
                    {synthesizing ? "Synthesizing..." : "Verify & Analyze"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {activeModality === "image" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-5 space-y-4 rounded-xl border border-neutral-300 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-black">Injury Photo / Clinical Document</h3>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={imageLoading}
                  onClick={() => void handleLoadSampleImage("critical_laceration")}
                  className="rounded border border-red-300 bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-900 hover:bg-red-100"
                >
                  Sample Critical
                </button>
                <button
                  type="button"
                  disabled={imageLoading}
                  onClick={() => void handleLoadSampleImage("moderate_sprain")}
                  className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                >
                  Sample Moderate
                </button>
              </div>
            </div>

            <MediaDropzone
              file={imageFile}
              onFileSelect={(f) => {
                setImageFile(f);
                setImageResult(null);
              }}
              accept=".jpg,.jpeg,.png,.webp,image/*"
              mediaType="image"
              maxSizeLabel="10 MB"
            />

            <div>
              <label className="block text-xs font-semibold text-neutral-700">
                Intake Nurse Visual Note (Optional)
              </label>
              <input
                type="text"
                value={clinicalNote}
                onChange={(e) => setClinicalNote(e.target.value)}
                placeholder="e.g., Deep forearm laceration with active bleeding"
                className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-black focus:border-blue-700 focus:outline-none"
              />
            </div>

            <button
              type="button"
              disabled={!imageFile || imageLoading}
              onClick={() => void handleAnalyzeImage()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <Upload className="h-4 w-4" />
              {imageLoading ? "Inspecting Image..." : "Analyze Clinical Image"}
            </button>
          </div>

          <div className="lg:col-span-7 rounded-xl border border-neutral-300 bg-white p-5">
            {imageLoading ? (
              <LoadingPanel message="Analyzing wound/document via Multimodal Vision LLM..." />
            ) : !imageResult ? (
              <div className="flex h-full min-h-[240px] flex-col items-center justify-center rounded-xl border border-dashed border-neutral-300 p-8 text-center text-sm text-neutral-600">
                Upload an injury photo or click a sample button to extract severity and department routing.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <VisualSeverityBadge severity={imageResult.visual_severity} />
                    <span className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-900">
                      {imageResult.suggested_department}
                    </span>
                    <span className="rounded border border-neutral-300 bg-neutral-100 px-2 py-0.5 font-mono text-[11px] text-neutral-800">
                      {imageResult.source_mode}
                    </span>
                  </div>
                  <ConfidencePill confidence={imageResult.confidence} />
                </div>

                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wide text-neutral-600">
                    Finding Summary
                  </h4>
                  <p className="mt-1 text-sm leading-relaxed text-black">
                    {imageResult.finding_summary}
                  </p>
                </div>

                {imageResult.detected_conditions.length > 0 && (
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wide text-neutral-600">
                      Detected Conditions
                    </h4>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {imageResult.detected_conditions.map((cond) => (
                        <span
                          key={cond}
                          className="rounded-lg border border-neutral-300 bg-neutral-50 px-2.5 py-1 text-xs font-medium text-black"
                        >
                          {cond}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {imageResult.evidence_ref && (
                  <p className="font-mono text-[11px] text-neutral-600">
                    Evidence Ref: {imageResult.evidence_ref}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {activeModality === "video" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-5 space-y-4 rounded-xl border border-neutral-300 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-black">OpenCV Distress Capture</h3>
              {!webcamActive ? (
                <button
                  type="button"
                  disabled={videoLoading}
                  onClick={() => void handleStartWebcam5s()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-900 hover:bg-blue-100 disabled:opacity-50"
                >
                  <Camera className="h-3.5 w-3.5" />
                  5s Webcam Capture
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopWebcamHardware}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-black px-2.5 py-1 text-xs font-semibold text-white"
                >
                  <Square className="h-3 w-3 fill-current" />
                  Cancel ({webcamCountdown}s)
                </button>
              )}
            </div>

            {webcamActive && (
              <div className="overflow-hidden rounded-xl border border-blue-300 bg-black">
                <video ref={webcamVideoRef} muted playsInline className="h-44 w-full object-cover" />
                <div className="bg-blue-700 px-3 py-1 text-center font-mono text-xs font-semibold text-white">
                  Recording 5s distress window: {webcamCountdown}s remaining
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-neutral-700">Camera Zone</label>
              <select
                value={zoneLabel}
                onChange={(e) => setZoneLabel(e.target.value)}
                className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-black focus:border-blue-700 focus:outline-none"
              >
                <option value="ED Waiting Bay">ED Waiting Bay</option>
                <option value="Corridor Cam 2">Corridor Cam 2</option>
                <option value="Triage Entrance">Triage Entrance</option>
              </select>
            </div>

            <MediaDropzone
              file={videoFile}
              onFileSelect={(f) => {
                setVideoFile(f);
                setVideoResult(null);
              }}
              accept=".mp4,.webm,.mov,video/*"
              mediaType="video"
              maxSizeLabel="30 MB"
            />

            <button
              type="button"
              disabled={!videoFile || videoLoading}
              onClick={() => void handleAnalyzeVideo()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <Video className="h-4 w-4" />
              {videoLoading ? "Running OpenCV Heuristics..." : "Analyze Clip for Fall / Immobility"}
            </button>
          </div>

          <div className="lg:col-span-7 rounded-xl border border-neutral-300 bg-white p-5">
            {videoLoading ? (
              <LoadingPanel message="Running 3 FPS OpenCV bounding-box & optical-flow heuristics..." />
            ) : !videoResult ? (
              <div className="flex h-full min-h-[240px] flex-col items-center justify-center rounded-xl border border-dashed border-neutral-300 p-8 text-center text-sm text-neutral-600">
                Upload an .mp4/.webm clip or record 5s from webcam to detect fall collapse or 5-second immobility.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <VisualSeverityBadge severity={videoResult.max_severity} />
                    <span className="font-mono text-xs text-neutral-700">
                      {videoResult.frames_analyzed} frames @ {videoResult.fps_sampled} FPS ({videoResult.duration_sec}s)
                    </span>
                  </div>
                </div>

                <p className="text-sm text-black">{videoResult.summary}</p>

                {videoResult.events.length === 0 ? (
                  <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs font-medium text-emerald-900">
                    No collapse or prolonged immobility events flagged in sampled frames.
                  </div>
                ) : (
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-neutral-600">
                      Timestamped Distress Events
                    </h4>
                    {videoResult.events.map((ev, idx) => (
                      <div
                        key={`${ev.event_type}-${idx}`}
                        className="rounded-xl border border-neutral-300 bg-neutral-50 p-3 text-xs space-y-1"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-mono font-bold text-black">
                            <Clock className="h-3.5 w-3.5 text-blue-700" />
                            {ev.timestamp} · {ev.event_type}
                          </span>
                          <ConfidencePill confidence={ev.confidence} />
                        </div>
                        <p className="text-neutral-800">{ev.description}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Persistent Composite Synthesis Action Strip */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-neutral-300 bg-white px-5 py-4">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-bold text-black">Attached Inputs:</span>
          <span
            className={`rounded-full border px-2.5 py-0.5 font-semibold ${
              voiceVerified
                ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                : voiceTranscript.trim()
                  ? "border-amber-400 bg-amber-50 text-amber-900"
                  : "border-neutral-300 bg-neutral-100 text-neutral-600"
            }`}
          >
            Voice: {voiceVerified ? "Verified" : voiceTranscript.trim() ? "Needs Verify" : "None"}
          </span>
          <span
            className={`rounded-full border px-2.5 py-0.5 font-semibold ${
              imageResult
                ? "border-blue-300 bg-blue-50 text-blue-900"
                : "border-neutral-300 bg-neutral-100 text-neutral-600"
            }`}
          >
            Image: {imageResult ? imageResult.visual_severity : "None"}
          </span>
          <span
            className={`rounded-full border px-2.5 py-0.5 font-semibold ${
              videoResult
                ? "border-blue-300 bg-blue-50 text-blue-900"
                : "border-neutral-300 bg-neutral-100 text-neutral-600"
            }`}
          >
            Video: {videoResult ? `${videoResult.events.length} events` : "None"}
          </span>
        </div>

        <button
          type="button"
          disabled={
            synthesizing || (!voiceTranscript.trim() && !imageResult && !videoResult)
          }
          onClick={() => void runTriageSynthesis(false)}
          className="inline-flex items-center gap-2 rounded-lg bg-black px-5 py-2.5 text-sm font-semibold text-white hover:bg-neutral-800 disabled:opacity-40"
        >
          <Activity className="h-4 w-4" />
          {synthesizing ? "Running RAG Synthesis..." : "Synthesize & Open HITL Review"}
        </button>
      </section>
    </div>
  );
}
