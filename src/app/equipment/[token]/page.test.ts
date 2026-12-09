import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import EquipmentPortalPage from "./page";
import { GET } from "@/app/api/metrology/public/[token]/report/route";

const asset = { id: "asset-1", code: "TEST-001", publicToken: "test-equipment", name: "Equipo de prueba",
  nextDueDate: "", lastCompletedAt: "", schedulePending: true };
const attachment = (id: string) => ({ id, fileName: id + ".pdf", storageObjectPath: "metrology/" + id, mimeType: "application/pdf" });
const report = (id: string, date: string, ids: string[]) => ({ id, assetId: asset.id, template: "CALIBRATION",
  createdAt: date, completedAt: date, performedBy: "Prueba", values: { certificates: ids.map(attachment) } });
const reports = [report("vigente", "2026-12-01", ["tercero"]), report("anterior", "2026-06-01", ["primero", "segundo"])];
vi.mock("@/lib/metrology-workspace-server", () => ({
  readMetrologyWorkspace: async () => ({ values: {
    assets: [asset, { ...asset, id: "retired", publicToken: "original-qr", obsolescence: { at: "2026-12-01", by: "admin", reason: "" } }],
    reports: [...reports, { ...reports[0], assetId: "retired", id: "archived" }],
  } }),
}));

const sign = vi.fn(async (path: string, _ttl: number, options?: { download: string }) => ({
  data: { signedUrl: "https://example.test/" + path + (options ? "?download=" + options.download : "") }, error: null,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const filters = new Map<string, string | null>();
      const query = { select: () => query, eq(key: string, value: string) { filters.set(key, value); return query; },
        is(key: string, value: null) { filters.set(key, value); return query; },
        async maybeSingle() {
          const id = filters.get("id");
          if (filters.get("category") !== asset.code || filters.get("resource_type") !== "metrology_calibration_certificate"
            || filters.get("bucket_id") !== "integraq-private" || filters.get("module_id") !== "calibrations" || filters.get("deleted_at") !== null) return { data: null };
          return { data: { bucket_id: "integraq-private", original_name: id + ".pdf", mime_type: "application/pdf", object_path: "metrology/" + id } };
        },
      };
      return query;
    },
    storage: { from: () => ({ createSignedUrl: sign }) },
  }),
}));

it("keeps the original QR and certificate available for retired equipment", async () => {
  const params = Promise.resolve({ token: "original-qr" });
  const html = renderToStaticMarkup(await EquipmentPortalPage({ params, searchParams: Promise.resolve({}) }));
  expect(html).toContain("Obsoleto");
  expect(html).toContain("Sin programación");
  expect(html).toContain("tercero.pdf");
  expect(html).toContain("/api/metrology/public/original-qr/report?report=archived");
});

it("shows both originals of a historical report and opens and downloads the one selected", async () => {
  const params = Promise.resolve({ token: asset.publicToken });
  const searchParams = Promise.resolve({ report: "anterior", file: "segundo" });
  const html = renderToStaticMarkup(await EquipmentPortalPage({ params, searchParams }));
  expect(html).toContain("Historial de informes");
  expect(html).toContain("primero.pdf");
  expect(html).toContain("<h2>segundo.pdf</h2>");
  expect(html).toContain("?report=vigente");
  expect(html).toContain("report=anterior&amp;file=segundo&amp;download=1");
  const route = (file: string, download = false) => GET(new Request("https://example.test/report?report=anterior&file=" + file + (download ? "&download=1" : "")), { params });
  expect((await route("primero")).headers.get("location")).toBe("https://example.test/metrology/primero");
  expect((await route("segundo", true)).headers.get("location")).toBe("https://example.test/metrology/segundo?download=segundo.pdf");
  expect((await route("tercero")).status).toBe(404);
});
