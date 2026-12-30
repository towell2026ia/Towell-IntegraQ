import type { Quarter } from "@/lib/indicator-data";
import { formatBusinessDateInput } from "./indicator-windows";

export const automaticCodes = ["IND-003", "IND-006"] as const;
export type MetrologyCounts = {
  calibrated: number; calibrations: number; verified: number; verifications: number;
};
export type LiveReading = {
  year: number; quarter: Quarter; day: string; value: number | null;
  source: "metrology" | "claims"; counts?: MetrologyCounts;
  claimCounts?: { registered: number; standaloneActions: number };
};
export type LiveReadings = Partial<Record<string, LiveReading>>;

export function businessPeriod(now = new Date()) {
  const day = formatBusinessDateInput(now.toISOString());
  return { day, year: Number(day.slice(0, 4)), quarter: ("Q" + Math.ceil(Number(day.slice(5, 7)) / 3)) as Quarter };
}

export function readingAt(reading: LiveReading | undefined, year: number, quarter: Quarter) {
  return reading?.year === year && reading.quarter === quarter ? reading : undefined;
}

export function qualityReadings(codes: string[], data: {metrology: MetrologyCounts | null; claims: number; standaloneActions: number} | null, now: Date): LiveReadings {
  const period = businessPeriod(now);
  const readings: LiveReadings = {};
  const counts = data?.metrology;
  const valid = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0;
  if (codes.includes("IND-003")) {
    const available = counts && [counts.calibrated,counts.calibrations,counts.verified,counts.verifications].every(valid)
      && counts.calibrated <= counts.calibrations && counts.verified <= counts.verifications ? counts : undefined;
    const total = available && available.calibrations + available.verifications;
    const value = available && total ? Math.round(10000 * (available.calibrated + available.verified) / total) / 100 : null;
    readings["IND-003"] = { ...period, source: "metrology", counts: available, value };
  }
  if (codes.includes("IND-006")) {
    const claimCounts = data && valid(data.claims) && valid(data.standaloneActions)
      ? { registered: data.claims, standaloneActions: data.standaloneActions } : undefined;
    readings["IND-006"] = { ...period, source: "claims", claimCounts,
      value: claimCounts ? claimCounts.registered + claimCounts.standaloneActions : null };
  }
  return readings;
}

export function liveValue(reading: LiveReading) {
  if (reading.value === null) return reading.counts ? "Sin equipos activos" : "No disponible";
  return reading.source === "metrology" ? reading.value + "%" : String(reading.value);
}
