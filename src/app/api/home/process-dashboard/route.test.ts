import { beforeEach, describe, expect, it, vi } from "vitest";
import { activeSession } from "@/lib/session-data";
import type { HomeActivity } from "@/lib/home-dashboard";
const state = vi.hoisted(() => ({ session: null as unknown, rows: {} as Record<string, Record<string, unknown>[]>, fail: "", disconnect: "", versionsReady: undefined as Promise<void> | undefined, pages: [] as { table: string; start: number; end: number }[], calls: [] as string[], authenticatedTables: [] as string[] }));
vi.mock("@/lib/supabase/auth-session", () => ({ getAuthenticatedSession: async () => state.session }));
function query(table: string) {
  state.calls.push(table);
  let rows = state.rows[table] ?? []; let count = rows.length;
  const sort: { key: string; asc: boolean }[] = [];
  const q = {
    select: () => q,
    abortSignal: () => { if (state.disconnect === table) throw new TypeError("fetch failed"); return q; },
    gte: (key: string, value: string) => { rows = rows.filter(r => Date.parse(String(r[key])) >= Date.parse(value)); return q; },
    lt: (key: string, value: string) => { rows = rows.filter(r => Date.parse(String(r[key])) < Date.parse(value)); return q; },
    lte: (key: string, value: string) => { rows = rows.filter(r => Date.parse(String(r[key])) <= Date.parse(value)); return q; },
    or: () => q,
    eq: (key: string, value: unknown) => { rows = rows.filter(r => r[key] === value); return q; },
    in: (key: string, values: unknown[]) => { rows = rows.filter(r => values.includes(key === "controlled_documents.process_id" ? state.rows.controlled_documents?.find(d => d.id === r.document_id)?.process_id : r[key])); return q; },
    is: (key: string, value: unknown) => { rows = rows.filter(r => (r[key] ?? null) === value); return q; },
    order: (key: string, options?: { ascending: boolean }) => { sort.push({ key, asc: options?.ascending ?? true }); return q; },
    range: (start: number, end: number) => {
      state.pages.push({ table, start, end });
      count = rows.length;
      rows = [...rows].sort((a,b) => {
        for (const { key, asc } of sort) {
          const comparison = String(a[key]).localeCompare(String(b[key]));
          if (comparison) return asc ? comparison : -comparison;
        }
        return 0;
      }).slice(start, end + 1);
      return q;
    },
    maybeSingle: async () => ({ data: rows[0], error: null }),
    then: async (resolve: (value: unknown) => unknown) => {
      if (table === "controlled_document_versions") await state.versionsReady;
      return resolve({ data: rows, count, error: state.fail === table ? { code: "failure" } : null });
    },
  }; return q;
}
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: (table: string) => { state.authenticatedTables.push(table); return query(table); }, rpc: async () => ({ data: true }), storage: { from: () => ({ createSignedUrls: async (paths: string[]) => ({ data: paths.map(path => ({ path, signedUrl: "https://test/image" })), error: null }) }) } }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: query, storage: { from: () => ({ createSignedUrls: async (paths: string[]) => ({ data: paths.map(path => ({ path, signedUrl: "https://test/image" })), error: null }) }) } }) }));
import { GET } from "./route";
beforeEach(() => {
  state.calls = []; state.authenticatedTables = []; state.fail = ""; state.pages = []; state.disconnect = ""; state.versionsReady = undefined;
  state.session = { ...activeSession, organizationId: "org", authUserId: "user", workspaceMode: "production" };
  state.rows = { home_sections: ["quality-policy", "document-status", "performance", "quality-objectives"].map(id => ({ id, active: true, visible_to_administrators: true })), profiles: [{ id: "user", status: "active", user_type: "administrator", organization_id: "org", workspace_mode: "production" }], processes: [{ id: "quality", name: "Calidad", organization_id: "org", active: true }, { id: "foreign", name: "Ajeno", organization_id: "other", active: true }] };
});
describe("API de Inicio: alcance en servidor", () => {
  it("administrador sólo recibe procesos de su organización", async () => {
    const response = await GET(new Request("https://test/api/home/process-dashboard"));
    expect(response.status).toBe(200);
    expect((await response.json()).dashboard.processScope.ids).toEqual(["quality"]);
    expect(state.authenticatedTables).toEqual(expect.arrayContaining(["controlled_documents", "indicator_definitions", "corrective_actions", "audits", "measurement_assets"]));
  });
  it("usuario interno sólo recibe sus procesos persistidos", async () => {
    state.session = { ...activeSession, organizationId: "org", authUserId: "user", userType: "Usuario interno", assignedModuleIds: ["home"], assignedProcessIds: ["foreign"] };
    state.rows.profiles[0].user_type = "internal";
    expect((await (await GET(new Request("https://test/api/home/process-dashboard"))).json()).dashboard.processScope.ids).toEqual([]);
  });
  it.each(["Cliente", "Proveedor"])("deniega el portal %s antes de usar credenciales privilegiadas", async userType => {
    state.session = { ...activeSession, organizationId: "org", authUserId: "user", userType };
    expect((await GET(new Request("https://test"))).status).toBe(403);
    expect(state.calls).toEqual([]);
  });
  it("deniega al interno sin Inicio", async () => {
    state.session = { ...activeSession, organizationId: "org", authUserId: "user", userType: "Usuario interno", assignedModuleIds: [], moduleActionPermissions: [] };
    expect((await GET(new Request("https://test"))).status).toBe(403);
  });
  it("un error no devuelve datos locales ni un catálogo parcialmente exitoso", async () => {
    state.fail = "processes";
    expect((await GET(new Request("https://test"))).status).toBe(503);
  });
  it("un filtro no permite pedir otra organización", async () => {
    const response = await GET(new Request("https://test/api/home/process-dashboard?processId=foreign&organization_id=other"));
    expect((await response.json()).dashboard.processScope.ids).toEqual([]);
  });
  it("carga más de una página sin truncar el conteo documental", async () => {
    state.rows.controlled_documents = Array.from({ length: 501 }, (_, i) => ({ id: `doc-${i}`, process_id: "quality", organization_id: "org", code: `DOC-${i}`, title: `Documento ${i}`, active: true, deleted_at: null }));
    state.rows.controlled_document_versions = state.rows.controlled_documents.map(d => ({ id: `v-${d.id}`, document_id: d.id, revision: 1, status: "current" }));
    const response = await GET(new Request("https://test"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.dashboard.documentMetrics.find((m: { id: string }) => m.id === "current").value).toBe(501);
    expect(state.authenticatedTables.filter(table => table === "controlled_documents")).toHaveLength(2);
  });
  it("comparte la misma imagen vigente con internos sin permiso de edición ni proceso documental", async () => {
    state.rows.controlled_documents = [{ id: "217affe6-5187-4d98-a588-d1e17d2347a8", organization_id: "org", process_id: "quality", title: "Política de Calidad", active: true, deleted_at: null }];
    state.rows.controlled_document_versions = [{ id: "version", document_id: "217affe6-5187-4d98-a588-d1e17d2347a8", revision: 1, status: "current", file_id: "file", file_name: "Política de Calidad.png", updated_at: "2026-11-03T12:00:00Z" }];
    state.rows.file_objects = [{ id: "file", bucket_id: "private", object_path: "image.png", mime_type: "image/png", deleted_at: null }];
    state.rows.controlled_documents.push({ ...state.rows.controlled_documents[0], id: "another-document" });
    state.rows.controlled_document_versions.push({ ...state.rows.controlled_document_versions[0], id: "another-version", document_id: "another-document", file: state.rows.file_objects[0] });
    state.rows.controlled_document_versions[0].file = state.rows.file_objects[0];
    const administrator = await (await GET(new Request("https://test?view=images"))).json();
    state.session = { ...activeSession, organizationId: "org", authUserId: "user", userType: "Usuario interno", assignedModuleIds: ["home"], assignedProcessIds: [] };
    state.rows.profiles[0].user_type = "internal";
    const internal = await (await GET(new Request("https://test?view=images"))).json();
    expect(internal.imageDocuments).toEqual(administrator.imageDocuments);
    expect(internal.imageDocuments).toHaveLength(1);
    expect(Object.keys(internal.imageUrls)).toEqual(["version"]);
    expect(state.calls).not.toContain("file_objects");
    expect(internal.dashboard).toBeUndefined();
    expect(state.calls).not.toContain("indicator_definitions");
  });
  it("un fallo documental conserva las demás fuentes y permite reintentar", async () => {
    state.fail = "controlled_documents";
    const body = await (await GET(new Request("https://test"))).json();
    expect(body.dashboard.unavailableSources).toContain("documents");
    expect(body.dashboard.kpis.find((item: { id: string }) => item.id === "current-documents").value).toBe("No disponible");
    expect(body.dashboard.kpis.find((item: { id: string }) => item.id === "open-actions").value).toBe("0");
  });
  it("una sección desactivada tampoco autoriza el acceso directo a sus imágenes", async () => {
    state.rows.home_sections = [];
    expect((await GET(new Request("https://test?view=images"))).status).toBe(403);
    expect(state.calls).not.toContain("file_objects");
  });
});

describe("Actividad reciente en Inicio", () => {
  const request = async (filters = "") => (await (await GET(new Request("https://test/api/home/process-dashboard" + filters))).json()).dashboard;
  const event = (id: number, target = "ac") => ({
    id: String(id), resource_type: "corrective_action", resource_id: target, organization_id: "org",
    user_name_snapshot: "Responsable", action: "Actualización", created_at: new Date(Date.UTC(2026, 5, 4, 0, id)).toISOString(),
  });
  beforeEach(() => {
    state.rows.home_sections.push({ id: "recent-activity", active: true, visible_to_administrators: true });
    state.rows.corrective_actions = [
      { id: "ac", organization_id: "org", process_id: "quality", owner_name: "Líder", status: "open", created_at: event(0).created_at },
      { id: "hidden", organization_id: "org", process_id: "foreign" },
      { id: "deleted", organization_id: "org", process_id: "quality", deleted_at: event(1).created_at },
    ];
    state.rows.audit_log = [event(1)];
  });
  it("acota antes del límite, mantiene el total y enlaza sólo registros autorizados", async () => {
    state.rows.audit_log = [
      ...Array.from({ length: 502 }, (_, i) => event(i + 20, "hidden")),
      { ...event(19), organization_id: "other" }, event(18, "deleted"),
      { ...event(17), resource_type: "other" }, ...Array.from({ length: 12 }, (_, i) => event(i)),
    ];
    const dashboard = await request();
    expect(dashboard.recentActivityCount).toBe(12);
    expect(dashboard.recentActivity.map((a: HomeActivity) => a.id)).toEqual(["11", "10", "9", "8", "7", "6", "5"]);
    expect(dashboard.recentActivity[0]).toMatchObject({ actor: "Responsable", description: "Actualización", module: "corrective-actions", targetId: "ac", occurredAt: event(11).created_at });
    expect(state.authenticatedTables.filter(t => t === "audit_log")).toHaveLength(1);
    expect(state.pages.filter(p => p.table === "audit_log")).toEqual([{ table: "audit_log", start: 0, end: 6 }]);
    expect(dashboard.unavailableSources).toEqual([]);
  });
  it("mantiene el periodo inclusivo y los filtros del expediente antes de tomar los siete", async () => {
    state.rows.audit_log.push(...Array.from({ length: 10 }, (_, i) => event(1440 + i)), event(1439));
    const dashboard = await request("?from=2026-06-04&to=2026-06-04&status=open");
    expect(dashboard.recentActivity.map((a: HomeActivity) => a.id)).toEqual(["1439", "1"]);
    expect((await request("?responsible=Otro")).recentActivity).toEqual([]);
    expect((await request("?module=documents")).recentActivity).toEqual([]);
    expect(state.calls.filter(t => t === "audit_log")).toHaveLength(1);
  });
  it("mezcla los lotes, respeta el ciclo documental y conserva decisiones semanales fuera del listado", async () => {
    state.rows.controlled_documents = Array.from({ length: 143 }, (_, i) => ({ id: "doc" + i, active: true, organization_id: "org", process_id: "quality" }));
    state.rows.document_lifecycle = [{ document_id: "doc0", lifecycle_status: "obsolete" }];
    state.rows.controlled_document_versions = [{ id: "v", revision: 1, status: "current", document_id: "doc1" }];
    const now = new Date().toISOString();
    state.rows.document_audit_log = [
      { id: "approval", document_id: "doc1", event_type: "VERSION_APPROVED", performed_at: now },
      ...Array.from({ length: 9 }, (_, i) => ({ id: "a" + i, document_id: "doc2", performed_at: now })),
      { id: "first", document_id: "doc142", event_type: "Entrega", performed_at: "2099-01-05T00:00:00Z", performed_by: "Calidad" },
      { id: "obsolete", document_id: "doc0", performed_at: "2099-01-06T00:00:00Z" },
    ];
    state.rows.audit_log.push({ ...event(3, "doc1"), resource_type: "controlled_document", created_at: "2099-01-04T00:00:00Z" });
    const dashboard = await request();
    expect(dashboard.recentActivityCount).toBe(13);
    expect(dashboard.recentActivity).toHaveLength(7);
    expect(dashboard.recentActivity[0]).toMatchObject({ actor: "Calidad", description: "Entrega", module: "documents", targetId: "doc142" });
    expect(dashboard.recentActivity[1].id).toBe("3");
    expect(dashboard.documentMetrics.find((m: { id: string }) => m.id === "current").detail).toBe("1 validados esta semana");
  });
  it("no espera revisiones sin filtros de versión ni adelanta eventos cuando el filtro las necesita", async () => {
    state.rows.controlled_documents = [{ id: "doc", process_id: "quality", organization_id: "org", active: true }];
    state.rows.controlled_document_versions = [{ id: "v1", document_id: "doc", status: "current", revision: 1 }];
    state.rows.document_audit_log = [{ id: "e1", document_id: "doc", performed_at: event(2).created_at }];
    let release!: () => void;
    state.versionsReady = new Promise<void>(resolve => { release = resolve; });
    const stream = await GET(new Request("https://test/api/home/process-dashboard", { headers: { Accept: "application/x-ndjson" } }));
    const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
    let dashboard = { pendingSources: ["activity"], recentActivityCount: 0, recentActivity: [] as HomeActivity[] };
    try {
      while (dashboard.pendingSources.includes("activity")) {
        const next = await reader.read();
        if (next.done) throw Error("La actividad no llegó");
        dashboard = { ...dashboard, ...JSON.parse(next.value) };
      }
      expect(dashboard.pendingSources).toContain("documents");
      expect(dashboard.recentActivityCount).toBe(2);
      expect(dashboard.recentActivity[0].targetId).toBe("doc");
    } finally {
      release();
    }
    while (!(await reader.read()).done) { /* drain the remaining updates */ }
    expect(state.calls.filter(t => t === "document_audit_log")).toHaveLength(2);
    expect((await request("?status=pending")).recentActivityCount).toBe(0);
    expect((await request("?status=current")).recentActivityCount).toBe(1);
  });
  it("no consulta una sección oculta, un proceso fuera de alcance ni un módulo no concedido", async () => {
    state.rows.profiles[0].user_type = "internal";
    state.session = { ...activeSession, userType: "Usuario interno", organizationId: "org", authUserId: "user", assignedModuleIds: ["home"], moduleActionPermissions: [], assignedProcessIds: ["quality"] };
    expect((await request()).recentActivity).toEqual([]);
    state.session = { ...state.session as object, assignedModuleIds: ["home","corrective-actions"], moduleActionPermissions: [{ moduleId: "corrective-actions", action: "view" }] };
    expect((await request("?processId=foreign")).recentActivity).toEqual([]);
    expect(state.calls).not.toContain("audit_log");
    expect((await request()).recentActivity).toHaveLength(1);
    state.rows.home_sections = [];
    expect((await request()).recentActivity).toEqual([]);
    expect(state.calls.filter(t => t === "audit_log")).toHaveLength(1);
  });
  it("distingue carga, cero eventos, fallo de red y recuperación sin bloquear los demás datos", async () => {
    state.rows.audit_log = [];
    const empty = await request();
    expect(empty.recentActivityCount).toBe(0);
    expect(empty.unavailableSources).toEqual([]);
    state.disconnect = "audit_log";
    const stream = await GET(new Request("https://test/api/home/process-dashboard", { headers: { Accept: "application/x-ndjson" } }));
    const patches = (await stream.text()).trim().split("\n").map(row => JSON.parse(row));
    expect(patches[0].pendingSources).toContain("activity");
    const final = Object.assign({}, ...patches);
    expect(final.pendingSources).toEqual([]);
    expect(final.unavailableSources).toEqual(["activity"]);
    expect(final.kpis.find((k: { id: string }) => k.id === "open-actions").value).toBe("1");
    state.disconnect = "";
    state.fail = "audit_log";
    const failure = await GET(new Request("https://test/api/home/process-dashboard"));
    expect(failure.status).toBe(503);
    expect((await failure.json()).dashboard.unavailableSources).toEqual(["activity"]);
    state.fail = "";
    state.rows.audit_log = [event(1)];
    const retry = await request();
    expect(retry.unavailableSources).toEqual([]);
    expect(retry.recentActivityCount).toBe(1);
  });
});
