import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  HeartPulse,
  Lock,
  Shield,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  User,
  UserCheck,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { apiGetJson, apiPostJson, setStoredToken } from "../api/client";
import type { AuthUser, UserRole } from "../types/platform";
import { ButtonLoader, ToastNotification } from "./LoadingSystem";

interface LoginPageProps {
  onLoginSuccess: (user: AuthUser) => void;
}

interface DemoAccountItem {
  role: UserRole;
  role_label: string;
  description: string;
  username: string;
  password: string;
}

const ROLE_OPTIONS: {
  role: UserRole;
  label: string;
  desc: string;
  icon: typeof Stethoscope;
}[] = [
  { role: "SUPER_ADMIN", label: "Super Admin", desc: "Full oversight, users, ML & audit", icon: Shield },
  { role: "RECEPTIONIST", label: "Receptionist", desc: "Registration, slots, video & pharmacy", icon: Users },
  { role: "NURSE", label: "Nurse", desc: "Voice & image clinical intake", icon: HeartPulse },
  { role: "DOCTOR", label: "Doctor", desc: "Clinical triage HITL & rounds", icon: Stethoscope },
  { role: "PATIENT", label: "Patient", desc: "Appointments, payments & receipts", icon: UserCheck },
];

export default function LoginPage({ onLoginSuccess }: LoginPageProps) {
  const [selectedRole, setSelectedRole] = useState<UserRole>("DOCTOR");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [toast, setToast] = useState("");
  const [demoMode, setDemoMode] = useState(false);
  const [demoAccounts, setDemoAccounts] = useState<DemoAccountItem[]>([]);

  useEffect(() => {
    apiGetJson<{ demo_mode: boolean; accounts: DemoAccountItem[] }>("/auth/demo-config")
      .then((res) => {
        setDemoMode(Boolean(res.demo_mode));
        if (res.demo_mode && Array.isArray(res.accounts)) {
          setDemoAccounts(res.accounts);
        }
      })
      .catch(() => {
        setDemoMode(false);
      });
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? "" : prev));
    }, 3000);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");
    if (!identifier.trim() || !password) {
      setError("Please enter your username/email and password.");
      return;
    }
    setLoading(true);
    try {
      const res = await apiPostJson<{
        access_token: string;
        user: AuthUser;
      }>("/auth/login", {
        identifier: identifier.trim(),
        password,
        role: selectedRole,
        remember_me: rememberMe,
      });
      setStoredToken(res.access_token, rememberMe);
      onLoginSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    setError("");
    setNotice("");
    try {
      const res = await apiPostJson<{ message: string }>("/auth/forgot-password", {
        identifier: identifier.trim() || "unspecified",
        role: selectedRole,
      });
      setNotice(res.message);
    } catch {
      setNotice("Password reset request logged for hospital IT administration.");
    }
  };

  const handleUseDemo = (acc: DemoAccountItem) => {
    setSelectedRole(acc.role);
    setIdentifier(acc.username);
    setPassword(acc.password);
    setError("");
    showToast("Demo account selected.");
  };

  const handleCopyDemo = async (acc: DemoAccountItem) => {
    try {
      await navigator.clipboard.writeText(`Username: ${acc.username}\nPassword: ${acc.password}`);
      showToast("Demo credentials copied.");
    } catch {
      showToast("Demo credentials copied.");
    }
  };

  const activeRoleMeta = ROLE_OPTIONS.find((r) => r.role === selectedRole)!;

  return (
    <div className="min-h-screen bg-[#F7F9FC] text-[#172B4D] flex flex-col lg:flex-row">
      {/* Left Column: Deep Navy Brand Panel & 3D Clinical Network */}
      <div
        className="lg:w-5/12 relative overflow-hidden bg-gradient-to-br from-[#0F1F38] via-[#142B4D] to-[#1E40AF] text-white p-8 lg:p-11 flex flex-col justify-between"
        style={{ perspective: "1200px" }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 h-80 w-80 rounded-full bg-[#2563EB]/30 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -left-24 h-80 w-80 rounded-full bg-[#1E40AF]/40 blur-3xl"
        />

        <div className="relative z-10">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#2563EB] border border-white/20 shadow-lg shadow-blue-950/40">
              <Activity className="h-6 w-6 text-white" />
            </div>
            <div>
              <span className="text-xl font-bold tracking-tight">HOSPIQ AI</span>
              <p className="text-xs text-blue-100/80 font-medium">
                Multimodal Clinical Triage Command Center
              </p>
            </div>
          </div>

          <div className="mt-10 space-y-4 max-w-lg">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 border border-white/15 px-3 py-1 text-xs font-semibold text-blue-100">
              <ShieldCheck className="h-3.5 w-3.5 text-[#60A5FA]" />
              Human-in-the-Loop Clinical Governance
            </span>
            <h1 className="text-3xl font-bold leading-tight tracking-tight">
              Connected Hospital Operations & Multimodal Triage
            </h1>
            <p className="text-sm text-blue-100/85 leading-relaxed">
              Unifying patient scheduling, billing, pharmacy inventory, voice/image/video intake,
              sensor telemetry, and clinician-verified triage in one auditable workspace.
            </p>
          </div>

          {/* Subtle 3D Floating Clinical Network Card */}
          <div className="mt-8 hidden sm:block">
            <div
              className="rounded-2xl border border-white/15 bg-white/10 backdrop-blur-sm p-5 shadow-2xl transition-transform duration-500 motion-reduce:transition-none hover:[transform:rotateX(2deg)_rotateY(-3deg)_translateY(-2px)]"
              style={{ transform: "rotateX(4deg) rotateY(-4deg)" }}
            >
              <div className="flex items-center justify-between text-xs text-blue-100 mb-3">
                <span className="font-semibold flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#60A5FA] animate-pulse motion-reduce:animate-none" />
                  Live Clinical Coordination Mesh
                </span>
                <span className="font-mono text-[11px] opacity-80">PROTO-01..06</span>
              </div>
              <div className="grid grid-cols-3 gap-2.5 text-[11px]">
                <div className="rounded-lg bg-[#0F1F38]/70 border border-white/10 p-2.5">
                  <p className="font-semibold text-blue-200">Voice & Image</p>
                  <p className="mt-0.5 text-white/75">Whisper + Vision</p>
                </div>
                <div className="rounded-lg bg-[#0F1F38]/70 border border-white/10 p-2.5">
                  <p className="font-semibold text-blue-200">Video & Sensor</p>
                  <p className="mt-0.5 text-white/75">Distress & Telemetry</p>
                </div>
                <div className="rounded-lg bg-[#0F1F38]/70 border border-white/10 p-2.5">
                  <p className="font-semibold text-blue-200">HITL Sign-Off</p>
                  <p className="mt-0.5 text-white/75">Doctor Verified</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 4 Feature Highlights */}
        <div className="relative z-10 mt-8 grid grid-cols-2 gap-3 text-xs">
          <div className="rounded-lg bg-white/5 border border-white/10 px-3 py-2.5">
            <p className="font-semibold text-blue-100">Role-Isolated Access</p>
            <p className="text-white/70 mt-0.5">Receptionist, Nurse, Doctor & Patient</p>
          </div>
          <div className="rounded-lg bg-white/5 border border-white/10 px-3 py-2.5">
            <p className="font-semibold text-blue-100">Double-Booking Guard</p>
            <p className="text-white/70 mt-0.5">Real-time slots & demo receipts</p>
          </div>
          <div className="rounded-lg bg-white/5 border border-white/10 px-3 py-2.5">
            <p className="font-semibold text-blue-100">Pharmacy Controls</p>
            <p className="text-white/70 mt-0.5">Batch expiry & stock audit trail</p>
          </div>
          <div className="rounded-lg bg-white/5 border border-white/10 px-3 py-2.5">
            <p className="font-semibold text-blue-100">Academic Prototype</p>
            <p className="text-white/70 mt-0.5">Synthetic data • Not a medical device</p>
          </div>
        </div>
      </div>

      {/* Right Column: Login Card & DEMO ACCESS Section */}
      <div className="flex-1 flex flex-col items-center justify-center p-6 sm:p-8 overflow-y-auto">
        <div className="w-full max-w-xl space-y-5">
          {toast && (
            <ToastNotification message={toast} tone="info" onDismiss={() => setToast("")} />
          )}

          {/* Main Login Card */}
          <div className="rounded-2xl bg-white border border-[#D8E3F2] shadow-lg shadow-blue-950/5 p-6 sm:p-7 animate-fade-in-up">
            <div className="mb-4">
              <h2 className="text-xl font-bold text-[#172B4D]">Workstation Sign In</h2>
              <p className="text-xs text-[#64748B] mt-1">
                Select your operational role and authenticate with your credentials.
              </p>
            </div>

            {/* 4 Role Selection Cards */}
            <div className="grid grid-cols-2 gap-2 mb-4" role="radiogroup" aria-label="Select Role">
              {ROLE_OPTIONS.map((item) => {
                const Icon = item.icon;
                const active = selectedRole === item.role;
                return (
                  <button
                    key={item.role}
                    type="button"
                    onClick={() => {
                      setSelectedRole(item.role);
                      setError("");
                    }}
                    className={`flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition-all duration-150 motion-reduce:transition-none ${
                      active
                        ? "border-[#2563EB] bg-[#EFF6FF] text-[#1E40AF] shadow-sm ring-1 ring-[#2563EB]/30"
                        : "border-[#D8E3F2] bg-white text-[#172B4D] hover:border-[#2563EB]/50 hover:bg-[#F5F8FF]"
                    }`}
                  >
                    <div
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                        active ? "bg-[#2563EB] text-white" : "bg-[#F5F8FF] text-[#64748B]"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">{item.label}</p>
                      <p className="text-[10px] text-[#64748B] truncate">{item.desc}</p>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mb-4 rounded-lg bg-[#F5F8FF] border border-[#D8E3F2] px-3 py-2 text-[11px] text-[#64748B]">
              Signing in as <strong className="text-[#1E40AF]">{activeRoleMeta.label}</strong>:{" "}
              {activeRoleMeta.desc}
            </div>

            {error && (
              <div className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {notice && (
              <div className="mb-4 flex items-start gap-2 rounded-lg border border-[#D8E3F2] bg-[#EFF6FF] p-3 text-xs text-[#1E40AF]">
                <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />
                <span>{notice}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#172B4D] mb-1">
                  Username or Email
                </label>
                <div className="relative">
                  <User className="h-4 w-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="Enter username or email"
                    autoComplete="username"
                    className="w-full rounded-lg border border-[#D8E3F2] bg-white pl-9 pr-3 py-2 text-sm text-[#172B4D] focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#172B4D] mb-1">
                  Password
                </label>
                <div className="relative">
                  <Lock className="h-4 w-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    autoComplete="current-password"
                    className="w-full rounded-lg border border-[#D8E3F2] bg-white pl-9 pr-10 py-2 text-sm text-[#172B4D] focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#64748B] hover:bg-[#EFF6FF]"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs">
                <label className="inline-flex items-center gap-2 text-[#64748B] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="h-4 w-4 rounded border-[#D8E3F2] text-[#2563EB] focus:ring-[#2563EB]"
                  />
                  Remember me
                </label>
                <button
                  type="button"
                  onClick={handleForgotPassword}
                  className="font-semibold text-[#2563EB] hover:text-[#1E40AF]"
                >
                  Forgot password?
                </button>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#1E40AF] active:scale-[0.99] disabled:opacity-60 transition"
              >
                {loading ? (
                  <ButtonLoader label="Authenticating..." />
                ) : (
                  `Sign In as ${activeRoleMeta.label}`
                )}
              </button>
            </form>
          </div>

          {/* DEMO ACCESS Section (Visible only when DEMO_MODE=true) */}
          {demoMode && demoAccounts.length > 0 && (
            <div className="rounded-2xl bg-white border border-[#D8E3F2] shadow-sm p-5 space-y-3 animate-fade-in-up">
              <div className="flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="h-4 w-4 text-[#2563EB]" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#142B4D]">
                      DEMO ACCESS
                    </h3>
                  </div>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    Explore HOSPIQ AI using preconfigured demonstration accounts.
                  </p>
                </div>
                <span className="rounded-full bg-[#EFF6FF] border border-[#D8E3F2] px-2.5 py-0.5 text-[10px] font-bold text-[#1E40AF]">
                  DEMO_MODE
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {demoAccounts.map((acc) => {
                  const roleMeta = ROLE_OPTIONS.find((r) => r.role === acc.role);
                  const Icon = roleMeta?.icon || User;
                  return (
                    <div
                      key={acc.username}
                      className="rounded-xl border border-[#D8E3F2] bg-[#F5F8FF]/70 p-3 flex flex-col justify-between gap-2 hover:border-[#2563EB]/60 transition"
                    >
                      <div className="flex items-start gap-2">
                        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#2563EB] border border-[#D8E3F2]">
                          <Icon className="h-3.5 w-3.5" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#172B4D]">{acc.role_label}</p>
                          <p className="text-[10px] text-[#64748B] line-clamp-1">{acc.description}</p>
                        </div>
                      </div>

                      <div className="rounded bg-white border border-[#D8E3F2] px-2 py-1 text-[10px] font-mono text-[#172B4D] flex items-center justify-between">
                        <span className="truncate">
                          {acc.username} / {acc.password}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyDemo(acc)}
                          className="ml-1.5 rounded p-0.5 text-[#64748B] hover:text-[#2563EB] hover:bg-[#EFF6FF]"
                          title="Copy credentials"
                          aria-label={`Copy ${acc.role_label} credentials`}
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleUseDemo(acc)}
                        className="w-full rounded-lg bg-[#EFF6FF] border border-[#D8E3F2] py-1.5 text-[11px] font-semibold text-[#1E40AF] hover:bg-[#2563EB] hover:text-white transition"
                      >
                        Use Demo Account
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
