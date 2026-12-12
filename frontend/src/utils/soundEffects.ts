// Lightweight Web Audio API UI sound synthesizer (muted by default)

const STORAGE_KEY = "hospiq_sound_muted";

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!audioCtx) {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      audioCtx = new AudioCtx();
    }
  }
  if (audioCtx && audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function isSoundMuted(): boolean {
  if (typeof window === "undefined") return true;
  const stored = window.localStorage.getItem(STORAGE_KEY);
  // Default is muted (true) unless explicitly set to "false"
  return stored !== "false";
}

export function setSoundMuted(muted: boolean): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, muted ? "true" : "false");
}

function playTone(
  freq: number,
  durationMs: number,
  type: OscillatorType = "sine",
  gainPeak = 0.04,
  delayMs = 0
): void {
  if (isSoundMuted()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const startTime = ctx.currentTime + delayMs / 1000;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(gainPeak, startTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationMs / 1000);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + durationMs / 1000 + 0.02);
  } catch {
    // Ignore audio context restrictions
  }
}

export function playConfirm(): void {
  playTone(587.33, 90, "sine", 0.035, 0);
  playTone(880, 140, "sine", 0.035, 65);
}

export function playNotify(): void {
  playTone(659.25, 110, "triangle", 0.03, 0);
  playTone(783.99, 150, "triangle", 0.03, 80);
}

export function playVoiceStart(): void {
  playTone(523.25, 80, "sine", 0.035, 0);
  playTone(659.25, 110, "sine", 0.035, 60);
}

export function playClick(): void {
  playTone(440, 45, "sine", 0.02, 0);
}
