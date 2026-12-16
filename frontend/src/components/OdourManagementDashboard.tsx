import React, { useEffect, useState } from "react";
import { Wind, AlertTriangle, CheckCircle2, Flame, Search, RotateCcw, FileText, Info, Sparkles, UploadCloud } from "lucide-react";
const API_BASE = "http://127.0.0.1:8000/api/v1/odour";
const SAMPLE_QUESTIONS = [
  "Which zone exceeded H2S or NH3 odour thresholds and what ticket explains it?",
  "Why is Mortuary_ColdRoom_01 showing an odour alert right now?",
  "Compare average H2S, NH3, and VOC levels across all hospital zones.",
  "Was BioWaste_Holding_01 a hardware fault or a one-time sanitation event?"
];
export const OdourManagementDashboard: React.FC = () => {
  const [dashboard, setDashboard] = useState<any>(null);
  const [question, setQuestion] = useState(SAMPLE_QUESTIONS[0]);
  const [qaAnswer, setQaAnswer] = useState<any>(null);
  const [qaLoading, setQaLoading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<string>("");
    const handleAlertAction = async (alertId: string, action: string) => {
    await fetch("/api/v1/odour/alert-action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ alert_id: alertId, action }),
    });
    await fetchDashboard();
  };

  const fetchDashboard = async () => {
    try {
      const res = await fetch(`${API_BASE}/dashboard`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      setDashboard(await res.json());
    } catch (e) { console.error(e); }
  };
  useEffect(() => { fetchDashboard(); }, []);
  const handleSimulate = async () => {
    await fetch(`${API_BASE}/simulate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ equipment_id: "Mortuary_ColdRoom_01" }) });
    fetchDashboard();
  };
  const uploadCsvFile = async (file: File) => {
    if (!file.name.endsWith(".csv")) {
      setUploadMsg("Please select or drop a .csv file.");
      return;
    }
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch(`${API_BASE}/upload-csv`, { method: "POST", body: fd });
    const data = await res.json();
    if (res.ok) {
      setUploadMsg(`Loaded ${data.rows} rows from ${data.filename}`);
      fetchDashboard();
    } else {
      setUploadMsg(data.detail || "Upload failed");
    }
  };
  const handleReset = async () => { await fetch(`${API_BASE}/reset`, { method: "POST" }); fetchDashboard(); };
  const handleAsk = async (customQ?: string) => {
    const q = customQ ?? question;
    if (!q.trim()) return;
    if (customQ) setQuestion(customQ);
    setQaLoading(true);
    try {
      const res = await fetch(`${API_BASE}/qa`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: q }) });
      setQaAnswer(await res.json());
    } finally { setQaLoading(false); }
  };
  return (
    <div className="space-y-6 p-4">
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2"><Wind className="w-5 h-5 text-teal-600" /> Odour & Air Quality Management</h2>
          <p className="text-sm text-slate-500">Live H₂S, NH₃ & VOC e-Nose telemetry correlated with mortuary & housekeeping logs</p>
        </div>
        <div className="flex gap-2">
          <button onClick={handleSimulate} className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold flex items-center gap-1.5"><Flame className="w-4 h-4" /> Simulate Mortuary Spike</button>
          <button onClick={handleReset} className="px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium flex items-center gap-1.5"><RotateCcw className="w-3.5 h-3.5" /> Reset</button>
        </div>
      </div>
      {/* Drag & Drop or Local CSV File Selector */}
      <div
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const f = e.dataTransfer.files?.[0];
          if (f) uploadCsvFile(f);
        }}
        className={`border-2 border-dashed rounded-xl p-4 text-center transition ${
          dragOver ? "border-teal-500 bg-teal-50" : "border-slate-300 bg-slate-50/70 hover:border-teal-400"
        }`}
      >
        <label className="cursor-pointer flex flex-col sm:flex-row items-center justify-center gap-2 text-xs text-slate-700">
          <UploadCloud className="w-5 h-5 text-teal-600" />
          <span>
            <strong>Drag & drop a sensor CSV file here</strong> or{" "}
            <span className="text-teal-700 underline font-semibold">browse from your computer</span>
          </span>
          <input
            type="file"
            accept=".csv"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) uploadCsvFile(f);
            }}
            className="hidden"
          />
        </label>
        {uploadMsg && <div className="mt-1.5 text-xs font-semibold text-teal-700">{uploadMsg}</div>}
      </div>

      <div className="bg-teal-50/70 border border-teal-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
        <div className="flex items-start gap-2"><Info className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" /><div><span className="font-bold text-teal-950">H₂S (Hydrogen Sulfide):</span> <span className="text-teal-800">Detects tissue decay or mortuary chiller lag. Alert: <strong>&gt; 0.50 ppm</strong>.</span></div></div>
        <div className="flex items-start gap-2"><Info className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" /><div><span className="font-bold text-teal-950">NH₃ (Ammonia):</span> <span className="text-teal-800">Signals sanitation or biological waste buildup. Alert: <strong>&gt; 5.0 ppm</strong>.</span></div></div>
        <div className="flex items-start gap-2"><Info className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" /><div><span className="font-bold text-teal-950">VOCs (Organic Fumes):</span> <span className="text-teal-800">Tracks chemical spills or ruptured bio-bags. Alert: <strong>&gt; 500 ppb</strong>.</span></div></div>
      </div>
      {dashboard && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {dashboard.zone_cards.map((z: any) => {
              const isAlert = z.odour_status === "ODOUR_ALERT";
              return (
                <div key={z.equipment_id} className={`rounded-xl border p-4 shadow-sm bg-white ${isAlert ? "border-red-300 ring-1 ring-red-200" : "border-slate-200"}`}>
                  <div className="flex items-center justify-between mb-3">
                    <div><div className="font-semibold text-slate-900 text-sm">{z.equipment_id}</div><div className="text-xs text-slate-500">{z.zone}</div></div>
                    <span className={`px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1 ${isAlert ? "bg-red-100 text-red-700" : "bg-emerald-100 text-emerald-700"}`}>
                      {isAlert ? <AlertTriangle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />} {z.odour_status}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-center bg-slate-50 rounded-lg p-2.5 mb-3">
                    <div><div className="text-[11px] text-slate-500">H₂S (Decay)</div><div className={`text-sm font-bold ${z.h2s_ppm > 0.5 ? "text-red-600" : "text-slate-800"}`}>{z.h2s_ppm} ppm</div></div>
                    <div><div className="text-[11px] text-slate-500">NH₃ (Waste)</div><div className={`text-sm font-bold ${z.nh3_ppm > 5.0 ? "text-red-600" : "text-slate-800"}`}>{z.nh3_ppm} ppm</div></div>
                    <div><div className="text-[11px] text-slate-500">VOC (Fumes)</div><div className={`text-sm font-bold ${z.voc_ppb > 500 ? "text-red-600" : "text-slate-800"}`}>{z.voc_ppb} ppb</div></div>
                    <div><div className="text-[11px] text-slate-500">Temp</div><div className="text-sm font-bold text-slate-800">{z.temperature_c}°C</div></div>
                  </div>
                  <div className="text-xs text-slate-700 bg-slate-100 rounded px-2.5 py-1.5"><span className="font-semibold">Action:</span> {z.recommended_action}</div>
                </div>
              );
            })}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
              <h3 className="text-sm font-semibold text-slate-900 mb-2">Cross-Source Root-Cause Analysis</h3>
              <div className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">{dashboard.ai_analysis}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-2.5">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5"><FileText className="w-4 h-4 text-slate-600" /> Linked Facility Logs</h3>
              {dashboard.matched_tickets.map((t: any) => (
                <div key={t.ticket_id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                  <div className="flex justify-between font-semibold text-slate-800"><span>{t.ticket_id} • {t.equipment_id}</span><span className="text-red-600">{t.priority}</span></div>
                  <p className="text-slate-600">{t.note}</p>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5"><Search className="w-4 h-4 text-teal-600" /> Ask Odour & Air Quality Assistant</h3>
        <div className="flex flex-wrap gap-1.5">
          {SAMPLE_QUESTIONS.map((sq, idx) => (
            <button key={idx} type="button" onClick={() => handleAsk(sq)} className="text-left text-xs bg-slate-100 hover:bg-teal-50 hover:text-teal-800 border border-slate-200 rounded-full px-3 py-1 transition flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-teal-600 shrink-0" /><span>{sq}</span>
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input type="text" value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") handleAsk(); }} placeholder="Ask any custom question about H2S, NH3, VOCs, trends, or zones..." className="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-sm" />
          <button disabled={qaLoading} onClick={() => handleAsk()} className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-lg text-sm font-medium disabled:opacity-50">{qaLoading ? "Analyzing..." : "Ask"}</button>
        </div>
        {qaAnswer && <div className="p-4 bg-teal-50/50 border border-teal-200 rounded-lg text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">{qaAnswer.answer}</div>}
      </div>
    
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-6">
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-semibold text-slate-800 text-sm">Threshold Alert History</h3>
            <span className="text-xs text-slate-500">H₂S &gt; 0.50 • NH₃ &gt; 5.0 • VOC &gt; 500</span>
          </div>
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {(dashboard?.alert_history ?? []).length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">No threshold breaches recorded.</p>
            ) : (
              (dashboard?.alert_history ?? []).map((al: any) => (
                <div key={al.id} className={`p-3 rounded-lg border text-xs ${al.severity === "CRITICAL" ? "bg-rose-50/70 border-rose-200" : "bg-amber-50/70 border-amber-200"}`}>
                  <div className="flex items-center justify-between font-semibold">
                    <span className={al.severity === "CRITICAL" ? "text-rose-700" : "text-amber-700"}>{al.severity} • {al.equipment_id}</span>
                    <span className="text-slate-500 font-normal">{al.timestamp}</span>
                  </div>
                  <p className="text-slate-700 mt-1">{al.message}</p>
                </div>
              ))
            )}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-semibold text-slate-800 text-sm">Recent Odour Telemetry Readings</h3>
            <span className="text-xs text-slate-500">Latest 15 intervals</span>
          </div>
          <div className="overflow-x-auto max-h-72">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-1.5 pr-2">Zone / Sensor</th>
                  <th className="py-1.5 px-2">H₂S / NH₃ / VOC</th>
                  <th className="py-1.5 pl-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(dashboard?.recent_readings ?? []).map((row: any, idx: number) => (
                  <tr key={idx} className="hover:bg-slate-50">
                    <td className="py-1.5 pr-2 font-medium text-slate-700">{row.equipment_id}<div className="text-[10px] text-slate-400">{row.timestamp}</div></td>
                    <td className="py-1.5 px-2 text-slate-600">{row.h2s_ppm} ppm • {row.nh3_ppm} ppm • {row.voc_ppb} ppb</td>
                    <td className="py-1.5 pl-2 text-right"><span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${row.odour_status === "ODOUR_ALERT" ? "bg-rose-100 text-rose-700" : row.odour_status === "ELEVATED" ? "bg-amber-100 text-amber-700" : "bg-emerald-100 text-emerald-700"}`}>{row.odour_status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <h3 className="font-semibold text-slate-800 text-sm">Odour Alert Queue ({(dashboard?.alert_history ?? []).filter((a: any) => !a.resolved).length} open / {(dashboard?.alert_history ?? []).length} total)</h3>
            <span className="text-[11px] text-slate-400">Open alerts first</span>
          </div>
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {(dashboard?.alert_history ?? []).filter((a: any) => !a.resolved).length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">All odour alerts acknowledged or resolved.</p>
            ) : (
              (dashboard?.alert_history ?? []).filter((a: any) => !a.resolved).slice(0, 6).map((al: any) => (
                <div key={al.id} className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs">
                  <div>
                    <div className="font-semibold text-slate-800">{al.equipment_id} • {al.severity}</div>
                    <div className="text-slate-600 text-[11px]">{al.message}</div>
                  </div>
                  <div className="flex gap-1.5 shrink-0">
                    <button onClick={() => handleAlertAction(al.id, "approve")} className="px-2 py-1 rounded bg-emerald-600 text-white text-[11px] hover:bg-emerald-700">Approve</button>
                    <button onClick={() => handleAlertAction(al.id, "dismiss")} className="px-2 py-1 rounded bg-slate-200 text-slate-700 text-[11px] hover:bg-slate-300">Dismiss</button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
          <h3 className="font-semibold text-slate-800 text-sm mb-1">Daily Air Quality Digest</h3>
          <p className="text-xs text-slate-500 mb-3">Telemetry &amp; escalation summary across monitored hospital zones</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200"><div className="text-lg font-bold text-slate-800">{dashboard?.digest?.readings_received ?? 0}</div><div className="text-[11px] text-slate-500">Readings Received</div></div>
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200"><div className="text-lg font-bold text-rose-700">{dashboard?.digest?.alerts_raised ?? 0}</div><div className="text-[11px] text-rose-600">Alerts Raised</div></div>
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200"><div className="text-lg font-bold text-emerald-700">{dashboard?.digest?.resolved_count ?? 0}</div><div className="text-[11px] text-emerald-600">Approved / Dismissed</div></div>
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200"><div className="text-lg font-bold text-amber-700">{dashboard?.digest?.open_count ?? 0}</div><div className="text-[11px] text-amber-600">Still Open</div></div>
          </div>
        </div>
      </div>

</div>
  );
};
