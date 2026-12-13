import {
  Activity,
  BarChart3,
  Calendar,
  CalendarPlus,
  Camera,
  ClipboardList,
  CreditCard,
  FlaskConical,
  Home,
  Layers,
  LayoutDashboard,
  Mic,
  Package,
  ShieldAlert,
  Thermometer,
  User,
  Users,
  Video,
  Wrench,
} from "lucide-react";
import type { AuthUser, UserRole } from "../types/platform";

export type RouteKey =
  | "overview"
  | "appointments"
  | "triage"
  | "voice"
  | "image"
  | "video"
  | "sensor"
  | "insights"
  | "tasks"
  | "lab"
  | "inventory"
  | "facility"
  | "ml_audit"
  | "users"
  | "patient_dashboard"
  | "patient_book"
  | "patient_appointments"
  | "patient_payments"
  | "patient_profile";

export interface NavItemConfig {
  key: RouteKey;
  label: string;
  icon: typeof Activity;
}

const ALL_NAV_META: Record<RouteKey, { label: string; icon: typeof Activity }> = {
  overview: { label: "Overview", icon: LayoutDashboard },
  appointments: { label: "Appointments & Patients", icon: Calendar },
  triage: { label: "Clinical Triage & HITL", icon: ShieldAlert },
  voice: { label: "Voice Intelligence", icon: Mic },
  image: { label: "Image Intelligence", icon: Camera },
  video: { label: "Video Intelligence", icon: Video },
  sensor: { label: "Sensor & Environment Intelligence", icon: Thermometer },
  insights: { label: "Cross-Source Insights", icon: Layers },
  tasks: { label: "Tasks & Handoffs", icon: ClipboardList },
  lab: { label: "Laboratory Queue", icon: FlaskConical },
  inventory: { label: "Pharmacy & Stores", icon: Package },
  facility: { label: "Facility Management", icon: Wrench },
  ml_audit: { label: "ML Models & Audit", icon: BarChart3 },
  users: { label: "User Management", icon: Users },
  patient_dashboard: { label: "My Dashboard", icon: Home },
  patient_book: { label: "Book Appointment", icon: CalendarPlus },
  patient_appointments: { label: "My Appointments", icon: Calendar },
  patient_payments: { label: "Payments & Receipts", icon: CreditCard },
  patient_profile: { label: "My Profile", icon: User },
};

const ROLE_SIDEBAR_KEYS: Record<UserRole, RouteKey[]> = {
  SUPER_ADMIN: [
    "overview",
    "appointments",
    "triage",
    "voice",
    "image",
    "video",
    "sensor",
  ],
  RECEPTIONIST: ["appointments", "image", "video", "sensor","inventory"],
  NURSE: ["voice", "image"],
  DOCTOR: ["appointments", "triage", "voice", "image"],
  PATIENT: [
    "patient_dashboard",
    "patient_book",
    "patient_appointments",
    "patient_payments",
    "patient_profile",
  ],
};

export function getRoleNavigation(role: UserRole): NavItemConfig[] {
  const keys = ROLE_SIDEBAR_KEYS[role] || [];
  return keys.map((key) => ({
    key,
    label: ALL_NAV_META[key].label,
    icon: ALL_NAV_META[key].icon,
  }));
}

export function canAccessRoute(role: UserRole, route: RouteKey): boolean {
  return (ROLE_SIDEBAR_KEYS[role] || []).includes(route);
}

export function getDefaultRoute(role: UserRole): RouteKey {
  const keys = ROLE_SIDEBAR_KEYS[role];
  return keys && keys.length > 0 ? keys[0] : "appointments";
}

export function hasPermission(user: AuthUser | null, permission: string): boolean {
  if (!user) return false;
  return user.permissions.includes(permission);
}
