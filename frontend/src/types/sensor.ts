import type { TriageLevel } from "./hospiq";

export type AssetStatusKind = "OK" | "WARNING" | "CRITICAL" | "NO_DATA";
export type AlertStatusKind = "open" | "approved" | "dismissed";
export type AlertSeverityKind = "CRITICAL" | "WARNING" | "INFO";

export interface AssetLatestReading {
  metric: string;
  value: number;
  ts: string;
  unit: string | null;
  quality: "good" | "suspect" | "missing";
}

export interface AssetStatusItem {
  asset_id: string;
  asset_type: string;
  name: string;
  location: string;
  status: AssetStatusKind;
  open_alerts: number;
  latest_reading: AssetLatestReading | null;
  latest_readings: Record<string, AssetLatestReading>;
}

export interface EvidencePoint {
  ts: string;
  value: number;
}

export interface SensorAlert {
  id: number;
  asset_id: string;
  metric: string;
  rule: string;
  severity: AlertSeverityKind;
  triage_level: TriageLevel;
  status: AlertStatusKind;
  start_ts: string;
  end_ts: string | null;
  detected_ts: string;
  peak_value: number | null;
  message: string;
  evidence: EvidencePoint[];
  verified_by: string | null;
  verified_at: string | null;
  notes: string | null;
  created_at: string;
}

export interface VerifyAlertRequest {
  action: "approve" | "dismiss";
  staff_name: string;
  notes?: string;
}

export interface DetectRunResponse {
  series_checked: number;
  readings_examined: number;
  alerts_found: number;
  new: number;
  updated: number;
}

export interface DigestPeriod {
  start: string;
  end: string;
}

export interface DigestTotals {
  readings_received: number;
  alerts_raised: number;
  by_severity: Record<string, number>;
  by_check_type: Record<string, number>;
}

export interface AssetDigestSummary {
  asset_id: string;
  asset_type: string;
  name: string;
  location: string;
  alert_count: number;
  minutes_out_of_range: number;
  last_reading_time: string | null;
  status: AssetStatusKind;
}

export interface DigestDecisionItem {
  alert_id: number;
  asset_id: string;
  metric: string;
  rule: string;
  action: "approved" | "dismissed";
  staff_name: string;
  verified_at: string;
  notes: string | null;
}

export interface DigestDecisions {
  approved: number;
  dismissed: number;
  items: DigestDecisionItem[];
}

export interface StillOpenAlertItem {
  id: number;
  asset_id: string;
  metric: string;
  rule: string;
  severity: AlertSeverityKind;
  triage_level: TriageLevel;
  detected_ts: string;
  older_than_1h: boolean;
  message: string;
}

export interface DataGapItem {
  metric: string;
  start_ts: string;
  end_ts: string | null;
  duration_minutes: number;
  message: string;
}

export interface SensorDigestResponse {
  period: DigestPeriod;
  totals: DigestTotals;
  per_asset: AssetDigestSummary[];
  decisions: DigestDecisions;
  still_open: StillOpenAlertItem[];
  data_gaps: Record<string, DataGapItem[]>;
  headline: string;
}
