import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { periods, reportingModules, type ReportModule } from "./reporting-catalog";
import { assertRecoverySupabaseUrl } from "./supabase/recovery-guard";

const errors: Record<number, string> = {
  400: "Revisa los filtros o el cursor.",
  401: "Credencial no válida.",
  403: "Acceso denegado.",
  404: "Recurso no disponible.",
  405: "Solo se admite GET.",
  413: "Reduce el tamaño de página.",
  414: "Consulta demasiado larga.",
  429: "Límite de solicitudes alcanzado.",
  503: "Consulta no disponible.",
};
const moduleLinks: Record<ReportModule, string> = {
  indicators: "indicators",
  "indicator-results": "indicators",
  audits: "audits",
  "external-audits": "audits",
  "audit-programs": "audits",
  "supplier-audits": "suppliers",
  "corrective-actions": "corrective-actions",
  "action-plans": "corrective-actions",
  rncp: "suppliers",
  suppliers: "suppliers",
  "supplier-assessments": "suppliers",
  "supplier-evaluations": "suppliers",
  "customer-claims": "customers",
  "metrology-assets": "calibrations",
  calibrations: "calibrations",
  risks: "risks",
  documents: "documents",
  processes: "processes",
  departments: "organization",
  positions: "organization",
  improvements: "continuous-improvement",
};
const uuid = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
const bearer = new RegExp("^Bearer (iq_live_(" + uuid + ")\\.[a-f0-9]{64})$");
const uuidFilter = new RegExp("^" + uuid + "$");
const timestamp =
  /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/;
function validDay(v: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(v) &&
    !v.startsWith("0000") &&
    Number.isFinite(Date.parse(v)) &&
    new Date(v).toISOString().slice(0, 10) === v
  );
}
function valid(k: string, v: string) {
  switch (k) {
    case "from":
    case "to":
      return validDay(v);
    case "updatedSince":
      return timestamp.test(v) && validDay(v.slice(0, 10));
    case "date":
      return periods.some((p) => p === v);
    case "limit":
      return /^([1-9]\d?|100)$/.test(v);
    case "company":
    case "site":
    case "department":
    case "organization":
      return uuidFilter.test(v);
    case "status":
    case "process":
    case "id":
      return /^[\p{L}\p{N}_.: /-]{1,160}$/u.test(v);
    case "cursor":
      return /^[\w-]{1,1024}\.[\w-]{43}$/.test(v);
    default:
      return false;
  }
}

