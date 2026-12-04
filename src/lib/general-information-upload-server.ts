import "server-only";
import { randomUUID } from "node:crypto";
import { createAdminClient } from "./supabase/admin";
import {
  GeneralInformationApiError,
  safeGeneralInformationObjectName,
  type GeneralInformationActor,
} from "./general-information-server";
import {
  GENERAL_INFORMATION_MAX_BATCH_FILES,
  validateGeneralInformationFile,
  validateGeneralInformationMetadata,
  type GeneralInformationDocumentInput,
} from "./general-information";

const bucket = "integraq-private";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function generalUploadCommand(
  actor: GeneralInformationActor,
  body: Record<string, unknown>,
) {
  const admin = createAdminClient();
  const id = String(body.id ?? "");
  if (!uuid.test(id))
    throw new GeneralInformationApiError(
      "Identificador de carga inválido.",
      400,
    );
  const meta = body.metadata as GeneralInformationDocumentInput | undefined;
  if (
    !meta ||
    typeof meta.name !== "string" ||
    !uuid.test(meta.folderId) ||
    validateGeneralInformationMetadata(meta)
  ) {
    throw new GeneralInformationApiError(
      "Revisa el nombre, la carpeta y la vigencia.",
      400,
    );
  }
  const folder = await admin
    .from("document_folders")
    .select("id")
    .eq("id", meta.folderId)
    .eq("workspace_id", actor.workspaceId)
    .is("archived_at", null)
    .is("deleted_at", null)
    .maybeSingle();
  if (folder.error)
    throw new GeneralInformationApiError(folder.error.message, 503);
  if (!folder.data)
    throw new GeneralInformationApiError(
      "La carpeta no está disponible para cargar.",
      403,
    );
  if (body.action === "resumeUpload") {
    let query = admin
      .from("general_information_uploads")
      .select("id,batch_id,ordinal,document_upload_batches!inner(total_count)")
      .eq("actor_id", actor.id)
      .eq("workspace_id", actor.workspaceId)
      .eq("folder_id", meta.folderId)
      .eq("registered", false)
      .eq("sha256", String(body.sha256))
      .eq("original_name", String(body.originalName));
    query = body.replaceId
      ? query.eq("replaces_id", String(body.replaceId))
      : query.is("replaces_id", null);
    const result = await query
      .order("id")
      .limit(GENERAL_INFORMATION_MAX_BATCH_FILES);
    if (result.error)
      throw new GeneralInformationApiError(result.error.message, 503);
    return {
      tickets: result.data.map((row) => {
        const batch = Array.isArray(row.document_upload_batches)
          ? row.document_upload_batches[0]
          : row.document_upload_batches;
        return {
          id: row.id,
          batchId: row.batch_id,
          ordinal: row.ordinal,
          total: batch.total_count,
        };
      }),
    };
  }
  if (body.action === "registerUpload" || body.action === "uploadFailed") {
    // Bind the submitted folder to the original reservation on retries, too.
    const intent = await admin
      .from("general_information_uploads")
      .select("id")
      .eq("id", id)
      .eq("actor_id", actor.id)
      .eq("workspace_id", actor.workspaceId)
      .eq("folder_id", meta.folderId)
      .maybeSingle();
    if (intent.error)
      throw new GeneralInformationApiError(intent.error.message, 503);
    if (!intent.data)
      throw new GeneralInformationApiError(
        "La reserva no corresponde a esta carpeta o sesión.",
        403,
      );
    const done = await admin.rpc("finish_general_information_upload", {
      p_id: id,
      p_actor: actor.id,
      p_workspace: actor.workspaceId,
      p_meta: {
        ...meta,
        name: meta.name.trim(),
        externalOrigin:
          meta.referenceType === "external"
            ? meta.externalOrigin?.trim() || null
            : null,
      },
      p_failure:
        body.action === "uploadFailed"
          ? String(body.reason || "Error de transferencia").slice(0, 400)
          : null,
    });
    if (done.error)
      throw new GeneralInformationApiError(done.error.message, 409);
    return done.data;
  }
  const batchId = String(body.batchId),
    total = Number(body.total),
    ordinal = Number(body.ordinal);
  const original = String(body.originalName ?? ""),
    size = Number(body.size),
    sha = String(body.sha256 ?? "");
  const mime = String(body.mime || "application/octet-stream"),
    previous = body.replaceId ? String(body.replaceId) : null;
  const settings = await admin.storage.getBucket(bucket);
  if (settings.error)
    throw new GeneralInformationApiError(
      "Storage no pudo consultar el límite de carga.",
      503,
    );
  const invalidFile = validateGeneralInformationFile(
    { name: original, size },
    settings.data.file_size_limit,
  );
  if (
    invalidFile ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    !/^[a-f0-9]{64}$/.test(sha) ||
    !uuid.test(batchId) ||
    !Number.isInteger(total) ||
    total < 1 ||
    total > GENERAL_INFORMATION_MAX_BATCH_FILES ||
    !Number.isInteger(ordinal) ||
    ordinal < 0 ||
    ordinal >= total ||
    (previous && (!uuid.test(previous) || total !== 1))
  ) {
    throw new GeneralInformationApiError(
      invalidFile || "Datos de carga inválidos.",
      400,
    );
  }
  const batchCreate = await admin
    .from("document_upload_batches")
    .upsert(
      {
        id: batchId,
        batch_code: (total > 1 ? "BULK-" : "UPLOAD-") + batchId,
        total_count: total,
        folder_id: total === 1 ? meta.folderId : null,
        created_by: actor.id,
        workspace_id: actor.workspaceId,
      },
      { onConflict: "id", ignoreDuplicates: true },
    );
  if (batchCreate.error)
    throw new GeneralInformationApiError(batchCreate.error.message, 503);
  const batch = await admin
    .from("document_upload_batches")
    .select("id,batch_code")
    .eq("id", batchId)
    .eq("total_count", total)
    .eq("created_by", actor.id)
    .eq("workspace_id", actor.workspaceId)
    .maybeSingle();
  if (batch.error)
    throw new GeneralInformationApiError(batch.error.message, 503);
  if (!batch.data)
    throw new GeneralInformationApiError(
      "El lote no corresponde a esta sesión.",
      403,
    );
  const load = () =>
    admin
      .from("general_information_uploads")
      .select("*")
      .eq("id", id)
      .eq("actor_id", actor.id)
      .eq("workspace_id", actor.workspaceId)
      .maybeSingle();
  let reservation = await load();
  if (reservation.error)
    throw new GeneralInformationApiError(reservation.error.message, 503);
  if (!reservation.data) {
    if (previous) {
      const prior = await admin
        .from("file_objects")
        .select("id")
        .eq("id", previous)
        .eq("folder_id", meta.folderId)
        .eq("workspace_id", actor.workspaceId)
        .eq("resource_type", "general_information_document")
        .eq("is_current", true)
        .is("deleted_at", null)
        .maybeSingle();
      if (prior.error)
        throw new GeneralInformationApiError(prior.error.message, 503);
      if (!prior.data)
        throw new GeneralInformationApiError(
          "El original ya no está vigente en la carpeta.",
          409,
        );
    }
    const path = [
      actor.workspaceId,
      "information-general",
      meta.folderId,
      randomUUID(),
      safeGeneralInformationObjectName(original),
    ].join("/");
    const insert = await admin
      .from("general_information_uploads")
      .upsert(
        {
          id,
          batch_id: batchId,
          ordinal,
          actor_id: actor.id,
          workspace_id: actor.workspaceId,
          folder_id: meta.folderId,
          object_path: path,
          original_name: original,
          size_bytes: size,
          mime_type: mime,
          sha256: sha,
          replaces_id: previous,
        },
        { onConflict: "id", ignoreDuplicates: true },
      );
    if (insert.error)
      throw new GeneralInformationApiError(insert.error.message, 503);
    reservation = await load();
  }
  const u = reservation.data;
  if (
    !u ||
    u.sha256 !== sha ||
    u.batch_id !== batchId ||
    u.ordinal !== ordinal ||
    u.folder_id !== meta.folderId ||
    u.replaces_id !== previous ||
    Number(u.size_bytes) !== size ||
    u.original_name !== original ||
    u.mime_type !== mime
  )
    throw new GeneralInformationApiError(
      "La reserva cambió. Vuelve a seleccionar el archivo.",
      409,
    );
  const response = {
    batchCode: batch.data.batch_code,
    path: u.object_path,
    bucket,
  };
  if (u.registered) return { ...response, registered: true };
  const storage = admin.storage.from(bucket);
  const stored = await admin.rpc("general_information_upload_size", {
    p_id: id,
    p_actor: actor.id,
    p_workspace: actor.workspaceId,
  });
  if (stored.error)
    throw new GeneralInformationApiError(
      "No se pudo verificar la reserva: " + stored.error.message,
      503,
    );
  if (stored.data != null) {
    if (Number(stored.data) !== size)
      throw new GeneralInformationApiError(
        "El tamaño almacenado difiere de la reserva.",
        409,
      );
    return { ...response, uploaded: true };
  }
  const signed = await storage.createSignedUploadUrl(u.object_path, {
    upsert: false,
  });
  if (signed.error)
    throw new GeneralInformationApiError(
      "Storage no autorizó la transferencia: " + signed.error.message,
      502,
    );
  return { ...response, token: signed.data.token };
}
