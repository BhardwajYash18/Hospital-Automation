import { Camera, FileImage, RotateCcw, ShieldCheck, Sparkles, Upload, ZoomIn, ZoomOut } from "lucide-react";
import { useState } from "react";
import { motion } from "framer-motion";
import { analyzeInjuryImage } from "../api/hospiqApi";
import type { ImageTriageResponse } from "../types/hospiq";
import { AILoadingIndicator, ButtonLoader } from "./LoadingSystem";
import { MotionSection } from "./MotionPrimitives";
import { VisualSeverityBadge } from "./SeverityBadge";
import { playConfirm } from "../utils/soundEffects";

export default function ImageIntelligencePanel() {
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [clinicalNote, setClinicalNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ImageTriageResponse | null>(null);
  const [zoom, setZoom] = useState(1);

  const handleFile = (f: File | null) => {
    setImageFile(f);
    setResult(null);
    setError("");
    setZoom(1);
    setPreviewUrl(f ? URL.createObjectURL(f) : "");
  };

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!imageFile) {
      setError("Please select an image file to analyze.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      setResult(await analyzeInjuryImage(imageFile, clinicalNote));
      playConfirm();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Image analysis failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <MotionSection className="space-y-6">
      <div className="rounded-xl border border-[#D8E3F2] bg-white p-6 shadow-sm space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D8E3F2] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB]">
              <Camera className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#172B4D]">
                Image Intelligence — Visual Intake & Injury Analysis
              </h2>
              <p className="text-xs text-[#64748B]">
                Supported formats: JPEG, PNG, WebP • Preliminary AI visual assistance (requires clinician verification)
              </p>
            </div>
          </div>
          <span className="rounded-full bg-[#EFF6FF] border border-[#D8E3F2] px-3 py-1 text-[11px] font-bold text-[#1E40AF]">
            Image-Only Workspace
          </span>
        </div>

        <form onSubmit={handleAnalyze} className="space-y-4">
          <label className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#D8E3F2] bg-[#F5F8FF]/70 p-6 text-center cursor-pointer hover:border-[#2563EB] transition">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white border border-[#D8E3F2] text-[#2563EB]">
              <Upload className="h-5 w-5" />
            </div>
            <span className="text-sm font-bold text-[#172B4D]">
              {imageFile ? imageFile.name : "Drag & drop or browse clinical photo / intake slip"}
            </span>
            <span className="text-xs text-[#64748B]">JPEG, PNG, or WebP • Structured severity & department suggestion</span>
            <input type="file" accept="image/*" onChange={(e) => handleFile(e.target.files?.[0] || null)} className="hidden" />
          </label>

          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={clinicalNote}
              onChange={(e) => setClinicalNote(e.target.value)}
              placeholder="Optional intake context note..."
              className="flex-1 rounded-lg border border-[#D8E3F2] px-3 py-2 text-xs text-[#172B4D] focus:border-[#2563EB] focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading || !imageFile}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50"
            >
              {loading ? <ButtonLoader label="Analyzing Image..." /> : <><Sparkles className="h-3.5 w-3.5" /> Analyze Image</>}
            </button>
          </div>
        </form>

        {loading && <AILoadingIndicator label="Analyzing clinical image..." />}
        {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">{error}</div>}

        {!previewUrl && !result && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
            <div className="rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] p-4 space-y-1">
              <div className="flex items-center gap-2 text-xs font-bold text-[#1E40AF]">
                <FileImage className="h-4 w-4 text-[#2563EB]" /> 1. Upload Image
              </div>
              <p className="text-xs text-[#64748B]">Provide a clinical injury photo or intake slip for preliminary review.</p>
            </div>
            <div className="rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] p-4 space-y-1">
              <div className="flex items-center gap-2 text-xs font-bold text-[#1E40AF]">
                <Sparkles className="h-4 w-4 text-[#2563EB]" /> 2. AI Visual Analysis
              </div>
              <p className="text-xs text-[#64748B]">Extracts finding summary, detected conditions, and severity estimate.</p>
            </div>
            <div className="rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] p-4 space-y-1">
              <div className="flex items-center gap-2 text-xs font-bold text-[#1E40AF]">
                <ShieldCheck className="h-4 w-4 text-[#2563EB]" /> 3. Clinician Review
              </div>
              <p className="text-xs text-[#64748B]">Outputs remain advisory only until verified by an authorized clinician.</p>
            </div>
          </div>
        )}

        {(previewUrl || result) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {previewUrl && (
              <div className="rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-[#172B4D]">Uploaded Image Preview</p>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(1, Number((z - 0.25).toFixed(2))))}
                      className="rounded border border-[#D8E3F2] bg-white p-1 text-[#172B4D] hover:bg-[#EFF6FF]"
                      title="Zoom Out"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <span className="text-[11px] font-mono text-[#64748B] px-1">
                      {Math.round(zoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                      className="rounded border border-[#D8E3F2] bg-white p-1 text-[#172B4D] hover:bg-[#EFF6FF]"
                      title="Zoom In"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                    {zoom !== 1 && (
                      <button
                        type="button"
                        onClick={() => setZoom(1)}
                        className="rounded border border-[#D8E3F2] bg-white p-1 text-[#172B4D] hover:bg-[#EFF6FF]"
                        title="Reset Zoom"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="relative overflow-auto max-h-80 rounded-lg border border-[#D8E3F2] bg-white">
                  <img
                    src={previewUrl}
                    alt="Uploaded preview"
                    style={{ transform: `scale(${zoom})`, transformOrigin: "top left" }}
                    className="w-full max-h-80 object-contain transition-transform duration-200"
                  />
                  {loading && (
                    <motion.div
                      initial={{ top: "0%" }}
                      animate={{ top: ["0%", "96%", "0%"] }}
                      transition={{ repeat: Infinity, duration: 2.2, ease: "easeInOut" }}
                      className="pointer-events-none absolute left-0 right-0 h-0.5 bg-gradient-to-r from-transparent via-cyan-400 to-transparent shadow-[0_0_12px_rgba(6,182,212,0.9)]"
                    />
                  )}
                </div>
              </div>
            )}

            {result && (
              <div className="rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] p-4 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#172B4D]">Structured Visual Assessment</span>
                  <VisualSeverityBadge severity={result.visual_severity} />
                </div>
                <p className="text-[#172B4D] leading-relaxed">{result.finding_summary}</p>
                <div>
                  <span className="font-semibold text-[#64748B]">Suggested Department: </span>
                  <span className="font-bold text-[#2563EB]">{result.suggested_department}</span>
                </div>
                <div>
                  <span className="font-semibold text-[#64748B]">Confidence: </span>
                  <span className="font-bold text-[#172B4D]">{Math.round(result.confidence * 100)}%</span>
                  <span className="ml-2 rounded bg-white border border-[#D8E3F2] px-1.5 py-0.5 text-[10px] text-[#64748B]">
                    {result.source_mode}
                  </span>
                </div>
                {result.detected_conditions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {result.detected_conditions.map((c) => (
                      <span key={c} className="rounded-full bg-[#EFF6FF] border border-[#D8E3F2] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E40AF]">
                        {c}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </MotionSection>
  );
}
