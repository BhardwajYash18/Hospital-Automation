import {
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  FileText,
  Package,
  Plus,
  Search,
  User,
  UserPlus,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { apiGetJson, apiPatchJson, apiPostJson } from "../api/client";
import type { RouteKey } from "../config/roleNavigation";
import type {
  AppointmentRecord,
  AppointmentSlot,
  AuthUser,
  DoctorRecord,
  PatientRecord,
  PaymentRecord,
} from "../types/platform";
import { SkeletonTable } from "./LoadingSystem";
import PharmacyInventory from "./PharmacyInventory";
import RoleKpiStrip from "./RoleKpiStrip";

interface AppointmentsPanelProps {
  user: AuthUser;
  patientSection?: "dashboard" | "book" | "appointments" | "payments" | "profile";
  onNavigate?: (key: RouteKey) => void;
}

export default function AppointmentsPanel({ user, patientSection, onNavigate }: AppointmentsPanelProps) {
  const isReceptionist = user.role === "RECEPTIONIST" || user.role === "SUPER_ADMIN";
  const isPatient = user.role === "PATIENT";
  const canBook = isReceptionist || isPatient;

  const [subTab, setSubTab] = useState<"appointments" | "payments" | "pharmacy" | "profile">(
    patientSection === "payments"
      ? "payments"
      : patientSection === "profile"
      ? "profile"
      : "appointments"
  );

  useEffect(() => {
    if (!patientSection) return;
    if (patientSection === "payments") setSubTab("payments");
    else if (patientSection === "profile") setSubTab("profile");
    else setSubTab("appointments");
  }, [patientSection]);
  const [appointments, setAppointments] = useState<AppointmentRecord[]>([]);
  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [doctors, setDoctors] = useState<DoctorRecord[]>([]);
  const [departments, setDepartments] = useState<{ id: number; name: string }[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [receiptModal, setReceiptModal] = useState<any>(null);

  const [patientQuery, setPatientQuery] = useState("");
  const [selectedPatientId, setSelectedPatientId] = useState<number | "">("");
  const [selectedDeptId, setSelectedDeptId] = useState<number | "">("");
  const [selectedDoctorId, setSelectedDoctorId] = useState<number | "">("");
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [slots, setSlots] = useState<AppointmentSlot[]>([]);
  const [slotFee, setSlotFee] = useState<number | null>(null);
  const [selectedSlot, setSelectedSlot] = useState("");
  const [consultType, setConsultType] = useState("OPD");
  const [reason, setReason] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  // New Patient Registration (Receptionist)
  const [showNewPatient, setShowNewPatient] = useState(false);
  const [newName, setNewName] = useState("");
  const [newAge, setNewAge] = useState("");
  const [newSex, setNewSex] = useState("M");
  const [newPhone, setNewPhone] = useState("");
  const [newEmail, setNewEmail] = useState("");

  // Payment Simulator
  const [payMethod, setPayMethod] = useState("UPI");

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    setError("");
    setLoading(true);
    try {
      const [appts, docs, depts, pats] = await Promise.all([
        apiGetJson<AppointmentRecord[]>(
          statusFilter ? `/appointments?status=${encodeURIComponent(statusFilter)}` : "/appointments"
        ),
        apiGetJson<DoctorRecord[]>("/doctors"),
        apiGetJson<{ id: number; name: string }[]>("/departments"),
        apiGetJson<PatientRecord[]>(`/patients?q=${encodeURIComponent(patientQuery)}`),
      ]);
      setAppointments(appts);
      setDoctors(docs);
      setDepartments(depts);
      setPatients(pats);
      if (isPatient && pats.length > 0 && !selectedPatientId) {
        setSelectedPatientId(pats[0].id);
      }
      if (isReceptionist || isPatient) {
        setPayments(await apiGetJson<PaymentRecord[]>("/payments"));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load records");
    } finally {
      setLoading(false);
    }
  }, [patientQuery, statusFilter, isPatient, isReceptionist, selectedPatientId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!selectedDoctorId || !selectedDate) {
      setSlots([]);
      setSlotFee(null);
      return;
    }
    apiGetJson<{ slots: AppointmentSlot[]; consultation_fee: number }>(
      `/doctors/${selectedDoctorId}/availability?date=${selectedDate}`
    )
      .then((res) => {
        setSlots(res.slots);
        setSlotFee(res.consultation_fee);
      })
      .catch(() => setSlots([]));
  }, [selectedDoctorId, selectedDate]);

  const filteredDoctors = selectedDeptId
    ? doctors.filter((d) => d.department_id === Number(selectedDeptId))
    : doctors;

  const handleRegisterPatient = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setMessage("");
    try {
      const created = await apiPostJson<PatientRecord>("/patients", {
        full_name: newName,
        age: newAge ? Number(newAge) : null,
        sex: newSex,
        phone: newPhone,
        email: newEmail || null,
      });
      setMessage(`Registered ${created.patient_code}: ${created.full_name}`);
      setSelectedPatientId(created.id);
      setShowNewPatient(false);
      setNewName("");
      setNewAge("");
      setNewPhone("");
      setNewEmail("");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed");
    }
  };

  const handleBook = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setMessage("");
    if ((!isPatient && !selectedPatientId) || !selectedDoctorId || !selectedDeptId || !selectedSlot) {
      setError("Please select department, doctor, and an available time slot.");
      return;
    }
    try {
      const booked = await apiPostJson<AppointmentRecord>("/appointments", {
        patient_id: isPatient ? null : Number(selectedPatientId),
        doctor_id: Number(selectedDoctorId),
        department_id: Number(selectedDeptId),
        appointment_date: selectedDate,
        start_time: selectedSlot,
        consultation_type: consultType,
        reason,
      });
      setMessage(
        `Booked ${booked.appointment_code} (${booked.doctor_name}, ${booked.appointment_date} ${booked.start_time}). Fee: INR ${booked.fee_amount}.`
      );
      setSelectedSlot("");
      setReason("");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Booking failed");
    }
  };

  const handlePay = async (appointmentId: number) => {
    setError("");
    setMessage("");
    try {
      const res = await apiPostJson<any>("/payments", {
        appointment_id: appointmentId,
        payment_method: payMethod,
      });
      setMessage(
        `Demo Payment ${res.payment_code} (${res.status}) — Receipt ${res.receipt_number}. [Simulated Academic Prototype]`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment failed");
    }
  };

  const handleViewReceipt = async (paymentId: number) => {
    try {
      setReceiptModal(await apiGetJson(`/payments/${paymentId}/receipt`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load receipt");
    }
  };

  return (
    <div className="space-y-5">
      {!isPatient && (
        <RoleKpiStrip
          role="RECEPTIONIST"
          refreshTrigger={appointments.length + payments.length}
          onCardAction={(action) => {
            if (action === "pending_payments") setSubTab("payments");
            else if (action === "todays_appointments") setSubTab("appointments");
            else if (action === "opd_crowd") onNavigate?.("video");
          }}
        />
      )}

      {/* Sub-navigation inside Appointments & Patients (Receptionist & Super Admin) */}
      {isReceptionist && (
        <div className="flex flex-wrap gap-2 border-b border-[#D8E3F2] pb-3">
          <button
            type="button"
            onClick={() => setSubTab("appointments")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              subTab === "appointments"
                ? "bg-[#2563EB] text-white"
                : "bg-white border border-[#D8E3F2] text-[#172B4D] hover:bg-[#EFF6FF]"
            }`}
          >
            <Calendar className="h-3.5 w-3.5" />
            {isPatient ? "Book & My Appointments" : "Appointments & Registration"}
          </button>
          <button
            type="button"
            onClick={() => setSubTab("payments")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              subTab === "payments"
                ? "bg-[#2563EB] text-white"
                : "bg-white border border-[#D8E3F2] text-[#172B4D] hover:bg-[#EFF6FF]"
            }`}
          >
            <CreditCard className="h-3.5 w-3.5" />
            Payments & Receipts (Demo)
          </button>
          {isReceptionist && (
            <button
              type="button"
              onClick={() => setSubTab("pharmacy")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                subTab === "pharmacy"
                  ? "bg-[#2563EB] text-white"
                  : "bg-white border border-[#D8E3F2] text-[#172B4D] hover:bg-[#EFF6FF]"
              }`}
            >
              <Package className="h-3.5 w-3.5" />
              Pharmacy & Stores Inventory
            </button>
          )}
          {isPatient && (
            <button
              type="button"
              onClick={() => setSubTab("profile")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                subTab === "profile"
                  ? "bg-[#2563EB] text-white"
                  : "bg-white border border-[#D8E3F2] text-[#172B4D] hover:bg-[#EFF6FF]"
              }`}
            >
              <User className="h-3.5 w-3.5" />
              My Profile
            </button>
          )}
        </div>
      )}

      {error && <div className="rounded-lg border border-[#C83F45]/30 bg-[#C83F45]/10 px-4 py-2.5 text-xs text-[#C83F45]">{error}</div>}
      {message && <div className="rounded-lg border border-[#2563EB]/30 bg-[#EFF6FF] px-4 py-2.5 text-xs text-[#1E40AF]">{message}</div>}

      {loading && appointments.length === 0 ? (
        <SkeletonTable rows={4} />
      ) : null}

      {subTab === "pharmacy" && isReceptionist && <PharmacyInventory onNavigate={onNavigate} />}

      {subTab === "profile" && isPatient && patients[0] && (
        <div className="rounded-xl border border-[#D8E3F2] bg-white p-5 space-y-2 text-xs max-w-lg">
          <h3 className="text-sm font-bold text-[#172B4D]">My Patient Profile</h3>
          <p><strong>Patient ID:</strong> {patients[0].patient_code}</p>
          <p><strong>Name:</strong> {patients[0].full_name}</p>
          <p><strong>Phone:</strong> {patients[0].phone}</p>
          <p><strong>Email:</strong> {patients[0].email}</p>
          <p><strong>Blood Group:</strong> {patients[0].blood_group || "N/A"}</p>
          <p><strong>Address:</strong> {patients[0].address || "N/A"}</p>
        </div>
      )}

      {subTab === "payments" && (isReceptionist || isPatient) && (
        <div className="rounded-xl border border-[#D8E3F2] bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#172B4D]">
                Payment History & Synthetic Receipts
              </h3>
              <p className="text-[11px] text-[#64748B]">
                Academic prototype simulator — no real money is transferred.
              </p>
            </div>
            <select
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value)}
              className="rounded-lg border border-[#D8E3F2] px-2.5 py-1.5 text-xs"
            >
              <option value="UPI">Demo UPI</option>
              <option value="CARD">Demo Card</option>
              <option value="CASH">Cash Desk</option>
              <option value="DEMO_GATEWAY">Demo Gateway</option>
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#D8E3F2] text-[11px] uppercase text-[#64748B]">
                <tr>
                  <th className="py-2 pr-3">Payment ID</th>
                  <th className="py-2 pr-3">Appointment</th>
                  <th className="py-2 pr-3">Method & Ref</th>
                  <th className="py-2 pr-3">Amount</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D8E3F2]">
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2 pr-3 font-mono font-semibold">{p.payment_code}</td>
                    <td className="py-2 pr-3">{p.appointment_code} • {p.patient_name}</td>
                    <td className="py-2 pr-3">{p.payment_method} ({p.transaction_ref})</td>
                    <td className="py-2 pr-3 font-bold">INR {p.amount}</td>
                    <td className="py-2 pr-3">
                      <span className="rounded bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-bold text-[#1E40AF]">
                        {p.status} (Demo)
                      </span>
                    </td>
                    <td className="py-2 text-right">
                      {p.receipt_number && (
                        <button
                          type="button"
                          onClick={() => handleViewReceipt(p.id)}
                          className="inline-flex items-center gap-1 rounded border border-[#D8E3F2] px-2.5 py-1 text-[11px] font-semibold text-[#2563EB] hover:bg-[#EFF6FF]"
                        >
                          <FileText className="h-3 w-3" /> {p.receipt_number}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === "appointments" && (
        <>
          {patientSection === "dashboard" && isPatient && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-xl border border-[#D8E3F2] bg-white p-4">
                <p className="text-[11px] font-semibold uppercase text-[#64748B]">Welcome</p>
                <p className="mt-1 text-sm font-bold text-[#172B4D]">{user.full_name}</p>
                <p className="text-xs text-[#64748B] mt-0.5">Synthetic Patient Portal</p>
              </div>
              <div className="rounded-xl border border-[#D8E3F2] bg-white p-4">
                <p className="text-[11px] font-semibold uppercase text-[#64748B]">My Appointments</p>
                <p className="mt-1 text-2xl font-bold text-[#2563EB]">{appointments.length}</p>
              </div>
              <div className="rounded-xl border border-[#D8E3F2] bg-white p-4">
                <p className="text-[11px] font-semibold uppercase text-[#64748B]">Completed Payments</p>
                <p className="mt-1 text-2xl font-bold text-[#172B4D]">{payments.filter((p) => p.status === "SUCCESS").length}</p>
              </div>
            </div>
          )}

          {canBook && (!isPatient || patientSection === "book") && (
            <div className="rounded-xl border border-[#D8E3F2] bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#172B4D]">
                    {isPatient ? "Book an Appointment" : "Patient Registration & Appointment Allocation"}
                  </h3>
                  <p className="text-xs text-[#64748B]">
                    Real-time doctor schedule with double-booking prevention
                  </p>
                </div>
                {isReceptionist && (
                  <button
                    type="button"
                    onClick={() => setShowNewPatient((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#2563EB] px-3 py-1.5 text-xs font-semibold text-[#2563EB] hover:bg-[#EFF6FF]"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    {showNewPatient ? "Close Registration" : "Register New Patient"}
                  </button>
                )}
              </div>

              {showNewPatient && isReceptionist && (
                <form onSubmit={handleRegisterPatient} className="grid grid-cols-1 sm:grid-cols-6 gap-2.5 rounded-lg border border-[#D8E3F2] bg-[#F7F9FC] p-3.5">
                  <input required placeholder="Full Name" value={newName} onChange={(e) => setNewName(e.target.value)} className="sm:col-span-2 rounded border border-[#D8E3F2] bg-white px-2.5 py-1.5 text-xs" />
                  <input type="number" placeholder="Age" value={newAge} onChange={(e) => setNewAge(e.target.value)} className="rounded border border-[#D8E3F2] bg-white px-2.5 py-1.5 text-xs" />
                  <select value={newSex} onChange={(e) => setNewSex(e.target.value)} className="rounded border border-[#D8E3F2] bg-white px-2.5 py-1.5 text-xs">
                    <option value="M">Male</option>
                    <option value="F">Female</option>
                    <option value="Other">Other</option>
                  </select>
                  <input required placeholder="Phone *" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} className="rounded border border-[#D8E3F2] bg-white px-2.5 py-1.5 text-xs" />
                  <div className="flex gap-1.5">
                    <input placeholder="Email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} className="w-full rounded border border-[#D8E3F2] bg-white px-2.5 py-1.5 text-xs" />
                    <button type="submit" className="rounded bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white">Save</button>
                  </div>
                </form>
              )}

              <form onSubmit={handleBook} className="grid grid-cols-1 md:grid-cols-4 gap-3">
                {!isPatient && (
                  <div>
                    <label className="block text-[11px] font-semibold text-[#64748B] mb-1">1. Patient</label>
                    <div className="relative mb-1.5">
                      <Search className="h-3.5 w-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input value={patientQuery} onChange={(e) => setPatientQuery(e.target.value)} placeholder="Search..." className="w-full rounded-lg border border-[#D8E3F2] pl-8 pr-2 py-1.5 text-xs" />
                    </div>
                    <select value={selectedPatientId} onChange={(e) => setSelectedPatientId(e.target.value ? Number(e.target.value) : "")} className="w-full rounded-lg border border-[#D8E3F2] px-2.5 py-2 text-xs">
                      <option value="">-- Select Patient --</option>
                      {patients.map((p) => (
                        <option key={p.id} value={p.id}>{p.patient_code} — {p.full_name}</option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Department & Doctor</label>
                  <select
                    value={selectedDeptId}
                    onChange={(e) => {
                      setSelectedDeptId(e.target.value ? Number(e.target.value) : "");
                      setSelectedDoctorId("");
                    }}
                    className="w-full rounded-lg border border-[#D8E3F2] px-2.5 py-2 text-xs mb-1.5"
                  >
                    <option value="">-- Department --</option>
                    {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                  <select value={selectedDoctorId} onChange={(e) => setSelectedDoctorId(e.target.value ? Number(e.target.value) : "")} className="w-full rounded-lg border border-[#D8E3F2] px-2.5 py-2 text-xs">
                    <option value="">-- Doctor --</option>
                    {filteredDoctors.map((doc) => <option key={doc.id} value={doc.id}>{doc.full_name} (INR {doc.consultation_fee})</option>)}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Date & Visit Type</label>
                  <input type="date" value={selectedDate} onChange={(e) => setSelectedDate(e.target.value)} className="w-full rounded-lg border border-[#D8E3F2] px-2.5 py-2 text-xs mb-1.5" />
                  <div className="flex gap-1.5">
                    <select value={consultType} onChange={(e) => setConsultType(e.target.value)} className="rounded-lg border border-[#D8E3F2] px-2 py-2 text-xs">
                      <option value="OPD">OPD</option>
                      <option value="FOLLOW_UP">Follow-up</option>
                      <option value="TELECONSULT">Teleconsult</option>
                    </select>
                    <input placeholder="Reason..." value={reason} onChange={(e) => setReason(e.target.value)} className="w-full rounded-lg border border-[#D8E3F2] px-2.5 py-2 text-xs" />
                  </div>
                </div>

                <div className={`flex flex-col justify-between ${isPatient ? "md:col-span-2" : ""}`}>
                  <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                    Available Slots {slotFee !== null ? `• Fee: INR ${slotFee}` : ""}
                  </label>
                  <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto p-1.5 border border-[#D8E3F2] rounded-lg bg-[#F7F9FC]">
                    {slots.length === 0 ? (
                      <span className="text-[11px] text-[#64748B]">Select doctor & date</span>
                    ) : (
                      slots.map((s) => (
                        <button
                          key={s.start_time}
                          type="button"
                          disabled={!s.available}
                          onClick={() => setSelectedSlot(s.start_time)}
                          className={`rounded px-2 py-1 text-[11px] font-semibold ${
                            !s.available
                              ? "bg-slate-200 text-slate-400 line-through"
                              : selectedSlot === s.start_time
                              ? "bg-[#2563EB] text-white"
                              : "bg-white border border-[#D8E3F2] text-[#172B4D] hover:border-[#2563EB]"
                          }`}
                        >
                          {s.start_time}
                        </button>
                      ))
                    )}
                  </div>
                  <button type="submit" className="mt-2 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF]">
                    <Plus className="h-3.5 w-3.5" /> Book Appointment
                  </button>
                </div>
              </form>
            </div>
          )}

          <div className="rounded-xl border border-[#D8E3F2] bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-[#2563EB]" />
                <h3 className="text-sm font-bold text-[#172B4D]">
                  {isPatient ? "My Appointments" : "Appointments & Queue"}
                </h3>
              </div>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-lg border border-[#D8E3F2] px-2.5 py-1.5 text-xs">
                <option value="">All Statuses</option>
                {["BOOKED", "CONFIRMED", "CHECKED_IN", "COMPLETED", "CANCELLED"].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#D8E3F2] text-[11px] uppercase text-[#64748B]">
                  <tr>
                    <th className="py-2 pr-3">ID</th>
                    <th className="py-2 pr-3">Patient</th>
                    <th className="py-2 pr-3">Doctor & Dept</th>
                    <th className="py-2 pr-3">Schedule</th>
                    <th className="py-2 pr-3">Fee / Payment</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D8E3F2]">
                  {appointments.map((a) => (
                    <tr key={a.id} className="hover:bg-[#F7F9FC]">
                      <td className="py-2.5 pr-3 font-mono font-semibold">
                        {a.appointment_code}
                        {a.queue_number ? <span className="ml-1 rounded bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] text-[#1E40AF]">Q#{a.queue_number}</span> : null}
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-[#172B4D]">{a.patient_name}</div>
                        <div className="text-[10px] text-[#64748B]">{a.patient_code}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div>{a.doctor_name}</div>
                        <div className="text-[10px] text-[#64748B]">{a.department_name}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3 text-[#64748B]" /> {a.appointment_date} {a.start_time}</span>
                      </td>
                      <td className="py-2.5 pr-3">
                        INR {a.fee_amount} • <span className="font-semibold">{a.payment_status || "UNPAID"}</span>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className="rounded-full bg-[#F7F9FC] border border-[#D8E3F2] px-2 py-0.5 text-[10px] font-bold">{a.status}</span>
                      </td>
                      <td className="py-2.5 text-right space-x-1">
                        {canBook && a.payment_status !== "SUCCESS" && !["CANCELLED", "COMPLETED"].includes(a.status) && (
                          <button type="button" onClick={() => handlePay(a.id)} className="inline-flex items-center gap-1 rounded bg-[#2563EB] px-2 py-1 text-[10px] font-semibold text-white">
                            <CreditCard className="h-3 w-3" /> Pay (Demo)
                          </button>
                        )}
                        {isReceptionist && ["BOOKED", "CONFIRMED"].includes(a.status) && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiPatchJson(`/appointments/${a.id}`, { status: "CHECKED_IN" });
                              await loadData();
                            }}
                            className="inline-flex items-center gap-1 rounded bg-[#1E40AF] px-2 py-1 text-[10px] font-semibold text-white"
                          >
                            <CheckCircle2 className="h-3 w-3" /> Check-In
                          </button>
                        )}
                        {canBook && !["CANCELLED", "COMPLETED"].includes(a.status) && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiPostJson(`/appointments/${a.id}/cancel`, {});
                              await loadData();
                            }}
                            className="inline-flex items-center gap-1 rounded border border-[#C83F45]/30 px-2 py-1 text-[10px] font-semibold text-[#C83F45]"
                          >
                            <XCircle className="h-3 w-3" /> Cancel
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {receiptModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#D8E3F2] bg-white p-6 space-y-3 text-xs shadow-xl">
            <div className="flex justify-between items-center border-b border-[#D8E3F2] pb-2">
              <h4 className="text-sm font-bold text-[#172B4D]">Synthetic Payment Receipt</h4>
              <span className="rounded bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-bold text-[#1E40AF]">DEMO PROTOTYPE</span>
            </div>
            <p><strong>Receipt #:</strong> {receiptModal.receipt_number}</p>
            <p><strong>Payment ID:</strong> {receiptModal.payment_code}</p>
            <p><strong>Patient:</strong> {receiptModal.patient_name} ({receiptModal.patient_code})</p>
            <p><strong>Appointment:</strong> {receiptModal.appointment_code}</p>
            <p><strong>Method / Ref:</strong> {receiptModal.payment_method} ({receiptModal.transaction_ref})</p>
            <p><strong>Amount:</strong> INR {receiptModal.amount}</p>
            <p className="text-[#64748B] italic">Note: Academic synthetic payment simulator; no real funds transferred.</p>
            <button type="button" onClick={() => setReceiptModal(null)} className="w-full rounded-lg bg-[#2563EB] py-2 font-semibold text-white">
              Close Receipt
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
