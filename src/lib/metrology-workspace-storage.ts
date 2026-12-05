import type { MetrologyWorkspaceState } from "@/lib/metrology-report-data";
import type { MetrologyReport, MetrologyAttachment } from "@/lib/metrology-report-data";
import type { MeasurementAsset } from "@/lib/types";
import { createClient } from "@/lib/supabase/client";

export class EquipmentConflict extends Error {
  constructor(message: string, readonly current: MeasurementAsset) { super(message); }
}

async function parseResponse<T>(request: Promise<Response>): Promise<T> {
  let response: Response;
  try { response = await request; }
  catch { throw new Error("Se perdió la conexión. Conserva el formulario abierto y vuelve a intentar."); }
  const body = await response.json().catch(() => null);
  if (response.status === 409 && body?.current) throw new EquipmentConflict(body.error, body.current);
  if (!response.ok || !body) throw new Error(body?.error || "El servidor no confirmó la operación. Conserva el formulario abierto y vuelve a intentar.");
  return body as T;
}

export async function loadMetrologyWorkspace() {
  return parseResponse<{ workspace: MetrologyWorkspaceState; updatedAt: string; storage: "supabase" }>(fetch("/api/metrology/workspace", { cache: "no-store" }));
}

export async function saveMetrologyAsset(before: MeasurementAsset | null, asset: MeasurementAsset, report?: MetrologyReport) {
  return parseResponse<{ workspace: MetrologyWorkspaceState; updatedAt: string }>(fetch("/api/metrology/workspace", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ before, asset, report }) }));
}

interface CertificateUpload { objectPath: string; fileName: string; mimeType: string; sizeBytes: number; sha256: string }
const uploadedFiles = new WeakMap<File, { scope: string; candidate: CertificateUpload }>();

export async function uploadCalibrationCertificates(files: File[], asset: MeasurementAsset): Promise<MetrologyAttachment[]> {
  if (!files.length) throw new Error("Adjunta al menos un certificado de calibración.");
  if (files.length > 10) throw new Error("Puedes adjuntar hasta 10 certificados por cierre.");
  const maximumFileSize = 20 * 1024 * 1024;
  if (files.some((file) => !file.size || file.size > maximumFileSize)) throw new Error("Cada certificado debe pesar entre 1 byte y 20 MB.");
  if (files.some((file) => !certificateMimeType(file))) throw new Error("Los certificados deben ser archivos PDF, PNG, JPG o WEBP.");
  const supabase = createClient();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("La sesión expiró. Inicia sesión nuevamente.");
  const candidates: CertificateUpload[] = [];
  const scope = JSON.stringify([userData.user.id, asset.id, asset.code]);
  for (const file of files) {
    const cached = uploadedFiles.get(file);
    if (cached?.scope === scope) { candidates.push(cached.candidate); continue; }
    const mimeType = certificateMimeType(file);
    if (!mimeType) throw new Error("Tipo de certificado no permitido.");
    const objectPath = `${userData.user.id}/metrology/${safeObjectName(asset.id)}/${Date.now()}-${crypto.randomUUID()}-${safeObjectName(file.name)}`;
    const storage = await supabase.storage.from("integraq-private").upload(objectPath, file, { cacheControl: "3600", contentType: mimeType, upsert: false });
    if (storage.error) throw new Error("No se pudo subir el certificado. Revisa tu conexión y vuelve a intentar.");
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    const sha256 = Array.from(new Uint8Array(digest)).map((value) => value.toString(16).padStart(2, "0")).join("");
    const candidate = { objectPath, fileName: file.name, mimeType, sizeBytes: file.size, sha256 };
    uploadedFiles.set(file, { scope, candidate });
    candidates.push(candidate);
  }
  const response = await parseResponse<{ attachments: MetrologyAttachment[] }>(fetch("/api/metrology/workspace", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId: asset.id, files: candidates }) }));
  return response.attachments;
}

function certificateMimeType(file: File) {
  if (["application/pdf", "image/png", "image/jpeg", "image/webp"].includes(file.type)) return file.type;
  const extension = file.name.toLocaleLowerCase("en-US").split(".").pop();
  return extension === "pdf" ? "application/pdf" : extension === "png" ? "image/png" : ["jpg", "jpeg"].includes(extension ?? "") ? "image/jpeg" : extension === "webp" ? "image/webp" : "";
}

function safeObjectName(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(-140);
}
