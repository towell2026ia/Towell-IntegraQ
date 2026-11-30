import "server-only";

import type { MetrologyWorkspaceState } from "@/lib/metrology-report-data";
import type { MeasurementAsset } from "@/lib/types";
import { createAdminClient } from "@/lib/supabase/admin";

export const metrologyRecordNumber = "METROLOGY-WORKSPACE";
export type MetrologyActor = { id: string; userType: "administrator" | "internal" };

export function isMeasurementAsset(value: unknown): value is MeasurementAsset {
  if (!value || typeof value !== "object") return false;
  const asset = value as Partial<MeasurementAsset>;
  return typeof asset.id === "string" && !!asset.id && typeof asset.code === "string" && !!asset.code.trim()
    && [asset.name, asset.owner, asset.location, asset.standard].every(field => typeof field === "string")
    && ["verification", "calibration"].includes(asset.activity ?? "")
    && Number.isInteger(asset.frequencyMonths) && typeof asset.evidenceCount === "number"
    && [asset.nextDueDate, asset.lastCompletedAt, asset.publicToken, asset.measurementCategory, asset.measurementType, asset.model, asset.serialNumber, asset.measurementRange, asset.resolution, asset.observations, asset.referenceStandardId, asset.externalProvider].every(field => field == null || typeof field === "string")
    && (asset.referenceStandardIds == null || (Array.isArray(asset.referenceStandardIds) && asset.referenceStandardIds.every(id => typeof id === "string")));
}

export async function readMetrologyWorkspace() {
  const result = await createAdminClient().from("form_records").select("id,values,updated_at").eq("record_number", metrologyRecordNumber).maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) return null;
  const workspace = result.data.values as MetrologyWorkspaceState | null;
  if (!workspace || !Array.isArray(workspace.assets) || !workspace.assets.every(isMeasurementAsset)
      || !Array.isArray(workspace.reports) || !workspace.reports.every(report => report && typeof report.id === "string" && typeof report.assetId === "string" && typeof report.completedAt === "string" && typeof report.createdAt === "string")) {
    throw new Error("El expediente de metrología tiene una estructura no reconocida.");
  }
  return { ...result.data, values: workspace };
}
