import type { ActiveSession } from "@/lib/session-data";
import type { MeasurementAsset } from "@/lib/types";

export type MetrologyReportTemplate = "F-CA-51" | "F-CA-53" | "CALIBRATION";
export type MetrologyResult = "accepted" | "conditional" | "rejected";
export type InspectionResult = "accepted" | "not_accepted" | "na";

export const scalePanItem = "Tipo de plato redondo / poligonal";
export const scalePanLabels = { round: "Redondo", polygonal: "Poligonal" } as const;

export interface ScaleVerificationValues {
  periodicity: string;
  inspector: string;
  visual: Record<string, InspectionResult | keyof typeof scalePanLabels>;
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

export const scaleInspectionItems = ["Funciones", "Pantalla", "Batería / Eliminador", "Desplazamiento de escala", scalePanItem] as const;
export const lengthInspectionItems = ["Tope fijo", "Husillo", "Trinquete", "Freno", "Cuerpo", "Cilindro", "Tambor", "Desplazamiento"] as const;
export const inspectionLabels: Record<InspectionResult, string> = { accepted: "✓ Aceptable", not_accepted: "X No aceptable", na: "N/A No aplica" };

export function getMetrologyReportTemplate(asset: MeasurementAsset): MetrologyReportTemplate {
  if (asset.activity === "calibration") return "CALIBRATION";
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

export function buildReportIdentity(asset: MeasurementAsset, session: ActiveSession, template: MetrologyReportTemplate, completedAt: string, nextDueDate: string) {
  const createdAt = new Date().toISOString();
  return {
    id: `MET-${asset.code}-${createdAt.replace(/\D/g, "").slice(0, 14)}`,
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

export function reportsForAsset(reports: MetrologyReport[], assetId: string) {
  return reports.filter((report) => report.assetId === assetId).sort((a, b) => b.completedAt.localeCompare(a.completedAt) || b.createdAt.localeCompare(a.createdAt));
}

export function latestReportForAsset(reports: MetrologyReport[], assetId: string) {
  return reportsForAsset(reports, assetId)[0];
}

export function selectMetrologyDocument(reports: MetrologyReport[], assetId: string, reportId: string | null, fileId: string | null) {
  const history = reportsForAsset(reports, assetId);
  const report = reportId === null ? history[0] : history.find(item => item.id === reportId);
  if (!report) return null;
  const files = "certificates" in report.values && Array.isArray(report.values.certificates) ? report.values.certificates : [];
  const file = fileId === null ? files[0] : files.find(item => item.id === fileId);
  if (fileId !== null && !file) return null;
  return { history, report, files, file };
}

export function calculateMetrologyNextDueDate(asset: MeasurementAsset, completedAt: string) {
  if (!asset.frequencyDays) {
    const completed = new Date(`${completedAt}T00:00:00Z`);
    const originalDay = completed.getUTCDate();
    const target = new Date(Date.UTC(completed.getUTCFullYear(), completed.getUTCMonth() + asset.frequencyMonths, 1));
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(originalDay, lastDay));
    return target.toISOString().slice(0, 10);
  }
  const completed = new Date(`${completedAt}T00:00:00Z`);
  completed.setUTCDate(completed.getUTCDate() + asset.frequencyDays);
  return completed.toISOString().slice(0, 10);
}