type Continuation = { after: string; lastId: string };
type Page = { status: number; items: { id: string }[]; cut: string; next: Continuation | null };
type Query = {
  client: string | null;
  proof: string | null;
  resource: string;
  filters: Record<string, string>;
  failure: number;
};
function signature(secret: string, scope: string, body: string) {
  return createHmac("sha256", secret)
    .update("reporting.v1\n" + scope + "\n" + body)
    .digest("base64url");
}
function parse(params: URLSearchParams, context: string, secret: string) {
  const filters: Record<string, string> = {};
  params.sort();
  for (const [key, value] of params) {
    if (!valid(key, value) || Object.hasOwn(filters, key)) return null;
    filters[key] = value;
  }
  if (filters.from && filters.to && filters.from > filters.to) return null;
  const cursor = filters.cursor;
  delete filters.cursor;
  const scope = context + JSON.stringify(filters);
  if (cursor) {
    const [body, mac] = cursor.split(".");
    if (!timingSafeEqual(Buffer.from(mac), Buffer.from(signature(secret, scope, body)))) return null;
    const { after, lastId, cut } = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    Object.assign(filters, { after, lastId, cut });
  }
  return { scope, filters };
}
async function queryPage(input: Query, secret: string): Promise<Page> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const apikey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !apikey || !url.startsWith("https://")) throw Error();
  assertRecoverySupabaseUrl(url);
  const response = await fetch(new URL("/rest/v1/rpc/iq_reporting_page", url), {
    method: "POST",
    headers: { apikey, "Content-Type": "application/json" },
    body: JSON.stringify({ ...input, gateway_secret: secret }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw Error();
  return response.json();
}

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
function reject(status: number) {
  return Response.json(
    { error: { status, message: errors[status] } },
    {
      status,
      headers: {
        ...headers,
        ...(status === 405 ? { Allow: "GET" } : {}),
        ...(status === 429 ? { "Retry-After": "60" } : {}),
        ...(status === 401 ? { "WWW-Authenticate": "Bearer" } : {}),
      },
    },
  );
}


/** Fixed, read-only aggregate endpoint. The DB bridge enforces the existing
 * Reporting gateway checks and whole-organization scope, then uses the
 * official IntegraQ calculation without modifying records or rules. */
async function readLinkedQuality(
  request: Request, url: URL, secret: string,
  match: RegExpExecArray | null, proof: string | null,
) {
  const day = url.searchParams.get("to");
  const validFilter = url.searchParams.size === 1 && day !== null && validDay(day);
  const failure = request.method !== "GET" ? 405 : url.search.length > 2048 ? 414 : validFilter ? 0 : 400;
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const apikey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!supabaseUrl || !apikey || !supabaseUrl.startsWith("https://")) return reject(503);
    assertRecoverySupabaseUrl(supabaseUrl);
    const response = await fetch(new URL("/rest/v1/rpc/iq_reporting_linked_quality", supabaseUrl), {
      method: "POST",
      headers: { apikey, "Content-Type": "application/json" },
      body: JSON.stringify({
        gateway_secret: secret, client: match?.[2] ?? null, proof,
        day: validFilter ? day : null, failure,
      }),
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
    });
    if (failure === 405) return reject(405);
    if (!response.ok) return reject(503);
    const page = await response.json();
    if (page.status !== 200) return reject(Object.hasOwn(errors, page.status) ? page.status : 503);
    if (!match || !validFilter || page.cut !== day || !page.verifiedAt) return reject(503);
    const { status: _status, ...result } = page;
    return Response.json({ version: "v1", module: "live-quality-indicators", ...result }, { headers });
  } catch {
    console.error("reporting.v1 unavailable", "live-quality-indicators");
    return reject(failure === 405 ? 405 : 503);
  }
}

// The reporting consumer never supplies a database identity or an RPC name.
export async function readReport(request: Request, resource: string) {
  const url = new URL(request.url);
  if (
    url.protocol !== "https:" ||
    (request.headers.has("x-forwarded-proto") && request.headers.get("x-forwarded-proto") !== "https")
  )
    return reject(403);
  const secret = process.env.INTEGRAQ_REPORTING_GATEWAY_SECRET;
  if (!secret || !/^[a-f0-9]{64}$/.test(secret)) return reject(503);
  const match = bearer.exec(request.headers.get("authorization") ?? "");
  const proof = match ? createHash("sha256").update(match[1]).digest("hex") : null;
  if (resource === "live-quality-indicators") return readLinkedQuality(request, url, secret, match, proof);
  const known = Object.hasOwn(reportingModules, resource);
  const failure = request.method !== "GET" ? 405 : url.search.length > 2048 ? 414 : 0;
  try {
    const parsed = !failure && match ? parse(url.searchParams, resource + ":" + proof, secret) : null;
    const page = await queryPage(
      {
        resource: known ? resource : "unknown",
        client: match?.[2] ?? null,
        proof,
        filters: parsed?.filters ?? {},
        failure: failure || (parsed ? 0 : 400),
      },
      secret,
    );
    if (failure === 405) return reject(405);
    if (page.status !== 200) return reject(Object.hasOwn(errors, page.status) ? page.status : 503);
    if (!parsed || !known || !match || !Array.isArray(page.items) || !page.cut) return reject(503);
    let nextCursor: string | null = null;
    if (page.next) {
      const body = Buffer.from(JSON.stringify({ ...page.next, cut: page.cut })).toString("base64url");
      nextCursor = body + "." + signature(secret, parsed.scope, body);
    }
    return Response.json(
      {
        version: "v1",
        module: resource,
        items: page.items.map((row) => ({
          ...row,
          links: {
            self: "/api/v1/reporting/" + resource + "?id=" + encodeURIComponent(row.id),
            module: "/#" + moduleLinks[resource as ReportModule],
          },
        })),
        page: { count: page.items.length, nextCursor, watermark: page.cut },
      },
      { headers },
    );
  } catch {
    // Never log the request, the upstream error or the request headers.
    console.error("reporting.v1 unavailable", known ? resource : "unknown");
    return reject(failure === 405 ? 405 : 503);
  }
}
