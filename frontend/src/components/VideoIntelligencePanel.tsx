import {
  Activity,
  AlertTriangle,
  BarChart3,
  Download,
  Film,
  Sparkles,
  StopCircle,
  Upload,
  Users,
  Video,
} from "lucide-react";
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { apiGetJson, apiPostForm, apiPostJson, resolveApiMediaUrl } from "../api/client";
import { AILoadingIndicator, ButtonLoader } from "./LoadingSystem";
import { AnimatedCounter, MotionSection } from "./MotionPrimitives";

interface VideoJobState {
  job_id: string;
  status: "QUEUED" | "PROCESSING" | "COMPLETED" | "CANCELLED" | "FAILED";
  progress_pct: number;
  frames_processed: number;
  total_frames: number;
  sample_interval: number;
  error?: string;
  metadata?: { fps: number; total_frames: number; width: number; height: number; duration_sec: number };
  analytics?: {
    avg_predicted_crowd: number;
    max_predicted_crowd: number;
    min_predicted_crowd: number;
    peak_crowd_timestamp: string;
    avg_yolo_detections: number;
    disagreement_warning?: boolean;
    disagreement_message?: string;
    processing_duration_sec: number;
  };
  outputs?: {
    video_url: string;
    chart_url: string;
    csv_url: string;
  };
}

