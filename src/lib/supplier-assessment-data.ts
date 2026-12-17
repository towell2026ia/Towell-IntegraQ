import { sendFileForm } from "@/lib/repositories/direct-storage-upload";
import { validateSourceFile } from "@/lib/supplier-assessment-source";
export type SupplierAssessmentType = "supplier_audit" | "semiannual_evaluation" | "annual_evaluation" | "quality_evaluation" | "other";

export interface SupplierAssessment {
  id: string;
  supplierId: string;
  supplierCode: string;
  supplierName: string;
  siteId?: string;
  siteName?: string;
  assessmentType: SupplierAssessmentType;
  assessmentDate: string;
  evaluatorName?: string;
  score?: number;
  classification?: string;
  observations?: string;
  portalVisible: boolean;
  sourceFile?: { id: string; name: string; mimeType: string; sizeBytes: number };
  createdAt: string;
}

async function parseResponse<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok || !payload) throw new Error(payload?.error ?? "No fue posible completar la operación de evaluación.");
  return payload;
}

export async function loadSupplierAssessments(supplierId?: string) {
  const scope = supplierId ? "?supplier=" + encodeURIComponent(supplierId) : "";
  const response = await fetch("/api/suppliers/assessments" + scope, { cache: "no-store" });
  return parseResponse<{ assessments: SupplierAssessment[] }>(response);
}

export async function createSupplierAssessment(input: {
  supplierId: string; siteId?: string; assessmentType: SupplierAssessmentType; assessmentDate: string;
  evaluatorName?: string; score?: string; classification?: string; observations?: string;
  portalVisible: boolean; file?: File;
}) {
  const form = new FormData();
  Object.entries(input).forEach(([key, value]) => { if (key !== "file" && value !== undefined) form.set(key, String(value)); });
  if (input.file) {
    await validateSourceFile(input.file);
    form.set("file", input.file);
  }
  const response = await sendFileForm("/api/suppliers/assessments", form);
  return parseResponse<{ assessment: SupplierAssessment }>(response);
}

export async function getSupplierAssessmentFileUrl(assessmentId: string, download = false) {
  const response = await fetch(`/api/suppliers/assessments/${encodeURIComponent(assessmentId)}/file${download ? "?download=true" : ""}`, { cache: "no-store" });
  return parseResponse<{ signedUrl: string; expiresIn: number }>(response);
}

export async function getSupplierAssessmentOriginal(assessmentId: string, expectedBytes: number) {
  const { signedUrl } = await getSupplierAssessmentFileUrl(assessmentId, true);
  const response = await fetch(signedUrl, { cache: "no-store", redirect: "error" });
  if (!response.ok || !response.headers.get("content-disposition")?.startsWith("attachment")) {
    throw new Error("El archivo no está disponible.");
  }
  // Edge can reject response.blob() on large attachments even after HTTP 200.
  const bytes = await response.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength !== expectedBytes) throw new Error("No se recibió el archivo completo.");
  return new Blob([bytes], { type: response.headers.get("content-type") || "application/octet-stream" });
}

export function supplierAssessmentTypeLabel(type: SupplierAssessmentType) {
  return { supplier_audit: "Auditoría proveedor", semiannual_evaluation: "Evaluación semestral", annual_evaluation: "Evaluación anual", quality_evaluation: "Evaluación de calidad", other: "Otro" }[type];
}
