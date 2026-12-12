import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertTriangle,
  Check,
  Copy,
  Database,
  Expand,
  Maximize2,
  Minimize2,
  Minus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { apiGetJson, apiPostJson, apiRequest } from "../api/client";
import type { UserRole } from "../types/platform";
import { AiOrb, type AiOrbState } from "./MotionPrimitives";
import {
  AssistantMarkdown,
  StructuredOperationsReport,
  type StructuredSummaryData,
} from "./AssistantMarkdown";
import { playNotify } from "../utils/soundEffects";

type WindowMode = "floating" | "expanded" | "fullscreen";

interface ChatMessage {
  id: string;
  sender: "user" | "assistant";
  text: string;
  promptForRegenerate?: string;
  structured_summary?: StructuredSummaryData | null;
  timestamp: string;
  sources?: string[];
  tools_executed?: string[];
  llm_used?: boolean;
  llm_status?: string;
  emergency_alert?: boolean;
  error?: boolean;
}

interface TelemetrySnapshot {
  assistant_status: string;
  database_connectivity: string;
  authenticated_role: string;
  last_data_sync_ist: string;
  llm_provider: {
    provider: string;
    model: string;
    configured: boolean;
    connectivity: string;
    last_error?: string | null;
  };
}

interface AiAssistantDrawerProps {
  role: UserRole;
  userName: string;
  onNavigate?: (tab: string) => void;
}

function statusDotClass(state: string): string {
  const s = (state || "Unknown").toLowerCase();
  if (s === "operational") return "bg-emerald-400";
  if (s === "degraded") return "bg-amber-400";
  if (s === "offline") return "bg-red-400";
  return "bg-slate-400";
}

function statusBadgeClass(state: string): string {
  const s = (state || "Unknown").toLowerCase();
  if (s === "operational") return "bg-emerald-500/15 text-emerald-100 border-emerald-400/30";
  if (s === "degraded") return "bg-amber-500/15 text-amber-100 border-amber-400/30";
  if (s === "offline") return "bg-red-500/15 text-red-100 border-red-400/30";
  return "bg-slate-500/20 text-slate-200 border-slate-400/30";
}

