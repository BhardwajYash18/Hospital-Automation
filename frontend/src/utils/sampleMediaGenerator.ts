/**
 * Synthetic browser-side PNG generators for One-Click Image demos & CSV export.
 */

function canvasToPngFile(canvas: HTMLCanvasElement, filename: string): Promise<File> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Canvas failed to generate PNG blob"));
        return;
      }
      resolve(new File([blob], filename, { type: "image/png" }));
    }, "image/png");
  });
}

export async function createSampleLabelImage(): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 420;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(0, 0, 720, 420);
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "#0f172a";
  ctx.lineWidth = 3;
  ctx.fillRect(40, 40, 640, 340);
  ctx.strokeRect(40, 40, 640, 340);

  ctx.fillStyle = "#dc2626";
  ctx.fillRect(40, 40, 640, 56);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 22px sans-serif";
  ctx.fillText("SYNTHETIC PHARMACY VIAL LABEL — STORE BELOW 25°C", 64, 76);

  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 30px sans-serif";
  ctx.fillText("Cefuroxime Sodium 750 mg IV", 64, 150);

  ctx.font = "22px monospace";
  ctx.fillText("LOT: SYNTH-8841", 64, 210);
  ctx.fillStyle = "#b91c1c";
  ctx.font = "bold 24px monospace";
  ctx.fillText("EXP: 2026-08-15 (EXPIRED)", 64, 255);

  ctx.fillStyle = "#334155";
  ctx.font = "20px sans-serif";
  ctx.fillText("Route: IV Infusion Only | Reconstitute with 6 mL Sterile Water", 64, 320);

  return canvasToPngFile(canvas, "sample_med_vial_label.png");
}

export async function createSampleIntakeFormImage(): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = 760;
  canvas.height = 500;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 760, 500);
  ctx.strokeStyle = "#334155";
  ctx.lineWidth = 2;
  ctx.strokeRect(30, 30, 700, 440);

  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 24px sans-serif";
  ctx.fillText("HOSPIQ AI SYNTHETIC OPD INTAKE FORM", 55, 75);
  ctx.font = "18px monospace";
  ctx.fillText("Form ID: OPD-FORM-904    Date: 2026-12-08", 55, 115);
  ctx.fillText("Patient Ref: Bed-4 (PT-SYN-118)   Dept: Orthopedics OPD", 55, 150);
  ctx.fillText("Triage Category: Urgent", 55, 185);

  ctx.strokeStyle = "#cbd5e1";
  ctx.beginPath();
  ctx.moveTo(55, 210);
  ctx.lineTo(705, 210);
  ctx.stroke();

  ctx.fillStyle = "#1e293b";
  ctx.font = "20px sans-serif";
  ctx.fillText("Chief Complaint: Right ankle swelling post-fall", 55, 255);
  ctx.fillText("Vitals (BP / Pulse): 128/82 mmHg / 88 bpm", 55, 300);
  ctx.fillText("Allergies:", 55, 355);

  ctx.fillStyle = "#1e293b";
  ctx.beginPath();
  ctx.ellipse(260, 348, 95, 18, 0.08, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#475569";
  ctx.fillRect(175, 336, 170, 22);

  ctx.fillStyle = "#1e293b";
  ctx.fillText("Attending Desk Note: X-Ray ankle AP/Lateral ordered", 55, 415);

  return canvasToPngFile(canvas, "sample_smudged_intake_form.png");
}

export async function createSampleIcuShelfImage(): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = 760;
  canvas.height = 460;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(0, 0, 760, 460);

  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 22px sans-serif";
  ctx.fillText("STORE-ICU-A2 SHELF INSPECTION PHOTO (SYNTHETIC)", 40, 42);

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(40, 65, 680, 170);
  ctx.strokeStyle = "#64748b";
  ctx.strokeRect(40, 65, 680, 170);
  ctx.fillStyle = "#0284c7";
  ctx.font = "bold 18px sans-serif";
  ctx.fillText("Sterile Saline 500ml — 14 Bottles Visible (Expected 20)", 56, 94);

  for (let i = 0; i < 14; i += 1) {
    const x = 60 + i * 44;
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(x, 115, 32, 95);
    ctx.strokeStyle = "#0369a1";
    ctx.strokeRect(x, 115, 32, 95);
    ctx.fillStyle = "#ffffff";
    ctx.font = "11px monospace";
    ctx.fillText("SAL", x + 5, 165);
  }

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(40, 260, 680, 165);
  ctx.strokeStyle = "#64748b";
  ctx.strokeRect(40, 260, 680, 165);
  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 18px sans-serif";
  ctx.fillText("N95 Respirator Box (20-pack) — 5 Boxes (1 Water-Stained/Crushed)", 56, 290);

  for (let i = 0; i < 5; i += 1) {
    const x = 60 + i * 124;
    const isDamaged = i === 4;
    ctx.fillStyle = isDamaged ? "#fef3c7" : "#dbeafe";
    ctx.fillRect(x, 310, 108, 92);
    ctx.strokeStyle = isDamaged ? "#d97706" : "#2563eb";
    ctx.lineWidth = isDamaged ? 3 : 2;
    ctx.strokeRect(x, 310, 108, 92);
    ctx.fillStyle = isDamaged ? "#92400e" : "#1e3a8a";
    ctx.font = "bold 13px sans-serif";
    ctx.fillText(`N95 #${i + 1}`, x + 12, 345);
    if (isDamaged) {
      ctx.font = "11px sans-serif";
      ctx.fillText("WATER STAINED", x + 8, 375);
    }
  }

  return canvasToPngFile(canvas, "sample_icu_shelf_mismatch.png");
}

export function downloadCsv(filename: string, rows: Record<string, unknown>[]): void {
  if (!rows || rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const escape = (val: unknown) => `"${String(val ?? "").replace(/"/g, '""')}"`;
  const csvContent = [
    headers.map(escape).join(","),
    ...rows.map((row) => headers.map((h) => escape(row[h])).join(",")),
  ].join("\n");

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
