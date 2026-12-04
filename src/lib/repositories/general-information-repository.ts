import { uploadSignedFile } from "./direct-storage-upload";
import type {
  GeneralInformationDocumentInput,
  GeneralInformationSnapshot,
  GeneralInformationUploadResult,
} from "@/lib/general-information";

async function readJson<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({}))) as T & {
    error?: string;
  };
  if (!response.ok)
    throw new Error(
      payload.error ||
        `HTTP ${response.status}: ${response.statusText || "Error al procesar la solicitud"}`,
    );
  return payload;
}

export async function fetchGeneralInformation(
  parameters: {
    folderId?: string;
    query?: string;
    referenceType?: string;
    validityStatus?: string;
    sort?: string;
    administrationView?: "active" | "deleted" | "history" | "audit";
  } = {},
) {
  const query = new URLSearchParams();
  if (parameters.folderId) query.set("folderId", parameters.folderId);
  if (parameters.query) query.set("q", parameters.query);
  if (parameters.referenceType)
    query.set("reference", parameters.referenceType);
  if (parameters.validityStatus)
    query.set("validity", parameters.validityStatus);
  if (parameters.sort) query.set("sort", parameters.sort);
  if (parameters.administrationView)
    query.set("view", parameters.administrationView);
  return readJson<GeneralInformationSnapshot>(
    await fetch(`/api/information-general?${query.toString()}`, {
      cache: "no-store",
    }),
  );
}

export async function createGeneralInformationFolder(input: {
  name: string;
  description?: string;
  parentFolderId?: string;
}) {
  return readJson(
    await fetch("/api/information-general", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "createFolder", ...input }),
    }),
  );
}

export async function patchGeneralInformation(input: Record<string, unknown>) {
  return readJson(
    await fetch("/api/information-general", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
}

export type UploadPhase =
  | "Preparando archivo"
  | "Cargando archivo"
  | "Verificando y registrando documento"
  | "Carga completada"
  | "Error de carga";
type Ticket = { id: string; batchId: string; total: number; ordinal: number };
type Grant = {
  path: string;
  bucket: string;
  token: string;
  uploaded?: boolean;
  registered?: boolean;
  batchCode: string;
};

async function command<T>(body: Record<string, unknown>) {
  return readJson<T>(
    await fetch("/api/information-general", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

export async function uploadGeneralInformation(
  files: File[],
  metadata: GeneralInformationDocumentInput[],
  progress?: (percent: number, phase: UploadPhase) => void,
  replaceDocumentId?: string,
): Promise<GeneralInformationUploadResult> {
  const batchId = crypto.randomUUID();
  const total = files.reduce((sum, file) => sum + file.size, 0);
  let batchCode = "",
    handled = 0;
  const results: GeneralInformationUploadResult["results"] = [];
  const plans: { file: File; sha256: string; ticket?: Ticket }[] = [];
  const used = new Set<string>();
  progress?.(0, "Preparando archivo");
  for (const [index, file] of files.entries()) {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      await file.arrayBuffer(),
    );
    const sha256 = Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    const { tickets } = await command<{ tickets: Ticket[] }>({
      action: "resumeUpload",
      id: batchId,
      metadata: metadata[index],
      originalName: file.name,
      replaceId: replaceDocumentId,
      sha256,
    });
    const ticket = tickets.find((candidate) => !used.has(candidate.id));
    if (ticket) used.add(ticket.id);
    plans.push({ file, sha256, ticket });
  }
  const fresh = plans.filter((plan) => !plan.ticket);
  fresh.forEach((plan, ordinal) => {
    plan.ticket = {
      id: crypto.randomUUID(),
      batchId,
      total: fresh.length,
      ordinal,
    };
  });
  for (const [index, plan] of plans.entries()) {
    const { file, sha256 } = plan;
    const ticket = plan.ticket!;
    const meta = metadata[index];
    const percent = (bytes: number) =>
      Math.round((100 * (handled + bytes)) / total);
    let prepared = false;
    let transferred = 0;
    try {
      const grant = await command<Grant>({
        action: "prepareUpload",
        ...ticket,
        metadata: meta,
        originalName: file.name,
        size: file.size,
        mime: file.type,
        sha256,
        replaceId: replaceDocumentId,
      });
      prepared = true;
      batchCode = grant.batchCode;
      if (!grant.uploaded && !grant.registered) {
        progress?.(percent(0), "Cargando archivo");
        await uploadSignedFile(file, grant, (bytes) => {
          transferred = bytes;
          progress?.(percent(bytes), "Cargando archivo");
        });
      }
      transferred = file.size;
      progress?.(percent(file.size), "Verificando y registrando documento");
      const result = await command<{
        ok: boolean;
        error?: string;
        existingDocumentId?: string;
      }>({ action: "registerUpload", id: ticket.id, metadata: meta });
      results.push({ index, ...result });
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : "Error al cargar el archivo";
      results.push({ index, ok: false, error: reason });
      if (prepared)
        await command({
          action: "uploadFailed",
          id: ticket.id,
          metadata: meta,
          reason,
        }).catch(() => undefined);
    }
    handled += transferred;
  }
  const successCount = results.filter((r) => r.ok).length;
  progress?.(
    Math.round((100 * handled) / total),
    successCount === files.length ? "Carga completada" : "Error de carga",
  );
  return {
    batchId: plans[0]?.ticket?.batchId ?? batchId,
    batchCode,
    results,
    successCount,
    failureCount: files.length - successCount,
  };
}

export async function getGeneralInformationFileUrl(
  documentId: string,
  disposition: "preview" | "download",
  originalForPreview = false,
) {
  const response = await fetch(
    `/api/information-general/documents/${encodeURIComponent(documentId)}/file?disposition=${disposition}${originalForPreview ? "&original=1" : ""}`,
    { cache: "no-store" },
  );
  return readJson<{ signedUrl: string }>(response);
}