export const AiAssistantDrawer: React.FC<AiAssistantDrawerProps> = ({
  role,
  userName,
}) => {
  const prefersReduced = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [windowMode, setWindowMode] = useState<WindowMode>("floating");
  const [prevModeBeforeMinimize, setPrevModeBeforeMinimize] = useState<WindowMode>("floating");

  const [input, setInput] = useState("");
  const [orbState, setOrbState] = useState<AiOrbState>("idle");
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [lastFailedQuery, setLastFailedQuery] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      sender: "assistant",
      text: `Hello **${userName}** (${role}). I am connected to the HOSPIQ backend for role-scoped operational queries, live database counts, and system telemetry.`,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      sources: ["Authenticated session"],
    },
  ]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const savedScrollTopRef = useRef<number>(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const loadTelemetry = useCallback(async () => {
    try {
      const data = await apiGetJson<{
        telemetry: TelemetrySnapshot;
        suggested_questions: string[];
        history: Array<{
          sender: "user" | "assistant";
          text: string;
          tools_used?: string[];
          sources?: string[];
        }>;
      }>("/assistant/telemetry");
      setTelemetry(data.telemetry);
      setSuggestions(data.suggested_questions || []);
      if (data.history && data.history.length > 0) {
        setMessages((prev) => {
          const welcome = prev[0];
          const restored: ChatMessage[] = data.history.map((h, idx) => ({
            id: `hist-${idx}`,
            sender: h.sender,
            text: h.text,
            timestamp: "Session",
            tools_executed: h.tools_used,
            sources: h.sources,
          }));
          return [welcome, ...restored];
        });
      }
    } catch {
      // Keep telemetry null (Unknown) rather than fabricating Operational
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadTelemetry();
    }
  }, [open, loadTelemetry]);

  // Lock body scroll in fullscreen mode
  useEffect(() => {
    if (open && windowMode === "fullscreen") {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }
  }, [open, windowMode]);

  // Preserve scroll position when switching between floating / expanded / fullscreen
  const switchWindowMode = (next: WindowMode) => {
    if (scrollRef.current) {
      savedScrollTopRef.current = scrollRef.current.scrollTop;
    }
    setWindowMode(next);
    requestAnimationFrame(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = savedScrollTopRef.current;
      }
    });
  };

  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: prefersReduced ? "auto" : "smooth",
      });
    }
  }, [messages.length, orbState, prefersReduced]);

  // Auto-resize multiline textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [input]);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleClearHistory = async () => {
    try {
      await apiRequest("/assistant/history", { method: "DELETE" });
      setMessages([
        {
          id: `welcome-${Date.now()}`,
          sender: "assistant",
          text: `Conversation cleared for **${userName}** (${role}). Ready for a new query.`,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          sources: ["Session reset"],
        },
      ]);
      setLastFailedQuery(null);
    } catch {
      // Ignore clear error
    }
  };

  const handleAsk = async (questionText: string, preserveInputOnFail = false) => {
    const q = questionText.trim();
    if (!q || orbState === "thinking") return;

    const previousInput = input;
    setInput("");
    setLastFailedQuery(null);
    setMessages((prev) => [
      ...prev,
      {
        id: `u-${Date.now()}`,
        sender: "user",
        text: q,
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      },
    ]);
    setOrbState("thinking");

    try {
      const res = await apiPostJson<{
        request_id: string;
        reply: string;
        structured_summary?: StructuredSummaryData | null;
        llm_used: boolean;
        llm_status: string;
        tools_executed: string[];
        sources: string[];
        last_updated_ist: string;
        emergency_alert: boolean;
      }>("/assistant/chat", { message: q, session_id: "default" });

      setOrbState("speaking");
      playNotify();
      setMessages((prev) => [
        ...prev,
        {
          id: res.request_id || `a-${Date.now()}`,
          sender: "assistant",
          text: res.reply,
          promptForRegenerate: q,
          structured_summary: res.structured_summary || null,
          timestamp:
            res.last_updated_ist ||
            new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          sources: res.sources,
          tools_executed: res.tools_executed,
          llm_used: res.llm_used,
          llm_status: res.llm_status,
          emergency_alert: res.emergency_alert,
        },
      ]);
      void loadTelemetry();
    } catch (err) {
      setLastFailedQuery(q);
      if (preserveInputOnFail) {
        setInput(previousInput);
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          sender: "assistant",
          text: `Assistant request failed: ${err instanceof Error ? err.message : "Backend unreachable"}.`,
          promptForRegenerate: q,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          error: true,
        },
      ]);
    } finally {
      setTimeout(() => setOrbState("idle"), 700);
    }
  };

  const handleMinimize = () => {
    setPrevModeBeforeMinimize(windowMode);
    setOpen(false);
  };

  const handleRestoreFromLauncher = () => {
    setWindowMode(prevModeBeforeMinimize);
    setOpen(true);
  };

  const containerLayoutClass =
    windowMode === "fullscreen"
      ? "fixed inset-0 w-screen h-dvh rounded-none border-0"
      : windowMode === "expanded"
        ? "fixed inset-0 m-auto w-[84vw] h-[84dvh] max-w-[1220px] min-w-[320px] rounded-2xl border border-[#D8E3F2]"
        : "fixed bottom-5 right-5 w-[410px] h-[560px] max-w-[calc(100vw-1.5rem)] max-h-[calc(100dvh-2rem)] rounded-2xl border border-[#D8E3F2]";

  return (
    <>
      {/* Minimized Floating Launcher */}
      {!open && (
        <motion.button
          type="button"
          onClick={handleRestoreFromLauncher}
          whileHover={prefersReduced ? undefined : { scale: 1.02 }}
          whileTap={prefersReduced ? undefined : { scale: 0.98 }}
          aria-label="Open HOSPIQ AI Operations Assistant"
          className="fixed bottom-5 right-5 z-40 flex items-center gap-2.5 rounded-full bg-[#0F1F38] text-white pl-2 pr-4 py-2 shadow-lg border border-blue-400/30 hover:bg-[#142B4D] transition-colors"
        >
          <AiOrb state="idle" size="sm" />
          <div className="text-left">
            <div className="text-xs font-semibold tracking-wide">HOSPIQ AI Assistant</div>
            <div className="text-[10px] text-blue-200/80">Operations Workspace</div>
          </div>
        </motion.button>
      )}

      {/* Backdrop for Expanded Mode */}
      <AnimatePresence>
        {open && windowMode === "expanded" && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => switchWindowMode("floating")}
            className="fixed inset-0 z-40 bg-[#0F1F38]/35 backdrop-blur-[1px]"
          />
        )}
      </AnimatePresence>

      {/* Main Assistant Workspace */}
      <AnimatePresence>
        {open && (
          <motion.section
            role="dialog"
            aria-label="HOSPIQ AI Operations Assistant"
            initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className={`${containerLayoutClass} z-50 flex flex-col bg-white shadow-2xl overflow-hidden`}
          >
            {/* Fixed Premium Header */}
            <header className="shrink-0 px-4 py-3 bg-[#0F1F38] text-white border-b border-blue-900/50">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <AiOrb state={orbState} size="sm" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold tracking-tight truncate">
                        HOSPIQ AI Assistant
                      </h2>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-500/25 text-blue-100 border border-blue-400/30">
                        {role}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 mt-1 text-[10px]">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${statusBadgeClass(
                          telemetry?.llm_provider?.connectivity || "Unknown"
                        )}`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${statusDotClass(
                            telemetry?.llm_provider?.connectivity || "Unknown"
                          )}`}
                        />
                        Gemini ({telemetry?.llm_provider?.model || "unverified"}):{" "}
                        {telemetry?.llm_provider?.connectivity || "Unknown"}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${statusBadgeClass(
                          telemetry?.database_connectivity || "Unknown"
                        )}`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${statusDotClass(
                            telemetry?.database_connectivity || "Unknown"
                          )}`}
                        />
                        DB: {telemetry?.database_connectivity || "Unknown"}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Window & Session Controls */}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void loadTelemetry()}
                    aria-label="Refresh telemetry"
                    title="Refresh telemetry"
                    className="p-1.5 rounded-lg text-blue-200 hover:text-white hover:bg-white/10 transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleClearHistory()}
                    aria-label="New conversation"
                    title="New / Clear conversation"
                    className="p-1.5 rounded-lg text-blue-200 hover:text-white hover:bg-white/10 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleMinimize}
                    aria-label="Minimize assistant"
                    title="Minimize"
                    className="p-1.5 rounded-lg text-blue-200 hover:text-white hover:bg-white/10 transition-colors"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      switchWindowMode(windowMode === "expanded" ? "floating" : "expanded")
                    }
                    aria-label={windowMode === "expanded" ? "Restore floating size" : "Expand workspace"}
                    title={windowMode === "expanded" ? "Restore compact panel" : "Expand workspace (84%)"}
                    className="hidden sm:inline-flex p-1.5 rounded-lg text-blue-200 hover:text-white hover:bg-white/10 transition-colors"
                  >
                    {windowMode === "expanded" ? (
                      <Minimize2 className="w-3.5 h-3.5" />
                    ) : (
                      <Maximize2 className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      switchWindowMode(windowMode === "fullscreen" ? "floating" : "fullscreen")
                    }
                    aria-label={windowMode === "fullscreen" ? "Exit full screen" : "Full screen"}
                    title={windowMode === "fullscreen" ? "Exit full screen" : "Full-screen workspace"}
                    className="p-1.5 rounded-lg text-blue-200 hover:text-white hover:bg-white/10 transition-colors"
                  >
                    {windowMode === "fullscreen" ? (
                      <Minimize2 className="w-3.5 h-3.5 text-cyan-300" />
                    ) : (
                      <Expand className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    aria-label="Close assistant"
                    title="Close"
                    className="p-1.5 rounded-lg text-blue-200 hover:text-white hover:bg-white/10 transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </header>

            {/* Scrollable Conversation Area */}
            <div
              ref={scrollRef}
              className="flex-1 overflow-y-auto bg-[#F7F9FC] px-4 py-4 space-y-4 overflow-x-hidden"
            >
              <div
                className={
                  windowMode === "floating" ? "space-y-4" : "max-w-4xl mx-auto space-y-4"
                }
              >
                {messages.map((m) => (
                  <motion.div
                    key={m.id}
                    initial={prefersReduced ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.16 }}
                    className={`flex ${m.sender === "user" ? "justify-end" : "justify-start"}`}
                  >
                    {m.sender === "user" ? (
                      <div className="max-w-[82%] rounded-xl rounded-br-sm bg-[#2563EB] text-white px-4 py-2.5 shadow-sm">
                        <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words">
                          {m.text}
                        </p>
                        <div className="mt-1 text-right text-[10px] text-blue-100/80">
                          {m.timestamp}
                        </div>
                      </div>
                    ) : (
                      <article
                        className={`w-full max-w-[95%] rounded-xl px-4 py-3 shadow-sm border ${
                          m.emergency_alert
                            ? "bg-red-50/70 border-red-300"
                            : m.error
                              ? "bg-amber-50/70 border-amber-300"
                              : "bg-white border-[#D8E3F2]"
                        }`}
                      >
                        {/* Assistant Header Row */}
                        <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-[#D8E3F2]/70">
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#0F1F38]">
                            {m.emergency_alert ? (
                              <AlertTriangle className="w-3.5 h-3.5 text-red-600" />
                            ) : (
                              <ShieldCheck className="w-3.5 h-3.5 text-[#2563EB]" />
                            )}
                            <span>HOSPIQ AI</span>
                            {m.llm_status === "unavailable" && (
                              <span className="rounded bg-amber-100 text-amber-800 px-1.5 py-0.5 text-[9px] font-bold">
                                Backend Fallback
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            {m.promptForRegenerate && (
                              <button
                                type="button"
                                onClick={() => void handleAsk(m.promptForRegenerate!)}
                                disabled={orbState === "thinking"}
                                aria-label="Regenerate response"
                                title="Regenerate response"
                                className="p-1 rounded text-slate-400 hover:text-[#2563EB] hover:bg-[#EFF6FF] transition-colors disabled:opacity-40"
                              >
                                <RotateCcw className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleCopy(m.id, m.text)}
                              aria-label="Copy response"
                              title="Copy response"
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-slate-500 hover:text-[#2563EB] hover:bg-[#EFF6FF] transition-colors"
                            >
                              {copiedId === m.id ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-600" />
                                  <span className="text-emerald-700">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>

                        {/* Sanitized Markdown Body */}
                        <AssistantMarkdown content={m.text} />

                        {/* Structured Operational Report Card when available */}
                        {m.structured_summary && (
                          <StructuredOperationsReport data={m.structured_summary} />
                        )}

                        {/* Executed Tools & Source Footer */}
                        {((m.tools_executed && m.tools_executed.length > 0) ||
                          (m.sources && m.sources.length > 0)) && (
                          <div className="mt-3 pt-2 border-t border-[#D8E3F2]/70 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#64748B]">
                            <div className="flex flex-wrap gap-1">
                              {(m.tools_executed || []).map((t) => (
                                <span
                                  key={t}
                                  className="inline-flex items-center gap-1 rounded bg-[#EFF6FF] border border-[#D8E3F2] px-1.5 py-0.5 text-[9px] font-mono text-[#1E40AF]"
                                >
                                  <Wrench className="w-2.5 h-2.5" /> {t}
                                </span>
                              ))}
                            </div>
                            <div className="flex items-center gap-2">
                              {m.sources && m.sources.length > 0 && (
                                <span className="inline-flex items-center gap-1 truncate max-w-[260px]">
                                  <Database className="w-2.5 h-2.5 shrink-0 text-[#2563EB]" />
                                  {m.sources[0]}
                                </span>
                              )}
                              <span>• {m.timestamp}</span>
                            </div>
                          </div>
                        )}
                      </article>
                    )}
                  </motion.div>
                ))}

                {orbState === "thinking" && (
                  <div className="flex justify-start">
                    <div className="rounded-xl bg-white border border-[#D8E3F2] px-4 py-2.5 text-xs text-[#475569] flex items-center gap-2.5 shadow-sm">
                      <span className="flex gap-1">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#2563EB] animate-bounce" />
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-[#2563EB] animate-bounce"
                          style={{ animationDelay: "120ms" }}
                        />
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-[#2563EB] animate-bounce"
                          style={{ animationDelay: "240ms" }}
                        />
                      </span>
                      <span>Querying authorized HOSPIQ records...</span>
                    </div>
                  </div>
                )}

                {lastFailedQuery && (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={() => void handleAsk(lastFailedQuery)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Retry last query
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Horizontally Scrollable Suggested Questions + Multiline Composer */}
            <footer className="shrink-0 bg-white border-t border-[#D8E3F2] px-3.5 py-2.5 space-y-2">
              <div
                className={
                  windowMode === "floating" ? "space-y-2" : "max-w-4xl mx-auto space-y-2"
                }
              >
                {suggestions.length > 0 && (
                  <div
                    className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar"
                    aria-label="Suggested operational questions"
                  >
                    {suggestions.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        disabled={orbState === "thinking"}
                        onClick={() => void handleAsk(prompt)}
                        className="shrink-0 text-[11px] px-2.5 py-1 rounded-full bg-[#EFF6FF] text-[#1E40AF] border border-[#D8E3F2] hover:bg-[#DBEAFE] transition-colors disabled:opacity-50"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleAsk(input, true);
                  }}
                  className="flex items-end gap-2 rounded-xl border border-[#D8E3F2] bg-[#F7F9FC] px-3 py-2 focus-within:border-[#2563EB] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#2563EB]/15 transition-all"
                >
                  <textarea
                    ref={textareaRef}
                    rows={1}
                    value={input}
                    disabled={orbState === "thinking"}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleAsk(input, true);
                      }
                    }}
                    placeholder="Ask about appointments, triage queue, sensor alerts, or system health... (Shift+Enter for newline)"
                    aria-label="Message HOSPIQ AI Assistant"
                    className="flex-1 resize-none bg-transparent text-xs text-[#172B4D] placeholder:text-slate-400 focus:outline-none max-h-[140px] leading-relaxed disabled:opacity-60"
                  />
                  <button
                    type="submit"
                    disabled={!input.trim() || orbState === "thinking"}
                    aria-label="Send message"
                    className="shrink-0 p-2 rounded-lg bg-[#2563EB] text-white hover:bg-[#1E40AF] disabled:opacity-45 transition-colors"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </form>
              </div>
            </footer>
          </motion.section>
        )}
      </AnimatePresence>
    </>
  );
};
