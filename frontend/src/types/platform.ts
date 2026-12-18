export type UserRole = "SUPER_ADMIN" | "RECEPTIONIST" | "NURSE" | "DOCTOR" | "PATIENT";

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  full_name: string;
  role: UserRole;
  role_label: string;
  department_id?: number | null;
  department_name?: string | null;
  permissions: string[];
}

export interface PatientRecord {
  id: number;
  patient_code: string;
  full_name: string;
  age?: number | null;
  dob?: string | null;
  sex?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  blood_group?: string | null;
  emergency_contact?: string | null;
  arrival_mode: string;
  created_at?: string;
}

export interface DoctorRecord {
  id: number;
  doctor_code: string;
  full_name: string;
  department_id: number;
  department_name: string;
  specialization: string;
  consultation_room: string;
  consultation_fee: number;
  slot_duration_min: number;
  is_available: boolean;
}

export interface AppointmentSlot {
  start_time: string;
  end_time: string;
  available: boolean;
}

export interface AppointmentRecord {
  id: number;
  appointment_code: string;
  patient_id: number;
  patient_code: string;
  patient_name: string;
  patient_phone?: string | null;
  doctor_id: number;
  doctor_name: string;
  consultation_room?: string;
  department_id: number;
  department_name: string;
  appointment_date: string;
  start_time: string;
  end_time: string;
  consultation_type: string;
  fee_amount: number;
  status: string;
  payment_status?: string;
  queue_number?: number | null;
  reason?: string;
  notes?: string;
}

export interface PaymentRecord {
  id: number;
  payment_code: string;
  appointment_id: number;
  appointment_code: string;
  patient_name: string;
  patient_code: string;
  amount: number;
  payment_method: string;
  transaction_ref: string;
  status: string;
  is_simulated: boolean;
  receipt_number?: string | null;
  paid_at: string;
}

export interface InventoryProduct {
  id: number;
  product_code: string;
  name: string;
  category: string;
  sku_batch: string;
  manufacturer: string;
  supplier: string;
  quantity: number;
  min_stock: number;
  purchase_price: number;
  selling_price: number;
  expiry_date: string;
  location: string;
  is_archived: boolean;
  alerts: string[];
}

export type KpiRoleKey = "DOCTOR" | "NURSE" | "PHARMACIST" | "RECEPTIONIST" | "ADMIN";

export interface DoctorKpis {
  pending_hitl_verifications: number;
  critical_red_cases: number;
  avg_intake_to_review_mins: number | null;
  ai_agreement_rate_pct: number | null;
  active_facility_red_alerts: number;
}

export interface NurseKpis {
  waiting_queue_total: number;
  waiting_red: number;
  waiting_yellow: number;
  waiting_green: number;
  unverified_multimodal_intakes: number;
  avg_door_to_triage_mins: number | null;
  active_distress_events: number;
  ward_crowd_level: number;
  ward_crowd_status: string;
}

export interface PharmacistKpis {
  pending_prescriptions: number;
  low_stock_alerts: number;
  expiring_soon_30d: number;
  cold_chain_fridge_alerts: number;
  daily_dispensed_count: number;
}

export interface ReceptionistKpis {
  todays_appointments_checked_in: number;
  todays_appointments_total: number;
  avg_opd_wait_mins: number | null;
  no_show_rate_pct: number;
  pending_payments_count: number;
  pending_payments_amount: number;
  opd_lobby_crowd_level: number;
  opd_lobby_crowd_status: string;
}

export interface AdminKpis {
  daily_patient_throughput: number;
  surge_status: string;
  dept_utilization_pct: number;
  open_facility_and_odour_alerts: number;
  alert_mttr_mins: number | null;
  revenue_collected_today: number;
  hitl_compliance_pct: number;
}

export interface RoleKpisResponse {
  role: KpiRoleKey;
  generated_at: string;
  doctor: DoctorKpis | null;
  nurse: NurseKpis | null;
  pharmacist: PharmacistKpis | null;
  receptionist: ReceptionistKpis | null;
  admin: AdminKpis | null;
}
