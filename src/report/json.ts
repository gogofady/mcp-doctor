import type { DoctorReport } from "../types.js";

export function formatJsonReport(report: DoctorReport): string {
  return JSON.stringify(report, null, 2) + "\n";
}
