"use client";

import { organizationChartFileUrl } from "@/lib/organization-chart-file-url";
import type { WorkspaceModuleId } from "@/lib/navigation";
import { createClient } from "@/lib/supabase/client";

const privateBucket = "integraq-private";
const maximumSize = 50 * 1024 * 1024;

export type PreviewStatus = "pending" | "processing" | "ready" | "error" | "not_required";

export interface AttachmentRecord {
  id: string;
  bucketId: string;
  objectPath: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number | null;
  moduleId: WorkspaceModuleId | null;
  processId: string | null;
  resourceType: string;
  resourceKey: string | null;
  category: string | null;
  version: number;
  isCurrent: boolean;
  replacesFileId: string | null;
  previewPath: string | null;
  previewStatus: PreviewStatus;
  previewGeneratedAt: string | null;
  previewError: string | null;
  uploadedBy: string;
  createdAt: string;
  deletedAt: string | null;
  deletedBy: string | null;
  displayName: string | null;
  validFrom: string | null;
  description: string | null;
}

interface AttachmentScope {
  moduleId: WorkspaceModuleId;
  resourceType: string;
  resourceKey: string;
  processId?: string;
}

export async function listAttachments(scope: AttachmentScope, includeHistory = false) {
  let query = createClient()
    .from("file_objects")
    .select("id,bucket_id,object_path,original_name,mime_type,size_bytes,module_id,process_id,resource_type,resource_key,category,version,is_current,replaces_file_id,preview_path,preview_status,preview_generated_at,preview_error,uploaded_by,created_at,deleted_at,deleted_by,display_name,valid_from,description")
    .eq("module_id", scope.moduleId)
    .eq("resource_type", scope.resourceType)
    .eq("resource_key", scope.resourceKey)
    .order("created_at", { ascending: false });
  if (!includeHistory) query = query.eq("is_current", true).is("deleted_at", null);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []).map(mapAttachment);
}

export async function listModuleAttachments(moduleId: WorkspaceModuleId, resourceType: string) {
  const { data, error } = await createClient().from("file_objects")
    .select("id,bucket_id,object_path,original_name,mime_type,size_bytes,module_id,process_id,resource_type,resource_key,category,version,is_current,replaces_file_id,preview_path,preview_status,preview_generated_at,preview_error,uploaded_by,created_at,deleted_at,deleted_by,display_name,valid_from,description")
    .eq("module_id", moduleId).eq("resource_type", resourceType).is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map(mapAttachment);
}

export async function uploadAttachment(
  scope: AttachmentScope,
  file: File,
  replace?: AttachmentRecord,
  metadata?: { displayName: string; validFrom: string; description: string },
) {
  if (!file.size || file.size > maximumSize) {
    throw new Error("El archivo debe pesar entre 1 byte y 50 MB.");
  }
  const supabase = createClient();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("La sesión expiró. Inicia sesión nuevamente.");
  if (scope.moduleId === "indicators" && scope.resourceType === "indicator_result") {
    await assertIndicatorCapture(supabase, scope);
  } else {
    await assertAdministrator(supabase, userData.user.id);
  }

  if(scope.resourceType==="root2cause_evidence"&&replace)throw new Error("Las evidencias Root2Cause se conservan; agrega una nueva versión como archivo distinto.");
  const rootEvidence=scope.moduleId==="corrective-actions"&&scope.resourceType==="root2cause_evidence";
  let cleanupTicket="";
  let reservedPath="";
  if(rootEvidence){
    const response=await fetch("/api/root2cause/evidence-upload",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key:scope.resourceKey,processId:scope.processId,fileName:file.name})});
    if(!response.ok)throw new Error("No se autorizó la reserva de evidencia.");
    const reservation=await response.json() as {path:string;ticket:string};reservedPath=reservation.path;cleanupTicket=reservation.ticket;
  }
  const attachmentId = crypto.randomUUID();
  const objectPath = rootEvidence ? reservedPath : [
    userData.user.id,
    "attachments",
    scope.moduleId,
    safeName(scope.resourceType),
    safeName(scope.resourceKey),
    attachmentId,
    safeName(file.name),
  ].join("/");
  const sha256 = await fileSha256(file);
  const uploaded = await supabase.storage.from(privateBucket).upload(objectPath, file, {
    cacheControl: "3600",
    contentType: file.type || "application/octet-stream",
    upsert: false,
  });
  if (uploaded.error) throw new Error("No fue posible cargar la evidencia.");

  if (replace) {
    const previous = await supabase.from("file_objects")
      .update({ is_current: false })
      .eq("id", replace.id)
      .eq("is_current", true);
    if (previous.error) {
      await supabase.storage.from(privateBucket).remove([objectPath]);
      throw new Error("No fue posible reemplazar la evidencia.");
    }
  }

  const mimeType = file.type || "application/octet-stream";
  const previewStatus: PreviewStatus = mimeType === "application/pdf" || mimeType.startsWith("image/")
    ? "not_required"
    : "pending";
  const result = await supabase.from("file_objects").insert({
    id: attachmentId,
    bucket_id: privateBucket,
    object_path: objectPath,
    original_name: file.name,
    mime_type: mimeType,
    size_bytes: file.size,
    sha256,
    process_id: scope.processId ?? null,
    module_id: scope.moduleId,
    audience: "internal",
    resource_type: scope.resourceType,
    resource_key: scope.resourceKey,
    category: replace?.category ?? `evidence:${crypto.randomUUID()}`,
    version: replace ? replace.version + 1 : 1,
    is_current: true,
    replaces_file_id: replace?.id ?? null,
    preview_status: previewStatus,
    uploaded_by: userData.user.id,
    ...(metadata ? { display_name: metadata.displayName, valid_from: metadata.validFrom, description: metadata.description } : {}),
  }).select("id").single();

  if (result.error) {
    if (rootEvidence) {
      let cleaned = false;
      try { const response = await fetch("/api/root2cause/evidence-upload",{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({ticket:cleanupTicket})});cleaned=response.ok; } catch { /* Report unresolved cleanup below. */ }
      throw new Error(cleaned?"No se registró la evidencia; el archivo nuevo fue retirado.":"No se registró la evidencia y la limpieza no se confirmó. Solicita conciliación administrativa; no repitas la carga.");
    }
    if (replace) await supabase.from("file_objects").update({ is_current: true }).eq("id", replace.id);
    await supabase.storage.from(privateBucket).remove([objectPath]);
    throw new Error("No fue posible registrar la evidencia.");
  }
  return result.data.id;
}

