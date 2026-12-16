import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { supplierReadSession } from "./rncp/read-session.fixture";
import { getSupplierAssessmentOriginal } from "./supplier-assessment-data";
import { GET } from "@/app/api/suppliers/assessments/[assessmentId]/file/route";

const mocks = vi.hoisted(() => ({ session: vi.fn(), scoped: vi.fn(), download: vi.fn() }));
vi.mock("@/lib/supabase/auth-session", () => ({ getAuthenticatedSession: mocks.session }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.scoped }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ storage: { from: () => ({ download: mocks.download }) } }) }));
vi.mock("@/lib/access-policy", () => ({ canAccessModule: () => true }));

const assessment = { id: "a1", supplier_id: "supplier", site_id: "north", portal_visible: true, source_file_id: "f1" };
const file = {
  id: "f1", resource_id: "a1", resource_type: "supplier_assessment_source", bucket_id: "integraq-private",
  original_name: "Evaluación 1.pdf", object_path: "original/1", deleted_at: null,
};

function scopedClient(record = assessment, source = file) {
  return {
    from(table: string) {
      const row: Record<string, unknown> = table === "supplier_assessments" ? record : source;
      let matches = true;
      return {
        select() { return this; },
        eq(key: string, expected: unknown) { matches = matches && row[key] === expected; return this; },
        is(key: string, expected: unknown) { return this.eq(key, expected); },
        async maybeSingle() { return { data: matches ? row : null }; },
      };
    },
  };
}

function read(search = "") {
  return GET(new Request("https://integraq.test/api/suppliers/assessments/a1/file" + search), { params: Promise.resolve({ assessmentId: "a1" }) });
}

describe("Archivos privados de evaluaciones de proveedores", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue(supplierReadSession);
    mocks.scoped.mockReturnValue(scopedClient());
    mocks.download.mockResolvedValue({ data: new Blob(["PDF"], { type: "application/pdf" }) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("descarga los bytes de la evaluación solicitada con su nombre original y una segunda autorización", async () => {
    const request = vi.fn(async (path: string) => {
      const response = await read(new URL(path, "https://integraq.test").search);
      if (path.includes("content=1")) {
        expect(response.headers.get("Content-Disposition")).toBe("attachment; filename*=UTF-8''Evaluaci%C3%B3n%201.pdf");
      }
      return response;
    });
    vi.stubGlobal("fetch", request);
    const original = await getSupplierAssessmentOriginal("a1", 3);
    expect(await original.text()).toBe("PDF");
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      "/api/suppliers/assessments/a1/file?download=true",
      "/api/suppliers/assessments/a1/file?download=true&content=1",
    ]);
    expect(mocks.session).toHaveBeenCalledTimes(2);
    expect(mocks.download).toHaveBeenCalledExactlyOnceWith(file.object_path);
  });

  it("entrega un informe grande aunque Edge rechace la conversión directa a blob", async () => {
    const bytes = new Uint8Array(18_954_014);
    bytes.set([65, 44, 66]);
    bytes[bytes.length - 1] = 10;
    const response = new Response(bytes, { headers: { "Content-Disposition": "attachment", "Content-Type": "text/csv" } });
    vi.spyOn(response, "blob").mockRejectedValue(new TypeError("Failed to fetch"));
    const request = vi.fn().mockResolvedValueOnce(Response.json({ signedUrl: "/file?content=1" })).mockResolvedValueOnce(response);
    vi.stubGlobal("fetch", request);

    const original = await getSupplierAssessmentOriginal("a1", bytes.length);
    expect(original.size).toBe(bytes.length);
    expect(original.type).toBe("text/csv");
    expect(await original.slice(0, 3).text()).toBe("A,B");
    expect(await original.slice(-1).text()).toBe("\n");
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("vuelve a comprobar el permiso aunque el enlace ya se haya emitido", async () => {
    const link = await read();
    expect((await link.json()).signedUrl).toBe("/api/suppliers/assessments/a1/file?content=1");
    mocks.session.mockResolvedValue({ ...supplierReadSession, specificPermissions: { ...supplierReadSession.specificPermissions, "rncp.descargar_documentos": false } });
    expect((await read("?content=1")).status).toBe(403);
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it.each([["other", "north"], ["supplier", "south"]])("rechaza empresa o sucursal ajena (%s, %s)", async (companyId, siteId) => {
    mocks.session.mockResolvedValue({ userType: "Proveedor", externalParty: { companyId, siteId, kind: "supplier" } });
    expect((await read("?download=true&content=1")).status).toBe(403);
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it("no abre otro informe ni entrega contenido sin sesión", async () => {
    mocks.scoped.mockReturnValue(scopedClient(assessment, { ...file, resource_id: "a2" }));
    expect((await read("?content=1")).status).toBe(404);
    mocks.session.mockResolvedValue(null);
    expect((await read("?content=1")).status).toBe(401);
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it.each([Response.json({ error: "Archivo no disponible." }, { status: 503 }), new Response("login"),
    new Response("x", { headers: { "Content-Disposition": "attachment" } })])("evita descargar errores o contenido incompleto", async response => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ signedUrl: "/file?content=1" })).mockResolvedValueOnce(response));
    await expect(getSupplierAssessmentOriginal("a1", 3)).rejects.toThrow();
  });
});
