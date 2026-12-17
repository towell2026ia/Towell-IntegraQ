import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/suppliers/assessments/route";
import { GET as file } from "@/app/api/suppliers/assessments/[assessmentId]/file/route";
import { supplierReadSession } from "./rncp/read-session.fixture";

const mock = vi.hoisted(() => ({ session: vi.fn(), download: vi.fn() }));
vi.mock("@/lib/scoped-direct-upload-server", () => ({}));
vi.mock("@/lib/supabase/auth-session", () => ({ getAuthenticatedSession: mock.session }));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => ({ from }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from(table: string) {
      expect(["organizations", "external_company_sites"]).toContain(table);
      return from(table);
    },
    storage: { from: () => ({ download: mock.download }) },
  }),
}));

const internal = { ...supplierReadSession, assignedModuleIds: ["suppliers"] };
const external = {
  userType: "Proveedor", externalParty: { kind: "supplier", companyId: "a", siteId: "north" },
  specificPermissions: { "portal_proveedores.acceder": true },
};
const open = {
  id: "open", supplier_id: "a", site_id: "north", assessment_type: "semiannual_evaluation",
  assessment_date: "2026-06-19", score: 95, classification: "Confiable", portal_visible: true,
  source_file_id: "open-file", audit_event_id: null,
};
const results = [
  open,
  { ...open, id: "second", site_id: "south" },
  { ...open, id: "other", supplier_id: "b", site_id: "elsewhere" },
  { ...open, id: "internal", portal_visible: false },
  { ...open, id: "general", site_id: null, source_file_id: null },
  { ...open, id: "calendar", audit_event_id: "event", assessment_type: "supplier_audit" },
  { ...open, id: "invalid", site_id: "elsewhere" },
].map(row => ({ ...row, source_file_id: row.source_file_id && row.id + "-file" }));
const tables: Record<string, Record<string, unknown>[]> = {
  supplier_assessments: results,
  organizations: ["a", "b"].map(id => ({ id, kind: "supplier", name: "Mismo nombre" })),
  external_company_sites: ["north", "south", "elsewhere"].map(id => ({
    id, name: "Misma planta", company_id: id === "elsewhere" ? "b" : "a",
  })),
  file_objects: results.map(r => ({
    id: r.source_file_id, resource_id: r.id, object_path: r.id + ".pdf", original_name: r.id + ".pdf",
    external_organization_id: r.supplier_id, external_site_id: r.site_id, size_bytes: 3, mime_type: "application/pdf",
    deleted_at: null, resource_type: "supplier_assessment_source", bucket_id: "integraq-private",
  })),
};

// Deliberately return all rows unless the route adds its own scope, independent of RLS.
function from(table: string) {
  let data = tables[table];
  return {
    select() { return this; },
    eq(k: string, v: unknown) { data = data.filter(row => row[k] === v); return this; },
    is(k: string, v: unknown) { return this.eq(k, v); },
    in(k: string, values: string[]) { data = data.filter(row => values.includes(String(row[k]))); return this; },
    order() { return this; },
    or(expr: string) {
      expect(expr).toBe("site_id.is.null,site_id.eq.north");
      data = data.filter(row => row.site_id === null || row.site_id === "north");
      return this;
    },
    async maybeSingle() { return { data: data[0] }; },
    then(resolve: (result: unknown) => void) { resolve({ data }); },
  };
}

const list = (scope = "") => GET(new Request("https://integraq.test/api/suppliers/assessments" + scope));
const download = (id: string) => file(new Request("https://integraq.test/file?content=1&download=true"), {
  params: Promise.resolve({ assessmentId: id }),
});

describe("Expediente y portal de evaluaciones", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.session.mockResolvedValue(external);
    mock.download.mockResolvedValue({ data: new Blob(["PDF"]) });
  });

  it("conserva los resultados de cada sucursal y excluye los del calendario y los vínculos inválidos", async () => {
    mock.session.mockResolvedValue(internal);
    const all = (await (await list()).json()).assessments;
    const rows = (await (await list("?supplier=a")).json()).assessments;
    expect(rows).toEqual(all.filter((row: {supplierId: string}) => row.supplierId === "a"));
    expect(rows.map((r: {id:string}) => r.id)).toEqual(["open", "second", "internal", "general"]);
    expect(rows[0]).toMatchObject({ siteId: "north", score: 95, assessmentType: "semiannual_evaluation", sourceFile: { name: "open.pdf" } });
    expect(rows[1]).toMatchObject({ siteId: "south", sourceFile: { name: "second.pdf" } });
  });

  it("un filtro del navegador no amplía el acceso de una sucursal", async () => {
    const { assessments } = await (await list()).json();
    expect(assessments.map((r: {id:string}) => r.id)).toEqual(["open", "general"]);
    expect(assessments[1].sourceFile).toBeUndefined();
    expect((await (await list("?supplier=b")).json()).assessments).toEqual([]);
    expect(await (await download("open")).text()).toBe("PDF");
    expect(mock.download).toHaveBeenCalledExactlyOnceWith("open.pdf");
  });

  it.each(["internal", "second", "other"])("deniega el archivo directo de %s", async id => {
    expect((await download(id)).status).toBe(403);
    expect(mock.download).not.toHaveBeenCalled();
  });

  it("respeta la denegación de acceso al portal y al histórico interno", async () => {
    mock.session.mockResolvedValue({ ...external, specificPermissions: { "portal_proveedores.acceder": false } });
    expect((await list()).status).toBe(403);
    expect((await download("open")).status).toBe(403);
    mock.session.mockResolvedValue({ ...internal, specificPermissions: { ...internal.specificPermissions, "rncp.consultar_historicos": false } });
    expect((await list("?supplier=a")).status).toBe(403);
  });

  it("permite leer la evaluación sin revelar el adjunto a quien no puede consultar documentos", async () => {
    mock.session.mockResolvedValue({ ...internal, specificPermissions: { ...internal.specificPermissions, "rncp.consultar_documentos": false } });
    const { assessments } = await (await list("?supplier=a")).json();
    expect(assessments[0].score).toBe(95);
    expect(assessments[0].sourceFile).toBeUndefined();
    expect((await download("open")).status).toBe(403);
  });
});
