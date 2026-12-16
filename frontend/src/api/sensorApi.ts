import type {
  AssetStatusItem,
  DetectRunResponse,
  SensorAlert,
  SensorDigestResponse,
  VerifyAlertRequest,
} from "../types/sensor";
import { apiGetJson, apiPatchJson, apiPostJson } from "./client";

export function fetchAssetStatuses(): Promise<AssetStatusItem[]> {
  return apiGetJson("/sensor/assets/status");
}

export function fetchSensorAlerts(limit = 200): Promise<SensorAlert[]> {
  return apiGetJson(`/sensor/alerts?limit=${limit}`);
}

export function verifySensorAlert(
  alertId: number,
  payload: VerifyAlertRequest
): Promise<SensorAlert> {
  return apiPatchJson(`/sensor/alerts/${alertId}/verify`, payload);
}

export function runSensorDetection(): Promise<DetectRunResponse> {
  return apiPostJson("/sensor/detect/run", {});
}

export function fetchSensorDigest(date?: string): Promise<SensorDigestResponse> {
  const qs = date ? `?date=${encodeURIComponent(date)}` : "";
  return apiGetJson(`/sensor/digest${qs}`);
}
