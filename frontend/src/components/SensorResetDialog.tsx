import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { resetSensorDemo } from "../api/sensorResetApi";
import { ErrorBanner } from "./StatusFeedback";

interface SensorResetDialogProps {
  staffName: string;
  onClose: () => void;
  onDone: (message: string) => void;
}

export default function SensorResetDialog({ staffName, onClose, onDone }: SensorResetDialogProps) {
  const [name, setName] = useState(staffName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handleReset = async () => {
    if (busy) return;
    if (!name.trim()) {
      setError("Enter a staff name.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await resetSensorDemo(name.trim());
      onDone(
        `Sensor demo reset: ${res.readings_deleted} readings and ${res.alerts_deleted} alerts cleared, ${res.assets_kept} assets kept. Load new data with the simulator or the CSV tab.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reset failed.");
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sensor-reset-title"
        className="w-full max-w-md rounded-xl border border-neutral-300 bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="sensor-reset-title" className="text-base font-bold text-black">
          Reset sensor demo
        </h2>
        <p className="mt-2 text-sm text-neutral-800">
          This clears all sensor readings and alerts. Registered equipment and audit log entries are kept.
          The triage queue is not affected.
        </p>

        <label className="mt-4 block text-sm font-medium text-black" htmlFor="sensor-reset-staff">
          Staff name
        </label>
        <input
          id="sensor-reset-staff"
          type="text"
          value={name}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
          className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-black"
        />

        <div className="mt-3">
          <ErrorBanner error={error} onDismiss={() => setError("")} />
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-lg border border-neutral-300 bg-white px-3.5 py-2 text-sm font-semibold text-black hover:bg-neutral-100 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleReset()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
          >
            <RotateCcw className="h-4 w-4" />
            {busy ? "Resetting..." : "Reset"}
          </button>
        </div>
      </div>
    </div>
  );
}
