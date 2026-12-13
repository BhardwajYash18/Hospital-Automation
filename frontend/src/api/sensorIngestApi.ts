import { apiGetJson, apiPostJson } from "./client";

export interface IngestReadingPayload {
  asset_id: string;
  metric: string;
  value: number;
  ts?: string;
  unit?: string;
  device_id?: string;
  quality?: "good" | "suspect" | "missing";
  source_mode: "simulated" | "public_dataset" | "live";
}

export interface IngestResult {
  inserted: number;
  duplicates: number;
}

export function postSensorReadings(readings: IngestReadingPayload[]): Promise<IngestResult> {
  return apiPostJson("/sensor/readings", { readings });
}

export async function fetchRegisteredAssetIds(): Promise<string[]> {
  const rows: Array<{ asset_id: string }> = await apiGetJson("/sensor/assets");
  return Array.isArray(rows) ? rows.map((r) => r.asset_id) : [];
}

export async function fetchRegisteredMetricNames(): Promise<string[]> {
  const rows: Array<{ name: string }> = await apiGetJson("/sensor/metrics");
  return Array.isArray(rows) ? rows.map((r) => r.name) : [];
}
