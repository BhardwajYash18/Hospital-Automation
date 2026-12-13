import { Camera, Download, Film, Sparkles, StopCircle, Upload, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { apiGetJson, apiPostForm, apiPostJson } from "../api/client";
import { AILoadingIndicator, ButtonLoader } from "./LoadingSystem";

interface CrowdCountResult {
  filename: string;
  model: string;
  predicted_count: number;
  rounded_count: number;
  yolo_person_detections: number;
  yolo_average_confidence: number;
  inference_time_ms: number;
  yolo_inference_ms: number;
  total_inference_ms: number;
  original_url: string;
  counted_url: string;
  heatmap_url: string;
}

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
    processing_duration_sec: number;
  };
  outputs?: {
    video_url: string;
    chart_url: string;
    csv_url: string;
  };
}

export default function VideoCrowdCountPanel() {
  // Image Crowd Counting state
  const [file, setFile] = useState<File | null>(null);
  const [localPreview, setLocalPreview] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<CrowdCountResult | null>(null);

  // Video Crowd Analysis state
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreview, setVideoPreview] = useState<string>("");
  const [videoError, setVideoError] = useState("");
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [job, setJob] = useState<VideoJobState | null>(null);

  const handleFileChange = (selected: File | null) => {
    setFile(selected);
    setResult(null);
    setError("");
    setLocalPreview(selected ? URL.createObjectURL(selected) : "");
  };

  const handlePredict = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError("Please select an image file first.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const fd = new FormData();
      fd.append("image_file", file);
      setResult(await apiPostForm<CrowdCountResult>("/video/crowd-count", fd));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Crowd count prediction failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleVideoFileChange = (selected: File | null) => {
    setVideoFile(selected);
    setJob(null);
    setVideoError("");
    setVideoPreview(selected ? URL.createObjectURL(selected) : "");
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
      } catch {
        /* retry next tick */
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
    <div className="space-y-6">
      {/* SECTION 1: Image Crowd Counting + Person Detection */}
      <div className="rounded-xl border border-[#D8E3F2] bg-white p-5 shadow-sm space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D8E3F2] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#2563EB]">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#172B4D]">
                Image Crowd Counting & Person Detection (CSRNet + YOLO)
              </h3>
              <p className="text-xs text-[#64748B]">
                CSRNet (best.pt) estimates crowd density; YOLO detects individual visible persons
              </p>
            </div>
          </div>
          <span className="rounded-full bg-[#EFF6FF] border border-[#D8E3F2] px-2.5 py-0.5 text-[11px] font-bold text-[#1E40AF]">
            CSRNet MAE 1.7022 • YOLO conf ≥ 0.30
          </span>
        </div>

        <form onSubmit={handlePredict} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <label className="flex-1 flex items-center gap-2 rounded-lg border border-dashed border-[#D8E3F2] bg-[#F5F8FF] px-3 py-2 text-xs text-[#172B4D] cursor-pointer hover:border-[#2563EB]">
            <Upload className="h-4 w-4 text-[#2563EB] shrink-0" />
            <span className="truncate">{file ? file.name : "Choose JPEG/PNG waiting-area or corridor frame..."}</span>
            <input type="file" accept="image/*" onChange={(e) => handleFileChange(e.target.files?.[0] || null)} className="hidden" />
          </label>
          <button
            type="submit"
            disabled={loading || !file}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50 transition"
          >
            {loading ? <ButtonLoader label="Running CSRNet + YOLO..." /> : <><Sparkles className="h-3.5 w-3.5" /> Predict Crowd Count</>}
          </button>
        </form>

        {loading && <AILoadingIndicator label="Running CSRNet best.pt density estimation & YOLO person detection..." />}
        {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">{error}</div>}

        {!result && localPreview && (
          <div className="max-w-xs space-y-1.5">
            <p className="text-[11px] font-semibold text-[#64748B]">Selected Image Preview</p>
            <img src={localPreview} alt="Selected frame preview" className="rounded-lg border border-[#D8E3F2] w-full object-contain bg-[#F7F9FC]" />
          </div>
        )}

        {result && (
          <div className="space-y-4 animate-fade-in-up">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="rounded-xl border border-[#2563EB]/30 bg-[#EFF6FF] p-3.5">
                <p className="text-[11px] font-semibold uppercase text-[#1E40AF]">CSRNet Predicted Crowd</p>
                <p className="mt-1 text-3xl font-bold text-[#2563EB]">
                  {result.rounded_count}
                  <span className="ml-1.5 text-xs font-medium text-[#64748B]">({result.predicted_count.toFixed(2)})</span>
                </p>
              </div>
              <div className="rounded-xl border border-cyan-200 bg-cyan-50/50 p-3.5">
                <p className="text-[11px] font-semibold uppercase text-cyan-900">YOLO Person Detections</p>
                <p className="mt-1 text-3xl font-bold text-cyan-700">{result.yolo_person_detections}</p>
              </div>
              <div className="rounded-xl border border-[#D8E3F2] bg-white p-3.5">
                <p className="text-[11px] font-semibold uppercase text-[#64748B]">CSRNet Inference</p>
                <p className="mt-1 text-sm font-bold text-[#172B4D]">{result.inference_time_ms} ms</p>
              </div>
              <div className="rounded-xl border border-[#D8E3F2] bg-white p-3.5">
                <p className="text-[11px] font-semibold uppercase text-[#64748B]">YOLO Inference</p>
                <p className="mt-1 text-sm font-bold text-[#172B4D]">{result.yolo_inference_ms} ms</p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] p-3 space-y-2">
                <span className="inline-flex items-center gap-1 text-xs font-bold text-[#172B4D]"><Camera className="h-3.5 w-3.5 text-[#2563EB]" /> Original</span>
                <img src={result.original_url} alt="Original" className="w-full rounded-lg border border-[#D8E3F2] bg-white" />
              </div>
              <div className="rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] p-3 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-[#172B4D]">
                  <span>Counted + Bounding Boxes</span>
                  <a href={result.counted_url} download className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] hover:underline"><Download className="h-3 w-3" /> Download</a>
                </div>
                <img src={result.counted_url} alt="Counted overlay" className="w-full rounded-lg border border-[#D8E3F2] bg-white" />
              </div>
              <div className="rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] p-3 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-[#172B4D]">
                  <span>Density Heatmap</span>
                  <a href={result.heatmap_url} download className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] hover:underline"><Download className="h-3 w-3" /> Download</a>
                </div>
                <img src={result.heatmap_url} alt="Density heatmap" className="w-full rounded-lg border border-[#D8E3F2] bg-white" />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* SECTION 2: Video Crowd Analysis & Annotated MP4 Generator */}
      <div className="rounded-xl border border-[#D8E3F2] bg-white p-5 shadow-sm space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D8E3F2] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#2563EB]">
              <Film className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#172B4D]">
                Video Crowd Analysis & Annotated MP4 Generator (CSRNet + YOLO)
              </h3>
              <p className="text-xs text-[#64748B]">
                Upload MP4, AVI, or MOV footage to generate an annotated H.264 MP4 with frame-by-frame analytics
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleAnalyzeVideo} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <label className="flex-1 flex items-center gap-2 rounded-lg border border-dashed border-[#D8E3F2] bg-[#F5F8FF] px-3 py-2 text-xs text-[#172B4D] cursor-pointer hover:border-[#2563EB]">
            <Upload className="h-4 w-4 text-[#2563EB] shrink-0" />
            <span className="truncate">{videoFile ? `${videoFile.name} (${(videoFile.size / (1024 * 1024)).toFixed(2)} MB)` : "Choose MP4, AVI, or MOV video..."}</span>
            <input type="file" accept=".mp4,.avi,.mov,video/*" onChange={(e) => handleVideoFileChange(e.target.files?.[0] || null)} className="hidden" />
          </label>
          <button
            type="submit"
            disabled={uploadingVideo || !videoFile || Boolean(job && ["QUEUED", "PROCESSING"].includes(job.status))}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50 transition"
          >
            {uploadingVideo ? <ButtonLoader label="Uploading..." /> : <><Sparkles className="h-3.5 w-3.5" /> Analyze Video</>}
          </button>
        </form>

        {videoError && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">{videoError}</div>}

        {videoPreview && !job && (
          <div className="max-w-lg space-y-1.5">
            <p className="text-[11px] font-semibold text-[#64748B]">Uploaded Video Preview (Ready for Analysis)</p>
            <video src={videoPreview} controls className="w-full rounded-lg border border-[#D8E3F2] bg-black" />
          </div>
        )}

        {job && ["QUEUED", "PROCESSING"].includes(job.status) && (
          <div className="rounded-xl border border-[#D8E3F2] bg-[#EFF6FF] p-4 space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-[#1E40AF]">
              <span>Processing Video ({job.status}) — {job.frames_processed} / {job.total_frames} frames ({job.progress_pct}%)</span>
              <button type="button" onClick={handleCancelVideo} className="inline-flex items-center gap-1 rounded bg-white border border-red-200 px-2.5 py-1 text-[11px] font-semibold text-red-700">
                <StopCircle className="h-3.5 w-3.5" /> Cancel
              </button>
            </div>
            <div className="h-2 w-full rounded-full bg-white overflow-hidden">
              <div className="h-full bg-[#2563EB] transition-all" style={{ width: `${job.progress_pct}%` }} />
            </div>
          </div>
        )}

        {job?.status === "FAILED" && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">
            Video processing failed: {job.error}
          </div>
        )}

        {job?.status === "COMPLETED" && job.analytics && job.outputs && (
          <div className="space-y-4 animate-fade-in-up">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="rounded-xl border border-[#2563EB]/30 bg-[#EFF6FF] p-3">
                <p className="text-[10px] font-semibold uppercase text-[#1E40AF]">Avg CSRNet Crowd</p>
                <p className="mt-1 text-xl font-bold text-[#2563EB]">{job.analytics.avg_predicted_crowd}</p>
              </div>
              <div className="rounded-xl border border-[#D8E3F2] bg-white p-3">
                <p className="text-[10px] font-semibold uppercase text-[#64748B]">Max / Min Crowd</p>
                <p className="mt-1 text-sm font-bold text-[#172B4D]">{job.analytics.max_predicted_crowd} / {job.analytics.min_predicted_crowd}</p>
              </div>
              <div className="rounded-xl border border-[#D8E3F2] bg-white p-3">
                <p className="text-[10px] font-semibold uppercase text-[#64748B]">Peak Timestamp</p>
                <p className="mt-1 text-sm font-bold text-[#172B4D]">{job.analytics.peak_crowd_timestamp}</p>
              </div>
              <div className="rounded-xl border border-cyan-200 bg-cyan-50/50 p-3">
                <p className="text-[10px] font-semibold uppercase text-cyan-900">Avg YOLO Detections</p>
                <p className="mt-1 text-xl font-bold text-cyan-700">{job.analytics.avg_yolo_detections}</p>
              </div>
              <div className="rounded-xl border border-[#D8E3F2] bg-white p-3">
                <p className="text-[10px] font-semibold uppercase text-[#64748B]">Processing Time</p>
                <p className="mt-1 text-sm font-bold text-[#172B4D]">{job.analytics.processing_duration_sec}s ({job.frames_processed} frames)</p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] p-3 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-[#172B4D]">
                  <span>Annotated Video (CSRNet + YOLO)</span>
                  <a href={job.outputs.video_url} download className="inline-flex items-center gap-1 rounded bg-[#2563EB] px-2.5 py-1 text-[11px] font-semibold text-white">
                    <Download className="h-3 w-3" /> Download MP4
                  </a>
                </div>
                <video src={job.outputs.video_url} controls className="w-full rounded-lg border border-[#D8E3F2] bg-black" />
              </div>

              <div className="rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] p-3 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-[#172B4D]">
                  <span>Crowd Count Over Time</span>
                  <a href={job.outputs.csv_url} download className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] hover:underline">
                    <Download className="h-3 w-3" /> Download CSV
                  </a>
                </div>
                <img src={job.outputs.chart_url} alt="Crowd count over time" className="w-full rounded-lg border border-[#D8E3F2] bg-white" />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
