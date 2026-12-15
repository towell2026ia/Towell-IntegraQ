import { Upload } from "tus-js-client";

export async function uploadSignedFile(
  file: File,
  grant: { bucket: string; path: string; token: string },
  onProgress: (bytes: number) => void,
  signal?: AbortSignal,
) {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
  const endpoint = new URL("/storage/v1/upload/resumable/sign", base);
  const fingerprint =
    "integraq-tus:" + endpoint.origin + ":" + grant.bucket + ":" + grant.path;
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const finished = new Promise<void>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  const upload = new Upload(file, {
    endpoint: endpoint.href,
    chunkSize: 6 * 1024 * 1024,
    retryDelays: [0, 1000, 3000, 5000],
    headers: { apikey: key, "x-signature": grant.token },
    metadata: {
      bucketName: grant.bucket,
      objectName: grant.path,
      contentType: file.type || "application/octet-stream",
      cacheControl: "3600",
    },
    fingerprint: async () => fingerprint,
    removeFingerprintOnSuccess: true,
    onProgress,
    onSuccess: () => resolve(),
    onError: (error) => {
      const response =
        "originalResponse" in error ? error.originalResponse : null;
      if (response) {
        const body = response.getBody();
        let message = body;
        try {
          const json = JSON.parse(body);
          message = json.message || json.error || body;
        } catch {
          /* TUS also sends plain text. */
        }
        reject(
          new Error(
            "Storage (HTTP " +
              response.getStatus() +
              "): " +
              String(message).slice(0, 350),
          ),
        );
      } else
        reject(
          new Error(
            "Transferencia interrumpida. Reintenta para continuar la carga.",
          ),
        );
    },
  });
  const previous = await upload.findPreviousUploads();
  const resumable = previous.find(
    (item) =>
      item.uploadUrl && new URL(item.uploadUrl).origin === endpoint.origin,
  );
  if (resumable) upload.resumeFromPreviousUpload(resumable);
  signal?.throwIfAborted();
  function cancel() {
    void upload.abort();
    reject(new DOMException("Transferencia cancelada", "AbortError"));
  }
  signal?.addEventListener("abort",cancel,{once:true});
  try {
    upload.start();
    return await finished;
  } finally {
    signal?.removeEventListener("abort",cancel);
  }
}

const pendingForms = new WeakMap<
  File,
  Map<string, { id: string; transferred: boolean }>
>();
export async function sendFileForm(url: string, form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File) || file.size <= 4 * 1024 * 1024)
    return fetch(url, { method: "POST", body: form });
  const fields = Object.fromEntries(
    Array.from(form.entries()).filter(([key]) => key !== "file"),
  );
  const scope = JSON.stringify([url, fields]);
  const pending = pendingForms.get(file) ?? new Map();
  pendingForms.set(file, pending);
  const ticket = pending.get(scope) ?? {
    id: crypto.randomUUID(),
    transferred: false,
  };
  pending.set(scope, ticket);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    await file.arrayBuffer(),
  );
  const sha256 = Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const send = (step: string) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fields,
        step,
        id: ticket.id,
        name: file.name,
        type: file.type,
        size: file.size,
        sha256,
      }),
    });
  if (!ticket.transferred) {
    const prepared = await send("prepare");
    if (!prepared.ok) return prepared;
    await uploadSignedFile(file, await prepared.json(), () => {});
    ticket.transferred = true;
  }
  const result = await send("register");
  if (result.ok) pending.delete(scope);
  return result;
}