export async function softDeleteAttachment(attachment: AttachmentRecord, reason: string) {
  const normalizedReason = reason.trim();
  if (!normalizedReason) throw new Error("El motivo de eliminación es obligatorio.");
  const supabase = createClient();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("La sesión expiró. Inicia sesión nuevamente.");
  await assertAdministrator(supabase, userData.user.id);
  const { data, error } = await supabase.from("file_objects").update({
    deleted_at: new Date().toISOString(),
    deleted_by: userData.user.id,
    deletion_reason: normalizedReason,
    is_current: false,
  }).eq("id", attachment.id).is("deleted_at", null).select("id").maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("El servidor no confirmó el retiro del archivo. No se modificó el catálogo.");
}

export async function getAttachmentSignedUrl(
  attachment: AttachmentRecord,
  target: "original" | "preview" = "original",
) {
  const path = target === "preview" ? attachment.previewPath : attachment.objectPath;
  if (!path) return null;
  if (attachment.resourceType === "process_organization_chart") return organizationChartFileUrl(attachment.id, target);
  const { data, error } = await createClient().storage
    .from(attachment.bucketId || privateBucket)
    .createSignedUrl(path, 120);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}

export function mapAttachment(row: Record<string, unknown>): AttachmentRecord {
  return {
    id: String(row.id),
    bucketId: String(row.bucket_id),
    objectPath: String(row.object_path),
    originalName: String(row.original_name),
    mimeType: String(row.mime_type || "application/octet-stream"),
    sizeBytes: row.size_bytes == null ? null : Number(row.size_bytes),
    moduleId: (row.module_id || null) as WorkspaceModuleId | null,
    processId: row.process_id == null ? null : String(row.process_id),
    resourceType: String(row.resource_type),
    resourceKey: row.resource_key == null ? null : String(row.resource_key),
    category: row.category == null ? null : String(row.category),
    version: Number(row.version || 1),
    isCurrent: Boolean(row.is_current),
    replacesFileId: row.replaces_file_id == null ? null : String(row.replaces_file_id),
    previewPath: row.preview_path == null ? null : String(row.preview_path),
    previewStatus: String(row.preview_status || "pending") as PreviewStatus,
    previewGeneratedAt: row.preview_generated_at == null ? null : String(row.preview_generated_at),
    previewError: row.preview_error == null ? null : String(row.preview_error),
    uploadedBy: String(row.uploaded_by),
    createdAt: String(row.created_at),
    deletedAt: row.deleted_at == null ? null : String(row.deleted_at),
    deletedBy: row.deleted_by == null ? null : String(row.deleted_by),
    displayName: row.display_name == null ? null : String(row.display_name),
    validFrom: row.valid_from == null ? null : String(row.valid_from),
    description: row.description == null ? null : String(row.description),
  };
}

export function safeName(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-").slice(-140);
}

export async function fileSha256(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest)).map((value) => value.toString(16).padStart(2, "0")).join("");
}

async function assertAdministrator(
  supabase: ReturnType<typeof createClient>,
  userId: string,
) {
  const { data, error } = await supabase
    .from("profiles")
    .select("user_type,status")
    .eq("id", userId)
    .maybeSingle();
  if (error || data?.status !== "active" || data.user_type !== "administrator") {
    throw new Error("Solo el administrador puede cargar, editar o eliminar documentos.");
  }
}

async function assertIndicatorCapture(
  supabase: ReturnType<typeof createClient>,
  scope: AttachmentScope,
) {
  if (!scope.processId) {
    throw new Error("Este indicador no pertenece a uno de tus procesos asignados.");
  }
  const matched = /^([^:]+):(\d{4}):(Q[1-4])$/.exec(scope.resourceKey);
  if (!matched) throw new Error("El periodo de captura no está configurado.");
  const { data, error } = await supabase.rpc("indicator_capture_status", {
    requested_code: matched[1],
    requested_year: Number(matched[2]),
    requested_quarter: matched[3],
  });
  if (error) throw new Error("No fue posible validar el permiso de captura.");
  if (data === "process") {
    throw new Error("Este indicador no pertenece a uno de tus procesos asignados.");
  }
  if (data === "permission") {
    throw new Error("No tienes permiso para capturar resultados de este indicador.");
  }
  if (data !== "allowed") {
    throw new Error("El periodo de captura está cerrado. Consulta la fecha de apertura y cierre.");
  }
}
