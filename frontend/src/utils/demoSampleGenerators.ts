/**
 * Client-side synthetic media generators for live stage demos when physical cameras
 * or sample photos are not handy.
 */

export async function generateSyntheticInjuryImage(
  kind: "critical_laceration" | "moderate_sprain"
): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 420;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context unavailable");

  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 20px sans-serif";
  ctx.fillText(
    kind === "critical_laceration"
      ? "CLINICAL INTAKE PHOTO: DEEP FOREARM LACERATION (SYNTHETIC)"
      : "CLINICAL INTAKE PHOTO: CLOSED ANKLE EDEMA (SYNTHETIC)",
    24,
    38
  );

  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 2;
  ctx.strokeRect(24, 58, 592, 336);

  // Neutral limb silhouette
  ctx.fillStyle = "#e2cbb8";
  ctx.beginPath();
  ctx.roundRect(120, 140, 400, 140, 48);
  ctx.fill();

  if (kind === "critical_laceration") {
    ctx.strokeStyle = "#991b1b";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(220, 190);
    ctx.bezierCurveTo(280, 225, 340, 185, 410, 215);
    ctx.stroke();

    ctx.fillStyle = "rgba(185, 28, 28, 0.35)";
    ctx.beginPath();
    ctx.ellipse(315, 210, 75, 28, 0.1, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = "rgba(217, 119, 6, 0.32)";
    ctx.beginPath();
    ctx.ellipse(340, 210, 68, 52, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = "#475569";
  ctx.font = "14px monospace";
  ctx.fillText("SYNTHETIC DEMO ARTIFACT · FOR CLINICAL TRIAGE PIPELINE TESTING", 24, 380);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Failed to encode sample PNG"))),
      "image/png"
    );
  });

  const fname =
    kind === "critical_laceration"
      ? "synthetic_deep_bleeding_laceration.png"
      : "synthetic_moderate_ankle_swelling.png";
  return new File([blob], fname, { type: "image/png" });
}

export function generateSyntheticWavSample(): File {
  const sampleRate = 16000;
  const durationSec = 1.2;
  const numSamples = Math.floor(sampleRate * durationSec);
  const pcm = new Int16Array(numSamples);
  for (let i = 0; i < numSamples; i += 1) {
    pcm[i] = Math.round(Math.sin((2 * Math.PI * 320 * i) / sampleRate) * 1800);
  }

  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  const writeStr = (pos: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(pos + i, str.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i += 1) {
    view.setInt16(44 + i * 2, pcm[i], true);
  }
  return new File([buffer], "synthetic_chest_pain_intake.wav", { type: "audio/wav" });
}
