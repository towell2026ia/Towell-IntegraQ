import "server-only";
import { createHash } from "node:crypto";
import { createAdminClient } from "./supabase/admin";

// Only metadata passes through the hosted function. The route runs its own
// authorization checks before signing and again before recording the object.
export async function readUploadRequest(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    const form = await request.formData();
    const value = form.get("file");
    return { form, file: value instanceof File ? value : null, direct: null };
  }
  const body = await request.json();
  if (
    !body ||
    !["prepare", "register"].includes(body.step) ||
    !/^[0-9a-f-]{36}$/i.test(body.id) ||
    !/^[0-9a-f]{64}$/.test(body.sha256) ||
    !Number.isSafeInteger(body.size) ||
    body.size < 1 ||
    typeof body.name !== "string" ||
    typeof body.type !== "string" ||
    !body.fields ||
    typeof body.fields !== "object"
  )
    throw new Error("Datos de transferencia inválidos.");
  const form = new FormData();
  for (const [key, value] of Object.entries(body.fields))
    if (typeof value === "string" && key !== "file") form.set(key, value);
  return {
    form,
    file: {
      name: body.name as string,
      type: body.type as string,
      size: body.size as number,
    },
    direct: {
      step: body.step as "prepare" | "register",
      id: body.id as string,
      sha256: body.sha256 as string,
    },
  };
}

export function scopedUploadId(...parts: string[]) {
  const hash = createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    "4" + hash.slice(13, 16),
    "8" + hash.slice(17, 20),
    hash.slice(20, 32),
  ].join("-");
}

export async function signScopedUpload(path: string) {
  const bucket = "integraq-private";
  const result = await createAdminClient()
    .storage.from(bucket)
    .createSignedUploadUrl(path, { upsert: false });
  if (result.error) throw result.error;
  return Response.json(
    { bucket, path, token: result.data.token },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function verifyScopedUpload(
  path: string,
  size: number,
  sha256: string,
) {
  const storage = createAdminClient().storage.from("integraq-private");
  const info = await storage.info(path);
  if (info.error || Number(info.data?.size) !== size)
    throw new Error("El tamaño almacenado no coincide con el autorizado.");
  const object = await storage.download(path);
  if (object.error) throw object.error;
  const bytes = Buffer.from(await object.data.arrayBuffer());
  if (
    bytes.length !== size ||
    createHash("sha256").update(bytes).digest("hex") !== sha256
  )
    throw new Error("No se pudo verificar la integridad del archivo.");
  return bytes;
}
