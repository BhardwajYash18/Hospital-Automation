import React, { useEffect, useState } from "react";
import { Wind, AlertTriangle, CheckCircle2, Flame, Search, RotateCcw, FileText } from "lucide-react";

const API_BASE = "http://127.0.0.1:8000/api/v1/odour";

export const OdourManagementDashboard: React.FC = () => {
  const [dashboard, setDashboard] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [question, setQuestion] = useState(
    "Which zone exceeded H2S or NH3 odour thresholds and what maintenance ticket explains it?"
  );
  const [qaAnswer, setQaAnswer] = useState<any>(null);
  const [qaLoading, setQaLoading] = useState(false);

  const fetchDashboard = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/dashboard`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      setDashboard(data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboard();
  }, []);

  const handleSimulate = async () => {
    await fetch(`${API_BASE}/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ equipment_id: "Mortuary_ColdRoom_01" }),
    });
    fetchDashboard();
  };

  const handleReset = async () => {
    await fetch(`${API_BASE}/reset`, { method: "POST" });
    fetchDashboard();
  };

  const handleAsk = async () => {
    if (!question.trim()) return;
    setQaLoading(true);
    try {
      const res = await fetch(`${API_BASE}/qa`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
      });
      setQaAnswer(await res.json());
    } finally {
      setQaLoading(false);
    }
  };

  return (
    <div className="space-y-6 p-4">
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <Wind className="w-5 h-5 text-teal-600" />
            Odour & Air Quality Management (Mortuary, BioWaste & Wards)
          </h2>
          <p className="text-sm text-slate-500">
            Real-time H₂S, NH₃ & VOC e-Nose telemetry correlated with housekeeping & mortuary logs
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handleSimulate}
            className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm"
          >
            <Flame className="w-4 h-4" /> Simulate Mortuary Odour Spike
          </button>
          <button
            onClick={handleReset}
            className="px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset
          </button>
        </div>
      </div>

      {loading && !dashboard ? (
        <div className="text-sm text-slate-500">Loading odour sensor telemetry...</div>
      ) : (
        dashboard && (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {dashboard.zone_cards.map((z: any) => {
                const isAlert = z.odour_status === "ODOUR_ALERT";
                const isElevated = z.odour_status === "ELEVATED";
                return (
                  <div
                    key={z.equipment_id}
                    className={`rounded-xl border p-4 shadow-sm bg-white ${
                      isAlert
                        ? "border-red-300 ring-1 ring-red-200"
                        : isElevated
                        ? "border-amber-300"
                        : "border-slate-200"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-3">
                      <div>
                        <div className="font-semibold text-slate-900 text-sm">{z.equipment_id}</div>
                        <div className="text-xs text-slate-500">{z.zone}</div>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1 ${
                          isAlert
                            ? "bg-red-100 text-red-700"
                            : isElevated
                            ? "bg-amber-100 text-amber-700"
                            : "bg-emerald-100 text-emerald-700"
                        }`}
                      >
                        {isAlert ? <AlertTriangle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                        {z.odour_status}
                      </span>
                    </div>

                    <div className="grid grid-cols-4 gap-2 text-center bg-slate-50 rounded-lg p-2.5 mb-3">
                      <div>
                        <div className="text-[11px] text-slate-500">H₂S (ppm)</div>
                        <div className={`text-sm font-bold ${z.h2s_ppm > 0.5 ? "text-red-600" : "text-slate-800"}`}>
                          {z.h2s_ppm}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">NH₃ (ppm)</div>
                        <div className={`text-sm font-bold ${z.nh3_ppm > 5.0 ? "text-red-600" : "text-slate-800"}`}>
                          {z.nh3_ppm}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">VOC (ppb)</div>
                        <div className={`text-sm font-bold ${z.voc_ppb > 500 ? "text-red-600" : "text-slate-800"}`}>
                          {z.voc_ppb}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Temp (°C)</div>
                        <div className="text-sm font-bold text-slate-800">{z.temperature_c}°</div>
                      </div>
                    </div>

                    <div className="text-xs text-slate-700 bg-slate-100 rounded px-2.5 py-1.5">
                      <span className="font-semibold">Automated Action:</span> {z.recommended_action}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
                <h3 className="text-sm font-semibold text-slate-900 mb-2">
                  Cross-Source Odour & Maintenance Root-Cause Analysis
                </h3>
                <div className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
                  {dashboard.ai_analysis}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-2.5">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <FileText className="w-4 h-4 text-slate-600" /> Linked Facility Logs
                </h3>
                {dashboard.matched_tickets.map((t: any) => (
                  <div key={t.ticket_id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                    <div className="flex justify-between font-semibold text-slate-800">
                      <span>{t.ticket_id} • {t.equipment_id}</span>
                      <span className="text-red-600">{t.priority}</span>
                    </div>
                    <p className="text-slate-600">{t.note}</p>
                  </div>
                ))}
              </div>
            </div>
          </>
        )
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
          <Search className="w-4 h-4 text-teal-600" /> Ask Odour & Air Quality Logs
        </h3>
        <div className="flex gap-2">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
          <button
            disabled={qaLoading}
            onClick={handleAsk}
            className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-lg text-sm font-medium disabled:opacity-50"
          >
            {qaLoading ? "Querying..." : "Ask"}
          </button>
        </div>
        {qaAnswer && (
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-800 whitespace-pre-wrap">
            {qaAnswer.answer}
          </div>
        )}
      </div>
    </div>
  );
};
