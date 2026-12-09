import { Upload, X } from "lucide-react";
import { useEffect, useMemo } from "react";

interface MediaDropzoneProps {
  file: File | null;
  onFileSelect: (file: File | null) => void;
  accept: string;
  mediaType?: "image" | "audio" | "video";
  maxSizeLabel?: string;
}

export default function MediaDropzone({
  file,
  onFileSelect,
  accept,
  mediaType = "image",
  maxSizeLabel = "10 MB",
}: MediaDropzoneProps) {
  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  return (
    <div className="space-y-3">
      <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 px-4 py-5 text-center transition hover:border-sky-400 hover:bg-sky-50/40">
        <Upload className="h-6 w-6 text-slate-500" />
        <span className="mt-2 text-sm font-medium text-slate-700">
          {file ? `Selected: ${file.name}` : `Click to upload ${mediaType} file`}
        </span>
        <span className="mt-1 text-xs text-slate-500">
          Accepted: {accept} (max {maxSizeLabel})
        </span>
        <input
          type="file"
          accept={accept}
          onChange={(e) => onFileSelect(e.target.files?.[0] || null)}
          className="hidden"
        />
      </label>

      {file && previewUrl && (
        <div className="relative rounded-xl border border-slate-200 bg-white p-3">
          <div className="mb-2 flex items-center justify-between text-xs text-slate-500">
            <span className="truncate font-medium text-slate-700">
              {file.name} ({(file.size / 1024).toFixed(1)} KB)
            </span>
            <button
              type="button"
              onClick={() => onFileSelect(null)}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              <X className="h-3.5 w-3.5" />
              Clear
            </button>
          </div>

          {mediaType === "image" && (
            <img
              src={previewUrl}
              alt="Uploaded preview"
              className="max-h-60 w-full rounded-lg border border-slate-100 bg-slate-50 object-contain"
            />
          )}
          {mediaType === "audio" && <audio controls src={previewUrl} className="w-full" />}
          {mediaType === "video" && (
            <video controls src={previewUrl} className="max-h-64 w-full rounded-lg bg-black" />
          )}
        </div>
      )}
    </div>
  );
}
