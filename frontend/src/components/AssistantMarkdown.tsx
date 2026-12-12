import React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AlertTriangle, CheckCircle2, Cpu, Database } from "lucide-react";

function safeUrlTransform(url: string): string {
  const trimmed = (url || "").trim();
  if (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("/")
  ) {
    return trimmed;
  }
  return "";
}

export const AssistantMarkdown: React.FC<{ content: string }> = ({ content }) => {
  return (
    <div className="prose prose-sm max-w-none text-[#172B4D] leading-relaxed break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={safeUrlTransform}
        components={{
          h1: ({ children }) => (
            <h1 className="text-base font-bold text-[#0F1F38] mt-3 mb-1.5 pb-1 border-b border-[#D8E3F2]">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="text-sm font-bold text-[#0F1F38] mt-3 mb-1.5">{children}</h2>
          ),
          h3: ({ children }) => (
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#1E40AF] mt-2.5 mb-1">
              {children}
            </h3>
          ),
          p: ({ children }) => <p className="my-1.5 text-[13px] leading-relaxed">{children}</p>,
          strong: ({ children }) => (
            <strong className="font-semibold text-[#0F1F38]">{children}</strong>
          ),
          em: ({ children }) => <em className="italic text-[#334155]">{children}</em>,
          ul: ({ children }) => (
            <ul className="my-1.5 ml-4 list-disc space-y-1 text-[13px]">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="my-1.5 ml-4 list-decimal space-y-1 text-[13px]">{children}</ol>
          ),
          li: ({ children }) => <li className="leading-relaxed pl-0.5">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-2 border-l-3 border-[#2563EB] bg-[#F5F8FF] pl-3 py-1.5 pr-2 rounded-r text-xs text-[#1E40AF]">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-3 border-[#D8E3F2]" />,
          a: ({ href, children }) =>
            href ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#2563EB] underline hover:text-[#1E40AF]"
              >
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
          code: ({ className, children }) => {
            const isBlock = Boolean(className);
            if (isBlock) {
              return (
                <pre className="my-2 overflow-x-auto rounded-lg bg-[#0F1F38] text-slate-100 p-3 text-xs font-mono">
                  <code>{children}</code>
                </pre>
              );
            }
            return (
              <code className="rounded bg-[#EFF6FF] border border-[#D8E3F2] px-1 py-0.5 text-[11px] font-mono text-[#1E40AF]">
                {children}
              </code>
            );
          },
          table: ({ children }) => (
            <div className="my-2.5 overflow-x-auto rounded-lg border border-[#D8E3F2]">
              <table className="w-full text-left text-xs border-collapse">{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-[#F5F8FF] border-b border-[#D8E3F2] text-[11px] font-semibold uppercase text-[#475569]">
              {children}
            </thead>
          ),
          tbody: ({ children }) => <tbody className="divide-y divide-[#D8E3F2]">{children}</tbody>,
          tr: ({ children }) => <tr className="hover:bg-[#F7F9FC]">{children}</tr>,
          th: ({ children }) => <th className="px-3 py-2">{children}</th>,
          td: ({ children }) => <td className="px-3 py-2 text-[#172B4D]">{children}</td>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};

export interface StructuredSummaryData {
  as_of_ist?: string;
  kpis?: {
    total_patients?: number;
    todays_appointments_ist?: number;
    active_staff?: number;
    pending_triage_verifications?: number;
    critical_pending_triage?: number;
    unacknowledged_sensor_alerts?: number;
    low_stock_inventory_items?: number;
  };
  appointments?: {
    total_count: number;
    status_breakdown: Record<string, number>;
    department_breakdown: Record<string, number>;
    scope: string;
  };
  triage?: {
    total_count: number;
    priority_breakdown: Record<string, number>;
    verification_breakdown: Record<string, number>;
  };
  system_health?: {
    assistant_status?: string;
    database_connectivity?: string;
    llm_connectivity?: string;
    llm_model?: string;
    models?: Array<{ name: string; status: string; available: boolean }>;
  };
}

export const StructuredOperationsReport: React.FC<{ data: StructuredSummaryData }> = ({
  data,
}) => {
  const k = data.kpis;
  const ap = data.appointments;
  const tr = data.triage;
  const sh = data.system_health;

  const hasAlerts =
    (k?.unacknowledged_sensor_alerts ?? 0) > 0 ||
    (k?.low_stock_inventory_items ?? 0) > 0 ||
    (k?.critical_pending_triage ?? 0) > 0;

  return (
    <div className="mt-3 rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] p-3.5 space-y-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D8E3F2] pb-2">
        <span className="font-bold text-[#0F1F38] text-xs">HOSPIQ Daily Operations Snapshot</span>
        {data.as_of_ist && (
          <span className="text-[10px] font-mono text-[#64748B]">As of {data.as_of_ist}</span>
        )}
      </div>

      {k && (
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] mb-1.5">
            Operational Overview
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
            {[
              { label: "Total Patients", val: k.total_patients },
              { label: "Active Staff", val: k.active_staff },
              { label: "Today's Appts", val: k.todays_appointments_ist },
              { label: "Pending Triage", val: k.pending_triage_verifications },
              { label: "Sensor Alerts", val: k.unacknowledged_sensor_alerts },
            ]
              .filter((item) => item.val !== undefined && item.val !== null)
              .map((item) => (
                <div
                  key={item.label}
                  className="rounded-lg bg-white border border-[#D8E3F2] px-2.5 py-2"
                >
                  <div className="text-[10px] text-[#64748B] truncate">{item.label}</div>
                  <div className="text-base font-bold text-[#0F1F38] mt-0.5">{item.val}</div>
                </div>
              ))}
          </div>
        </div>
      )}

      {ap && ap.total_count > 0 && (
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] mb-1.5">
            Appointment Breakdown ({ap.total_count} total)
          </div>
          <div className="overflow-x-auto rounded-lg border border-[#D8E3F2] bg-white">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-[#F5F8FF] border-b border-[#D8E3F2] text-[#475569]">
                <tr>
                  <th className="px-2.5 py-1.5">Category</th>
                  <th className="px-2.5 py-1.5">Breakdown</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D8E3F2]">
                <tr>
                  <td className="px-2.5 py-1.5 font-semibold text-[#172B4D]">By Status</td>
                  <td className="px-2.5 py-1.5">
                    {Object.entries(ap.status_breakdown)
                      .map(([key, val]) => `${key}: ${val}`)
                      .join(" • ")}
                  </td>
                </tr>
                {Object.keys(ap.department_breakdown).length > 0 && (
                  <tr>
                    <td className="px-2.5 py-1.5 font-semibold text-[#172B4D]">By Department</td>
                    <td className="px-2.5 py-1.5">
                      {Object.entries(ap.department_breakdown)
                        .map(([key, val]) => `${key}: ${val}`)
                        .join(" • ")}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tr && tr.total_count > 0 && (
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] mb-1.5">
            Clinical Triage ({tr.total_count} records)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(tr.priority_breakdown).map(([pri, count]) => (
              <span
                key={pri}
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold border ${
                  pri === "RED"
                    ? "bg-red-50 text-red-700 border-red-200"
                    : pri === "YELLOW"
                      ? "bg-amber-50 text-amber-800 border-amber-200"
                      : "bg-emerald-50 text-emerald-700 border-emerald-200"
                }`}
              >
                {pri}: {count}
              </span>
            ))}
          </div>
        </div>
      )}

      {sh && (
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#D8E3F2]">
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#475569]">
            <Database className="w-3 h-3 text-[#2563EB]" /> DB: {sh.database_connectivity}
          </span>
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#475569]">
            <Cpu className="w-3 h-3 text-[#2563EB]" /> LLM ({sh.llm_model || "gemini"}):{" "}
            {sh.llm_connectivity}
          </span>
          {sh.models &&
            sh.models.filter((m) => m.available).length > 0 && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                <CheckCircle2 className="w-3 h-3" />{" "}
                {sh.models.filter((m) => m.available).length}/{sh.models.length} ML models ready
              </span>
            )}
        </div>
      )}

      {hasAlerts && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 flex items-start gap-2">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <strong>Attention Required:</strong>{" "}
            {[
              (k?.unacknowledged_sensor_alerts ?? 0) > 0
                ? `${k?.unacknowledged_sensor_alerts} unacknowledged sensor alert(s)`
                : null,
              (k?.low_stock_inventory_items ?? 0) > 0
                ? `${k?.low_stock_inventory_items} low-stock inventory item(s)`
                : null,
              (k?.critical_pending_triage ?? 0) > 0
                ? `${k?.critical_pending_triage} critical pending triage case(s)`
                : null,
            ]
              .filter(Boolean)
              .join(" • ")}
          </div>
        </div>
      )}
    </div>
  );
};
