import type { ActiveSession } from "@/lib/session-data";
import type { MeasurementAsset } from "@/lib/types";

export type MetrologyReportTemplate = "F-CA-51" | "F-CA-53" | "CALIBRATION";
export type MetrologyResult = "accepted" | "conditional" | "rejected";
export type InspectionResult = "accepted" | "not_accepted" | "na";

export interface ScaleVerificationValues {
  periodicity: string;
  inspector: string;
  visual: Record<string, InspectionResult>;
  stabilization: string[];
  eccentricityLoad: string;
  eccentricity: string[];
  repeatability: string[];
  indication: Array<{ reading: string; nominal: string; ascending: string }>;
  standards: string;
  observations: string;
}

export interface LengthVerificationValues {
  periodicity: string;
  inspector: string;
  visual: Record<string, InspectionResult>;
  initialTemperature: string;
  initialHumidity: string;
  finalTemperature: string;
  finalHumidity: string;
  units: string;
  measurements: Array<{ dimension: string; first: string; second: string; third: string; average: string }>;
  observations: string;
}

export interface CalibrationValues {
  reportDeliveryDate: string;
  certificates: MetrologyAttachment[];
  confirmedOk: true;
  provider?: string;
  certificate?: string;
  scope?: string;
  uncertainty?: string;
  observations?: string;
}

export interface MetrologyAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageBucket: string;
  storageObjectPath: string;
  uploadedAt: string;
}

export interface MetrologyReport {
  id: string;
  assetId: string;
  assetCode: string;
  template: MetrologyReportTemplate;
  completedAt: string;
  nextDueDate: string;
  result: MetrologyResult;
  performedBy: string;
  performedByUserId: string;
  signedAt: string;
  signatureDataUrl?: string;
  values: ScaleVerificationValues | LengthVerificationValues | CalibrationValues;
  createdAt: string;
}

export interface MetrologyWorkspaceState {
  assets: MeasurementAsset[];
  reports: MetrologyReport[];
}

export const scaleInspectionItems = ["Funciones", "Pantalla", "Batería / Eliminador", "Desplazamiento de escala", "Tipo de plato redondo / poligonal"] as const;
export const lengthInspectionItems = ["Tope fijo", "Husillo", "Trinquete", "Freno", "Cuerpo", "Cilindro", "Tambor", "Desplazamiento"] as const;
export const inspectionLabels: Record<InspectionResult, string> = { accepted: "✓ Aceptable", not_accepted: "X No aceptable", na: "N/A No aplica" };

export function getMetrologyReportTemplate(asset: MeasurementAsset): MetrologyReportTemplate {
  if (asset.activity === "calibration" || asset.isReferenceStandard) return "CALIBRATION";
  const source = [asset.measurementCategory, asset.measurementType, asset.name].filter(Boolean).join(" ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es");
  return /longitud|flexometro|cinta metrica|regla/.test(source) ? "F-CA-53" : "F-CA-51";
}

export function getMetrologyTemplateName(template: MetrologyReportTemplate) {
  if (template === "F-CA-51") return "Reporte de Verificación de Básculas · Rev. 1";
  if (template === "F-CA-53") return "Reporte de Verificación de Flexómetros y Cintas Métricas · Rev. 0";
  return "Entrega de certificados de calibración externa";
}

export function normalizeMetrologyWorkspace(value: Partial<MetrologyWorkspaceState> | null | undefined, fallbackAssets: MeasurementAsset[]): MetrologyWorkspaceState {
  return {
    assets: Array.isArray(value?.assets) ? value.assets : fallbackAssets,
    reports: Array.isArray(value?.reports) ? value.reports : [],
  };
}

export function buildReportIdentity(asset: MeasurementAsset, session: ActiveSession, template: MetrologyReportTemplate, completedAt: string, nextDueDate: string, createdAt = new Date().toISOString(), id = crypto.randomUUID()) {
  return {
    id: `MET-${asset.code}-${id}`,
    assetId: asset.id,
    assetCode: asset.code,
    template,
    completedAt,
    nextDueDate,
    performedBy: session.name,
    performedByUserId: session.authUserId ?? session.userId,
    signedAt: createdAt,
    createdAt,
  };
}

export function latestReportForAsset(reports: MetrologyReport[], assetId: string) {
  return reports.filter((report) => report.assetId === assetId).sort((a, b) => b.completedAt.localeCompare(a.completedAt) || b.createdAt.localeCompare(a.createdAt))[0];
}

export function calculateMetrologyNextDueDate(asset: Pick<MeasurementAsset, "frequencyDays" | "frequencyMonths">, completedAt: string) {
  if (!isMetrologyDate(completedAt)) return "";
  const frequency = asset.frequencyDays ?? asset.frequencyMonths;
  if (!Number.isInteger(frequency) || frequency < 1) return "";
  if (!asset.frequencyDays) {
    const completed = new Date(`${completedAt}T00:00:00Z`);
    const originalDay = completed.getUTCDate();
    const target = new Date(Date.UTC(completed.getUTCFullYear(), completed.getUTCMonth() + asset.frequencyMonths, 1));
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(originalDay, lastDay));
    return Number.isFinite(target.getTime()) ? target.toISOString().slice(0, 10) : "";
  }
  const completed = new Date(`${completedAt}T00:00:00Z`);
  completed.setUTCDate(completed.getUTCDate() + asset.frequencyDays);
  return Number.isFinite(completed.getTime()) ? completed.toISOString().slice(0, 10) : "";
}

export function isMetrologyDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function formatMetrologyDate(value: string, dateStyle: "medium" | "long" = "medium") {
  return isMetrologyDate(value)
    ? new Intl.DateTimeFormat("es-MX", { dateStyle, timeZone: "UTC" }).format(new Date(value + "T00:00:00Z"))
    : "Sin fecha";
}

export function publicReportForAsset(reports: MetrologyReport[], asset: MeasurementAsset) {
  const external = asset.activity === "calibration" || asset.isReferenceStandard;
  return latestReportForAsset(reports.filter(report => external ? report.template === "CALIBRATION" : report.template !== "CALIBRATION"), asset.id);
}
