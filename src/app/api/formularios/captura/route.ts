import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const hex = /^[a-f0-9]{64}$/;
const maxBytes = 128 * 1024;
function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: {
    "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff",
  } });
}

async function readBody(request: Request) {
  if (Number(request.headers.get("content-length")) > maxBytes) return null;
  const stream = request.body?.getReader();
  if (!stream) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await stream.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) { await stream.cancel(); return null; }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json"
    || request.headers.get("sec-fetch-site") === "cross-site") return reply({ error: "access" },403);
  const input = await readBody(request).catch(() => undefined);
  if (input === null) return reply({ error: "size" },413);
  if (!input || typeof input !== "object") return reply({ error: "invalid" },400);
  const { op, generation, key, id, proof, ticket, version, revision, values, operation } = input;
  if (!["open","read","draft","submit"].includes(op)
    || ![generation,id].every(x => typeof x === "string" && uuid.test(x))
    || ![key,proof].every(x => typeof x === "string" && hex.test(x))) return reply({ error:"access" },403);

  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!secret) return reply({ error:"network" },503);
  const keyHash = digest(key);
  const proofHash = digest(proof);
  // Only the server issues a version, bound to the sharing generation and this capture.
  const sign = (v: number) => createHmac("sha256",secret)
    .update(["forms-v1",generation,keyHash,id,proofHash,v].join(".")).digest("hex");
  const write = op === "submit" || op === "draft";
  if (write && (!Number.isSafeInteger(version) || version < 1 || typeof ticket !== "string" || !hex.test(ticket)
    || !timingSafeEqual(Buffer.from(ticket),Buffer.from(sign(version))))) return reply({error:"access"},403);
  if (write && (typeof operation !== "string" || !uuid.test(operation) || !values || typeof values !== "object"
    || Array.isArray(values) || (revision !== null && typeof revision !== "string"))) return reply({error:"invalid"},400);

  try {
    const address = request.headers.get("x-nf-client-connection-ip") || "shared";
    const { data, error } = await createAdminClient().rpc("iq_form_guest", {
      op, generation, key_hash:keyHash, rid:id, proof_hash:proofHash,
      bucket_id:parseInt(digest(address).slice(0,4),16),
      body:write ? {version,revision,values,operation} : {},
    }).abortSignal(AbortSignal.timeout(10000));
    if (error || !data) return reply({ error:"network" },503);
    if (data.error) {
      const status: Record<string,number> = {access:403,limit:429,invalid:422,conflict:409,registered:409,retired:410};
      return reply({error:data.error},status[data.error] ?? 400);
    }
    if (data.missing && op === "read") return reply({missing:true},404);
    if (data.id !== id) return reply({error:"network"},503);
    if (data.fields) data.ticket = sign(data.version);
    return reply(data);
  } catch {
    return reply({error:"network"},503);
  }
}
