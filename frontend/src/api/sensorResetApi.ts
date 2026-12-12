import { apiPostJson } from "./client";

export interface SensorResetResult {
  status: string;
  readings_deleted: number;
  alerts_deleted: number;
  assets_kept: number;
}

export function resetSensorDemo(staffName: string): Promise<SensorResetResult> {
  return apiPostJson("/sensor/demo/reset", { confirm: true, staff_name: staffName });
}