export default function VideoIntelligencePanel() {
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreview, setVideoPreview] = useState<string>("");
  const [videoError, setVideoError] = useState("");
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [job, setJob] = useState<VideoJobState | null>(null);

  const handleVideoFileChange = (selected: File | null) => {
    setVideoFile(selected);
    setJob(null);
    setVideoError("");
    setVideoPreview(selected ? URL.createObjectURL(selected) : "");
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) handleVideoFileChange(f);
  };

  const handleAnalyzeVideo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!videoFile) {
      setVideoError("Please select an MP4, AVI, or MOV video file.");
      return;
    }
    setUploadingVideo(true);
    setVideoError("");
    try {
      const fd = new FormData();
      fd.append("video_file", videoFile);
      const started = await apiPostForm<VideoJobState>("/video/crowd-analysis", fd);
      setJob(started);
    } catch (err) {
      setVideoError(err instanceof Error ? err.message : "Failed to start video analysis.");
    } finally {
      setUploadingVideo(false);
    }
  };

  useEffect(() => {
    if (!job || !["QUEUED", "PROCESSING"].includes(job.status)) return;
    const timer = window.setInterval(async () => {
      try {
        const updated = await apiGetJson<VideoJobState>(`/video/crowd-analysis/${job.job_id}`);
        setJob(updated);
      } catch (err) {
        setVideoError(err instanceof Error ? err.message : "Lost connection while polling job status.");
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [job]);

  const handleCancelVideo = async () => {
    if (!job) return;
    try {
      await apiPostJson(`/video/crowd-analysis/${job.job_id}/cancel`, {});
      setJob((prev) => (prev ? { ...prev, status: "CANCELLED" } : null));
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="space-y-6 animate-fade-in-up">
      {/* Header & Upload Card */}
      <div className="rounded-xl border border-[#D8E3F2] bg-white p-6 shadow-sm space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D8E3F2] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB]">
              <Film className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#172B4D]">
                Video Intelligence — Crowd Counting & Person Detection
              </h2>
              <p className="text-xs text-[#64748B]">
                Supported formats: MP4, AVI, MOV • CSRNet density estimation + YOLOv8s person bounding boxes
              </p>
            </div>
          </div>
          <span className="rounded-full bg-[#EFF6FF] border border-[#D8E3F2] px-3 py-1 text-[11px] font-bold text-[#1E40AF]">
            CSRNet + YOLOv8s
          </span>
        </div>

        <form onSubmit={handleAnalyzeVideo} className="space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            className={`rounded-xl border-2 border-dashed p-6 text-center transition ${
              dragOver
                ? "border-[#2563EB] bg-[#EFF6FF]"
                : "border-[#D8E3F2] bg-[#F5F8FF]/70 hover:border-[#2563EB]/60"
            }`}
          >
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-white border border-[#D8E3F2] text-[#2563EB] shadow-sm mb-3">
              <Video className="h-6 w-6" />
            </div>
            <p className="text-sm font-bold text-[#172B4D]">
              {videoFile
                ? `${videoFile.name} (${(videoFile.size / (1024 * 1024)).toFixed(2)} MB)`
                : "Drag & drop hospital corridor or waiting-area video here"}
            </p>
            <p className="text-xs text-[#64748B] mt-1">
              MP4, AVI, or MOV • Real frame-by-frame density & bounding-box annotation
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
              <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8E3F2] bg-white px-4 py-2 text-xs font-semibold text-[#172B4D] cursor-pointer hover:bg-[#EFF6FF] transition">
                <Upload className="h-3.5 w-3.5 text-[#2563EB]" />
                Browse Video
                <input
                  type="file"
                  accept=".mp4,.avi,.mov,video/*"
                  onChange={(e) => handleVideoFileChange(e.target.files?.[0] || null)}
                  className="hidden"
                />
              </label>
              <button
                type="submit"
                disabled={uploadingVideo || !videoFile || Boolean(job && ["QUEUED", "PROCESSING"].includes(job.status))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-5 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50 transition"
              >
                {uploadingVideo ? (
                  <ButtonLoader label="Uploading Video..." />
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" /> Analyze Video
                  </>
                )}
              </button>
            </div>
          </div>
        </form>

        {videoError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
            {videoError}
          </div>
        )}

        {/* Initial Empty-State Feature Cards & Workflow (shown before upload/job) */}
        {!videoFile && !job && (
          <div className="space-y-4 pt-2">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] p-4 space-y-1.5 hover:-translate-y-0.5 transition-transform">
                <div className="flex items-center gap-2 text-xs font-bold text-[#1E40AF]">
                  <Activity className="h-4 w-4 text-[#2563EB]" />
                  1. Crowd Density Estimation
                </div>
                <p className="text-xs text-[#64748B]">
                  CSRNet (<span className="font-mono">best.pt</span>) estimates total crowd count from head-density maps.
                </p>
              </div>
              <div className="rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] p-4 space-y-1.5 hover:-translate-y-0.5 transition-transform">
                <div className="flex items-center gap-2 text-xs font-bold text-[#1E40AF]">
                  <Users className="h-4 w-4 text-[#2563EB]" />
                  2. Person Detection (YOLOv8s)
                </div>
                <p className="text-xs text-[#64748B]">
                  Detects individual visible persons (COCO class 0) with crisp bounding boxes & confidence labels.
                </p>
              </div>
              <div className="rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] p-4 space-y-1.5 hover:-translate-y-0.5 transition-transform">
                <div className="flex items-center gap-2 text-xs font-bold text-[#1E40AF]">
                  <BarChart3 className="h-4 w-4 text-[#2563EB]" />
                  3. Video Analytics & MP4
                </div>
                <p className="text-xs text-[#64748B]">
                  Generates playable annotated H.264 MP4, peak crowd timestamps, trend charts, and frame-level CSV.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D8E3F2] bg-[#EFF6FF]/60 px-4 py-3 text-xs text-[#1E40AF]">
              <span><strong>Workflow:</strong> 1. Upload video</span>
              <span>→</span>
              <span>2. AI analyzes frames</span>
              <span>→</span>
              <span>3. View annotated MP4 & analytics</span>
            </div>
          </div>
        )}

        {/* Uploaded Video Preview */}
        {videoPreview && !job && (
          <div className="max-w-xl space-y-2">
            <p className="text-xs font-semibold text-[#64748B]">Uploaded Video Preview (Ready for Analysis)</p>
            <video src={videoPreview} controls className="w-full rounded-lg border border-[#D8E3F2] bg-black" />
          </div>
        )}

        {/* Live Progress */}
        {job && ["QUEUED", "PROCESSING"].includes(job.status) && (
          <div className="space-y-3 rounded-xl border border-[#2563EB]/25 bg-[#F5F8FF] p-4 relative overflow-hidden">
            <motion.div
              initial={{ x: "-100%" }}
              animate={{ x: "200%" }}
              transition={{ repeat: Infinity, duration: 2.0, ease: "linear" }}
              className="pointer-events-none absolute top-0 bottom-0 w-1/3 bg-gradient-to-r from-transparent via-cyan-400/15 to-transparent"
            />
            <AILoadingIndicator
              label={`Analyzing video frames (${job.frames_processed} / ${job.total_frames}) — ${job.progress_pct}%`}
            />
            <div className="flex items-center justify-between gap-3">
              <div className="flex-1 h-2.5 rounded-full bg-[#EFF6FF] overflow-hidden border border-[#D8E3F2]">
                <div className="h-full bg-[#2563EB] transition-all duration-300" style={{ width: `${job.progress_pct}%` }} />
              </div>
              <button
                type="button"
                onClick={handleCancelVideo}
                className="inline-flex items-center gap-1 rounded-lg bg-white border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
              >
                <StopCircle className="h-3.5 w-3.5" /> Cancel
              </button>
            </div>
          </div>
        )}

        {job?.status === "CANCELLED" && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
            Video analysis job was cancelled.
          </div>
        )}

        {job?.status === "FAILED" && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
            Video processing failed: {job.error || "Unknown processing error"}
          </div>
        )}

        {/* Completed Analytics & Playable Annotated MP4 */}
        {job?.status === "COMPLETED" && job.analytics && job.outputs && (
          <div className="space-y-5 animate-fade-in-up">
            {job.analytics.disagreement_warning && (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Model Estimates Disagree — Verification Recommended</p>
                  <p className="mt-0.5">{job.analytics.disagreement_message}</p>
                </div>
              </div>
            )}

            <MotionSection className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="rounded-xl border border-[#2563EB]/30 bg-[#EFF6FF] p-3.5">
                <p className="text-[10px] font-semibold uppercase text-[#1E40AF]">Avg Estimated Crowd (CSRNet)</p>
                <p className="mt-1 text-3xl font-bold text-[#2563EB]">
                  <AnimatedCounter value={Number(job.analytics.avg_predicted_crowd)} decimals={2} />
                </p>
              </div>
              <div className="rounded-xl border border-[#D8E3F2] bg-white p-3.5">
                <p className="text-[10px] font-semibold uppercase text-[#64748B]">Max / Min Crowd</p>
                <p className="mt-1 text-sm font-bold text-[#172B4D]">
                  {job.analytics.max_predicted_crowd} / {job.analytics.min_predicted_crowd}
                </p>
              </div>
              <div className="rounded-xl border border-[#D8E3F2] bg-white p-3.5">
                <p className="text-[10px] font-semibold uppercase text-[#64748B]">Peak Timestamp</p>
                <p className="mt-1 text-sm font-bold text-[#172B4D]">{job.analytics.peak_crowd_timestamp}</p>
              </div>
              <div className="rounded-xl border border-cyan-200 bg-cyan-50/50 p-3.5">
                <p className="text-[10px] font-semibold uppercase text-cyan-900">Avg Visible Persons (YOLOv8s)</p>
                <p className="mt-1 text-2xl font-bold text-cyan-700">
                  <AnimatedCounter value={Number(job.analytics.avg_yolo_detections)} decimals={2} />
                </p>
              </div>
              <div className="rounded-xl border border-[#D8E3F2] bg-white p-3.5">
                <p className="text-[10px] font-semibold uppercase text-[#64748B]">Processing Summary</p>
                <p className="mt-1 text-xs font-bold text-[#172B4D]">
                  {job.frames_processed} frames in {job.analytics.processing_duration_sec}s
                </p>
              </div>
            </MotionSection>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-bold text-[#172B4D]">
                  <span>Annotated Video Playback (CSRNet + YOLOv8s)</span>
                  <a
                    href={resolveApiMediaUrl(job.outputs.video_url)}
                    download
                    className="inline-flex items-center gap-1 rounded-lg bg-[#2563EB] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1E40AF]"
                  >
                    <Download className="h-3.5 w-3.5" /> Download MP4
                  </a>
                </div>
                <video
                  src={resolveApiMediaUrl(job.outputs.video_url)}
                  controls
                  playsInline
                  className="w-full rounded-lg border border-[#D8E3F2] bg-black"
                />
              </div>

              <div className="rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-bold text-[#172B4D]">
                  <span>Crowd Count & Person Detections Over Time</span>
                  <a
                    href={resolveApiMediaUrl(job.outputs.csv_url)}
                    download
                    className="inline-flex items-center gap-1 rounded-lg border border-[#D8E3F2] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#2563EB] hover:bg-[#EFF6FF]"
                  >
                    <Download className="h-3.5 w-3.5" /> Download CSV
                  </a>
                </div>
                <img
                  src={resolveApiMediaUrl(job.outputs.chart_url)}
                  alt="Crowd count over time"
                  className="w-full rounded-lg border border-[#D8E3F2] bg-white"
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
