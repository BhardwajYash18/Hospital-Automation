import { Play, RefreshCw, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  fetchAssetStatuses,
  fetchSensorAlerts,
  fetchSensorDigest,
  runSensorDetection,
} from "../api/sensorApi";
import type {
  AssetStatusItem,
  SensorAlert,
  SensorDigestResponse,
} from "../types/sensor";
import AssetStatusCards from "./AssetStatusCards";
import DigestPanel from "./DigestPanel";
import SensorAlertQueue from "./SensorAlertQueue";
import SensorApprovalDrawer from "./SensorApprovalDrawer";
import SensorResetDialog from "./SensorResetDialog";
import { ErrorBanner } from "./StatusFeedback";

const AUTO_REFRESH_MS = 30_000;

interface FacilityCommandTabProps {
  staffName: string;
}

export default function FacilityCommandTab({ staffName }: FacilityCommandTabProps) {
  const [assets, setAssets] = useState<AssetStatusItem[]>([]);
  const [alerts, setAlerts] = useState<SensorAlert[]>([]);
  const [digest, setDigest] = useState<SensorDigestResponse | null>(null);
  const [digestDate, setDigestDate] = useState("");

  const [loadingAssets, setLoadingAssets] = useState(true);
  const [loadingAlerts, setLoadingAlerts] = useState(true);
  const [loadingDigest, setLoadingDigest] = useState(true);
  const [runningDetect, setRunningDetect] = useState(false);

  const [assetsError, setAssetsError] = useState("");
  const [alertsError, setAlertsError] = useState("");
  const [digestError, setDigestError] = useState("");
  const [detectError, setDetectError] = useState("");
  const [notice, setNotice] = useState("");

  const [selectedAlert, setSelectedAlert] = useState<SensorAlert | null>(null);
  const [showReset, setShowReset] = useState(false);

  const loadAll = useCallback(async (dateFilter: string) => {
    setLoadingAssets(true);
    setLoadingAlerts(true);
    setLoadingDigest(true);

    const [assetsRes, alertsRes, digestRes] = await Promise.allSettled([
      fetchAssetStatuses(),
      fetchSensorAlerts(),
      fetchSensorDigest(dateFilter || undefined),
    ]);

    if (assetsRes.status === "fulfilled") {
      setAssets(assetsRes.value);
      setAssetsError("");
    } else {
      setAssetsError(
        assetsRes.reason instanceof Error
          ? assetsRes.reason.message
          : "Unable to load asset statuses."
      );
    }
    setLoadingAssets(false);

    if (alertsRes.status === "fulfilled") {
      setAlerts(alertsRes.value);
      setAlertsError("");
    } else {
      setAlertsError(
        alertsRes.reason instanceof Error
          ? alertsRes.reason.message
          : "Unable to load sensor alerts."
      );
    }
    setLoadingAlerts(false);

    if (digestRes.status === "fulfilled") {
      setDigest(digestRes.value);
      setDigestError("");
    } else {
      setDigestError(
        digestRes.reason instanceof Error
          ? digestRes.reason.message
          : "Unable to load daily digest."
      );
    }
    setLoadingDigest(false);
  }, []);

  useEffect(() => {
    void loadAll(digestDate);
  }, [loadAll, digestDate]);

  // Auto-refresh every 30 seconds; pause while the approval drawer is open.
  useEffect(() => {
    if (selectedAlert !== null || showReset) return;
    const id = window.setInterval(() => {
      void loadAll(digestDate);
    }, AUTO_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [loadAll, digestDate, selectedAlert, showReset]);

  const handleRunDetection = async () => {
    setRunningDetect(true);
    setDetectError("");
    setNotice("");
    try {
      const res = await runSensorDetection();
      setNotice(
        `Detection checked ${res.series_checked} series (${res.readings_examined} readings): ${res.alerts_found} alerts found (${res.new} new, ${res.updated} updated).`
      );
      await loadAll(digestDate);
    } catch (err) {
      setDetectError(err instanceof Error ? err.message : "Failed to run sensor detection.");
    } finally {
      setRunningDetect(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-300 bg-white px-5 py-3.5">
        <div>
          <p className="text-sm font-bold text-black">Facility Telemetry &amp; Cold-Chain Monitor</p>
          <p className="text-xs text-neutral-600">
            Auto-refreshes every 30s (paused while drawer is open). Demo thresholds live in{" "}
            <code>sensor_rules.py</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={runningDetect}
            onClick={() => void handleRunDetection()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {runningDetect ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {runningDetect ? "Running detection..." : "Run detection"}
          </button>

          <button
            type="button"
            onClick={() => void loadAll(digestDate)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-semibold text-black hover:bg-neutral-100"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh All
          </button>

          <button
            type="button"
            onClick={() => setShowReset(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-2 text-xs font-semibold text-red-800 hover:bg-red-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset sensor demo
          </button>
        </div>
      </div>

      <ErrorBanner error={detectError} onDismiss={() => setDetectError("")} />

      {notice && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-blue-300 bg-blue-50 px-4 py-2.5 text-xs font-medium text-blue-950">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice("")}
            className="font-semibold text-blue-800 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <AssetStatusCards
        assets={assets}
        loading={loadingAssets}
        error={assetsError}
        onRefresh={() => void loadAll(digestDate)}
        onDismissError={() => setAssetsError("")}
      />

      <SensorAlertQueue
        alerts={alerts}
        loading={loadingAlerts}
        error={alertsError}
        onSelectAlert={setSelectedAlert}
        onDismissError={() => setAlertsError("")}
      />

      <DigestPanel
        digest={digest}
        selectedDate={digestDate}
        loading={loadingDigest}
        error={digestError}
        onDateChange={setDigestDate}
        onDismissError={() => setDigestError("")}
      />

      {showReset && (
        <SensorResetDialog
          staffName={staffName}
          onClose={() => setShowReset(false)}
          onDone={(message) => {
            setShowReset(false);
            setNotice(message);
            void loadAll(digestDate);
          }}
        />
      )}

      <SensorApprovalDrawer
        alert={selectedAlert}
        staffName={staffName}
        onClose={() => setSelectedAlert(null)}
        onVerified={(updated) => {
          setSelectedAlert(null);
          setNotice(
            `Alert #${updated.id} (${updated.asset_id}) marked ${updated.status} by ${updated.verified_by}.`
          );
          void loadAll(digestDate);
        }}
        onRefreshAfterError={() => void loadAll(digestDate)}
      />
    </div>
  );
}
