import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  Image as ImageIcon,
  PackageSearch,
  ScanSearch,
  Sparkles,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  fetchSupplyRequisitions,
  runImageAsk,
  runImageDigitize,
  runImageDiscrepancy,
} from "../api/hospiqApi";
import MediaDropzone from "../components/MediaDropzone";
import { getSeverityStyle, SeverityBadge, VerificationPill } from "../components/SeverityBadge";
import { ConfidencePill, ErrorBanner, LoadingPanel } from "../components/StatusFeedback";
import type { SeverityLevel, SupplyRequisitionItem } from "../types/hospiq";
import {
  createSampleIcuShelfImage,
  createSampleIntakeFormImage,
  createSampleLabelImage,
  downloadCsv,
} from "../utils/sampleMediaGenerator";

const LEGIBILITY_BADGE: Record<string, string> = {
  Clear: "bg-blue-700 text-white",
  Uncertain: "bg-blue-50 text-blue-900 border border-blue-300",
  Illegible: "bg-black text-white",
};

export default function ImageTab({ onMutated }: { onMutated: () => void }) {
  const [mode, setMode] = useState<"ask" | "digitize" | "discrepancy">("ask");
  const [requisitions, setRequisitions] = useState<SupplyRequisitionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);

  const [qaImage, setQaImage] = useState<File | null>(null);
  const [question, setQuestion] = useState(
    "What is the medication, lot number, and expiry date? Is it safe to dispense?"
  );
  const [contextType, setContextType] = useState("medication_label");

  const [digitizeImage, setDigitizeImage] = useState<File | null>(null);
  const [documentType, setDocumentType] = useState("intake_form");

  const [spotImage, setSpotImage] = useState<File | null>(null);
  const [selectedReqCode, setSelectedReqCode] = useState("");

  useEffect(() => {
    fetchSupplyRequisitions()
      .then((res) => {
        const list = res.supply_requisitions || [];
        setRequisitions(list);
        if (list.length > 0) setSelectedReqCode(list[0].req_code);
      })
      .catch(() => {});
  }, []);

  const selectedReq = requisitions.find((r) => r.req_code === selectedReqCode);

  const handleModeSwitch = (next: "ask" | "digitize" | "discrepancy") => {
    setMode(next);
    setResult(null);
    setError("");
    setCopiedJson(false);
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qaImage || !question.trim()) return;
    setLoading(true);
    setError("");
    try {
      const data = await runImageAsk({
        imageFile: qaImage,
        question: question.trim(),
        contextType,
        department: "Pharmacy & Stores",
      });
      setResult(data);
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Image query failed");
    } finally {
      setLoading(false);
    }
  };

  const handleDigitize = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!digitizeImage) return;
    setLoading(true);
    setError("");
    try {
      const data = await runImageDigitize({
        imageFile: digitizeImage,
        documentType,
        department: "OPD & Admissions",
      });
      setResult(data);
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Digitization failed");
    } finally {
      setLoading(false);
    }
  };

  const handleDiscrepancy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!spotImage || !selectedReqCode) return;
    setLoading(true);
    setError("");
    try {
      const data = await runImageDiscrepancy({ imageFile: spotImage, reqCode: selectedReqCode });
      setResult(data);
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Discrepancy audit failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Forms, Labels &amp; Pharmacy Stores (Image + Text)
          </h2>
          <p className="text-sm text-slate-600">
            Inspect medication labels, digitize paper slips/whiteboards, and audit shelf stock vs. requisitions.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-neutral-300 bg-white p-1">
          {[
            { id: "ask", label: "Visual Q&A", Icon: ScanSearch },
            { id: "digitize", label: "Form Digitizer", Icon: FileSpreadsheet },
            { id: "discrepancy", label: "Shelf Discrepancy", Icon: PackageSearch },
          ].map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => handleModeSwitch(id as "ask" | "digitize" | "discrepancy")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                mode === id ? "bg-blue-700 text-white" : "text-neutral-700 hover:bg-neutral-100"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      <ErrorBanner error={error} onDismiss={() => setError("")} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5 space-y-4">
          {mode === "ask" && (
            <form onSubmit={handleAsk} className="rounded-xl border border-neutral-300 bg-white p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-black">Visual Ops Q&amp;A</h3>
                <button
                  type="button"
                  onClick={async () => setQaImage(await createSampleLabelImage())}
                  className="inline-flex items-center gap-1 rounded bg-blue-50 border border-blue-200 px-2.5 py-1 text-xs font-semibold text-blue-900 hover:bg-blue-100"
                >
                  <Sparkles className="h-3.5 w-3.5" /> Load Sample Vial
                </button>
              </div>
              <MediaDropzone file={qaImage} onFileSelect={setQaImage} accept=".jpg,.jpeg,.png,.webp,image/*" mediaType="image" maxSizeLabel="10 MB" />
              <select value={contextType} onChange={(e) => setContextType(e.target.value)} className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm">
                <option value="medication_label">Medication Label</option>
                <option value="whiteboard">Ward Whiteboard</option>
                <option value="equipment">Equipment Panel</option>
                <option value="intake_form">Handwritten Slip</option>
              </select>
              <textarea rows={3} required value={question} onChange={(e) => setQuestion(e.target.value)} className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm" />
              <button type="submit" disabled={loading || !qaImage} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
                <ImageIcon className="h-4 w-4" />
                {loading ? "Inspecting Image..." : "Analyze Image"}
              </button>
            </form>
          )}

          {mode === "digitize" && (
            <form onSubmit={handleDigitize} className="rounded-xl border border-neutral-300 bg-white p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-black">Form &amp; Inventory Digitizer</h3>
                <button
                  type="button"
                  onClick={async () => setDigitizeImage(await createSampleIntakeFormImage())}
                  className="inline-flex items-center gap-1 rounded bg-blue-50 border border-blue-200 px-2.5 py-1 text-xs font-semibold text-blue-900 hover:bg-blue-100"
                >
                  <Sparkles className="h-3.5 w-3.5" /> Load Sample Form
                </button>
              </div>
              <MediaDropzone file={digitizeImage} onFileSelect={setDigitizeImage} accept=".jpg,.jpeg,.png,.webp,image/*" mediaType="image" maxSizeLabel="10 MB" />
              <select value={documentType} onChange={(e) => setDocumentType(e.target.value)} className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm">
                <option value="intake_form">OPD Intake Slip</option>
                <option value="inventory_sheet">Paper Requisition / Inventory Sheet</option>
                <option value="whiteboard">Ward Whiteboard</option>
                <option value="medication_chart">Medication Chart</option>
              </select>
              <button type="submit" disabled={loading || !digitizeImage} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
                <FileSpreadsheet className="h-4 w-4" />
                {loading ? "Digitizing..." : "Extract Structured JSON Table"}
              </button>
            </form>
          )}

          {mode === "discrepancy" && (
            <form onSubmit={handleDiscrepancy} className="rounded-xl border border-neutral-300 bg-white p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-black">Discrepancy &amp; Condition Spotter</h3>
                <button
                  type="button"
                  onClick={async () => {
                    setSpotImage(await createSampleIcuShelfImage());
                    const req = requisitions.find((r) => r.req_code === "REQ-2026-309");
                    if (req) setSelectedReqCode(req.req_code);
                  }}
                  className="inline-flex items-center gap-1 rounded bg-blue-50 border border-blue-200 px-2.5 py-1 text-xs font-semibold text-blue-900 hover:bg-blue-100"
                >
                  <Sparkles className="h-3.5 w-3.5" /> Load Sample Shelf
                </button>
              </div>
              <select value={selectedReqCode} onChange={(e) => setSelectedReqCode(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                {requisitions.map((r) => (
                  <option key={r.req_code} value={r.req_code}>
                    {r.req_code} — {r.location_code} ({r.department})
                  </option>
                ))}
              </select>
              {selectedReq && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
                  <p className="font-semibold text-slate-800">Standard: {selectedReq.condition_standard}</p>
                  <ul className="list-disc pl-4 text-slate-600">
                    {selectedReq.expected_items.map((it) => (
                      <li key={it.sku}>{it.item_name}: <strong>{it.expected_qty}</strong> {it.unit}</li>
                    ))}
                  </ul>
                </div>
              )}
              <MediaDropzone file={spotImage} onFileSelect={setSpotImage} accept=".jpg,.jpeg,.png,.webp,image/*" mediaType="image" maxSizeLabel="10 MB" />
              <button type="submit" disabled={loading || !spotImage || !selectedReqCode} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
                <PackageSearch className="h-4 w-4" />
                {loading ? "Auditing Shelf..." : "Compare Shelf vs. Requisition"}
              </button>
            </form>
          )}
        </div>

        <div className="lg:col-span-7 space-y-4">
          {loading && <LoadingPanel message="Running visual inspection with HOSPIQ AI..." />}

          {!loading && !result && (
            <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-10 text-center text-sm text-neutral-600">
              Upload an image or click a <strong>Load Sample</strong> button on the left to test.
            </div>
          )}

          {!loading && result && mode === "ask" && (
            <div className="rounded-xl border border-neutral-300 bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-black">Visual Inspection Answer</h3>
                <ConfidencePill confidence={result.confidence as number} />
              </div>
              <p className="font-mono text-xs text-neutral-600">{String(result.evidence_ref || "")}</p>
              <p className="text-sm text-neutral-800">{String(result.answer || "")}</p>
              {Array.isArray(result.safety_flags) && result.safety_flags.length > 0 && (
                <div className="rounded-lg border-2 border-black bg-neutral-100 p-3 text-xs text-black">
                  <strong>Safety Flags:</strong>
                  <ul className="mt-1 list-disc pl-4">{(result.safety_flags as string[]).map((f, i) => <li key={i}>{f}</li>)}</ul>
                </div>
              )}
            </div>
          )}

          {!loading && result && mode === "digitize" && (
            <div className="rounded-xl border border-neutral-300 bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-black">Digitized Document ({String(result.event_code)})</h3>
                  <p className="text-xs text-neutral-600">{String(result.summary || "")}</p>
                </div>
                <div className="flex items-center gap-2">
                  <VerificationPill status={String(result.verification_status || "pending_review")} />
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(JSON.stringify(result, null, 2));
                      setCopiedJson(true);
                      setTimeout(() => setCopiedJson(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 rounded border border-neutral-300 px-2.5 py-1 text-xs font-semibold"
                  >
                    {copiedJson ? <Check className="h-3.5 w-3.5 text-blue-700" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedJson ? "Copied" : "Copy JSON"}
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadCsv("hospiq_digitized.csv", (result.line_items as Record<string, unknown>[]) || [])}
                    className="inline-flex items-center gap-1 rounded bg-black px-2.5 py-1 text-xs font-semibold text-white"
                  >
                    <Download className="h-3.5 w-3.5" /> CSV
                  </button>
                </div>
              </div>
              {Boolean(result.requires_manual_verification) && (
                <div className="flex items-center gap-2 rounded-lg border border-blue-300 bg-blue-50 p-3 text-xs text-blue-900">
                  <AlertTriangle className="h-4 w-4 text-blue-700" />
                  Manual verification required — illegible handwritten region detected.
                </div>
              )}
              <table className="min-w-full divide-y divide-slate-200 border border-slate-200 text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-2 text-left">Field</th>
                    <th className="px-3 py-2 text-left">Value</th>
                    <th className="px-3 py-2 text-left">Legibility</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {((result.line_items as { field: string; value: string; legibility: string }[]) || []).map((row, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2 font-medium">{row.field}</td>
                      <td className="px-3 py-2 font-mono">{row.value}</td>
                      <td className="px-3 py-2">
                        <span className={`rounded-full px-2 py-0.5 font-semibold ${LEGIBILITY_BADGE[row.legibility] || "bg-slate-100"}`}>
                          {row.legibility}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {!loading && result && mode === "discrepancy" && (
            <div className={`rounded-xl border p-5 space-y-3 ${getSeverityStyle((result.severity as SeverityLevel) || "Amber").card}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SeverityBadge severity={(result.severity as SeverityLevel) || "Amber"} showSubLabel />
                  <VerificationPill status={String(result.verification_status || "pending_review")} />
                </div>
                <ConfidencePill confidence={result.confidence as number} />
              </div>
              <h3 className="text-base font-bold text-black">
                {String(result.status)} — {String(result.req_code)} ({String(result.location_code)})
              </h3>
              <p className="font-mono text-xs text-neutral-600">{String(result.evidence_ref)}</p>
              <table className="min-w-full divide-y divide-neutral-300 border border-neutral-300 bg-white text-xs">
                <thead className="bg-neutral-100">
                  <tr>
                    <th className="px-3 py-2 text-left">Item</th>
                    <th className="px-3 py-2 text-right">Expected</th>
                    <th className="px-3 py-2 text-right">Observed</th>
                    <th className="px-3 py-2 text-right">Variance</th>
                    <th className="px-3 py-2 text-left">Condition</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {((result.observed_items as { item_name: string; expected_qty: number; observed_qty: number; variance: number; condition: string }[]) || []).map((it, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2 font-semibold">{it.item_name}</td>
                      <td className="px-3 py-2 text-right">{it.expected_qty}</td>
                      <td className="px-3 py-2 text-right">{it.observed_qty}</td>
                      <td className={`px-3 py-2 text-right font-bold ${it.variance < 0 ? "text-black underline" : "text-blue-700"}`}>
                        {it.variance}
                      </td>
                      <td className="px-3 py-2">{it.condition}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="rounded bg-white p-3 text-xs text-slate-800"><strong>Recommended Action:</strong> {String(result.recommended_action)}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
