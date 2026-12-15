import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { RncpReport } from "@/lib/rncp-data";
import { supplierReadSession } from "@/lib/rncp/read-session.fixture";
import type { ActiveSession } from "@/lib/session-data";
const fixture = vi.hoisted(() => ({ reports: [] as RncpReport[], loading: false, error: "", ownershipVerified: false }));
vi.mock("@/hooks/use-rncp-reports", () => ({ useRncpReports: () => ({ ...fixture, refresh: vi.fn() }) }));
vi.mock("@/hooks/use-external-companies", () => ({ useExternalCompanies: () => ({ hasLoaded: true, companies: [
  { id: "supplier-a", code: "TEST-A", name: "Synthetic supplier", kind: "supplier", active: true, ownershipVerified: fixture.ownershipVerified },
], loading: false, error: "", refresh: vi.fn() }) }));
vi.mock("@/hooks/use-supplier-audits", () => ({ useSupplierAudits: () => ({
  data: {
    suppliers: [{ id: "supplier-a", contact_email: "quality@example.test", metadata: {} }],
    events: [], files: [], results: [], canManage: true, administrator: true,
  },
  loading: false, error: "", refresh: vi.fn(),
}) }));
vi.mock("@/lib/session-data", async importOriginal => ({ ...await importOriginal<object>(), isAdministrator: () => true, isDemoSession: () => false }));
vi.mock("@/lib/module-permissions", () => ({ canPerformModuleAction: () => true }));
vi.mock("./document-preview-viewer", () => ({ DocumentPreviewViewer: () => null }));
import { SuppliersModule } from "./suppliers-module";
const year = new Date().getFullYear();
function report(id: string, historicalStatus = "Cerrado", reportDate: string | undefined = year+"-03-10"): RncpReport {
  return { id, reportDate, folio: id, supplierId: "supplier-a", origin: "historical", historicalStatus,
    status: historicalStatus === "Cerrado" ? "closed" : "in_progress", late: historicalStatus === "Tarde",
    portalVisible: false, history: [], actions: [], createdAt: "2026-01-01", updatedAt: "2026-01-01" };
}
const render = () => renderToStaticMarkup(createElement(SuppliersModule, { session: { ...supplierReadSession, userType: "Administrador", authUserId: "synthetic-admin", organizationId: "org-a" } as ActiveSession }));
describe("supplier effectiveness card", () => {
  it.each([true, false])("omits ownership UI and keeps supplier actions scoped when ownershipVerified=%s", (verified) => {
    fixture.ownershipVerified = verified;
    fixture.reports = [report("linked"), { ...report("other"), supplierId: "supplier-b" }];
    const html = render();
    expect(html).not.toMatch(/titularidad|name="reference"/i);
    expect(html.includes("Editar proveedor")).toBe(verified);
    expect(html.includes("Desactivar proveedor")).toBe(verified);
    expect(html).toContain("Consultar expediente RNCP");
    expect(html).toContain("RNCP</small><strong>1</strong>");
    expect(html).toContain("quality@example.test");
    expect(html).toContain("Editar contactos");
  });
  it("shows only the current year percentage and keeps undated and older reports out of the denominator", () => {
    fixture.reports = [report("1"), report("2"), report("3"), report("4", "Tarde"), report("old", "Tarde", (year-1)+"-02-01"), { ...report("undated"), reportDate: undefined }];
    fixture.loading = false; fixture.error = "";
    const html = render();
    expect(html).toContain("Efectividad RNCP</small><strong>75 %");
    expect(html).not.toContain("cerrados /");
    expect(html).toContain("Año RNCP");
    expect(html).toContain(String(year-1));
    expect(html).not.toContain("4 evaluables");
  });
  it("shows Sin RNCP evaluables rather than Pendiente without eligible rows", () => {
    fixture.reports = [report("1", "En Proceso")];
    expect(render()).toContain("Sin RNCP evaluables");
  });
  it("does not turn unavailable data into a calculated percentage or empty evaluated set", () => {
    fixture.loading = false; fixture.error = "Read denied";
    expect(render()).toContain("Efectividad RNCP</small><strong>No disponible");
    fixture.error = ""; fixture.loading = true;
    expect(render()).toContain("Cargando efectividad");
    fixture.loading = false;
  });
});
