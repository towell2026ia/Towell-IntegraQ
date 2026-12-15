import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SupplierAuditCalendar, SupplierAuditDialog, SupplierAuditProfile } from "./supplier-audit-calendar";
import type { SupplierAuditDirectory } from "@/hooks/use-supplier-audits";
import type { AuditWorkspace } from "@/lib/supplier-audits/model";

vi.mock("./document-preview-viewer", () => ({ DocumentPreviewViewer: () => null }));
function directory(canManage: boolean, administrator = false): SupplierAuditDirectory {
  return { data: { events: [], results: [], files: [], history: [], canManage, administrator,
    suppliers: [{ id: "supplier-real-id", code: "PR00001", name: "Synthetic supplier", active: true, owning_organization_id: null, contact_name: null, contact_email: null, metadata: {}, updated_at: "2026-11-06T12:00:00Z" }],
  } satisfies AuditWorkspace, loading: false, error: "", refresh: vi.fn() };
}
afterEach(() => vi.useRealTimers());

describe("supplier dossier contacts", () => {
  const renderProfile = (source: SupplierAuditDirectory) => renderToStaticMarkup(createElement(SupplierAuditProfile, {
    supplierId: "supplier-real-id", directory: source, onOpen: vi.fn(),
  }));

  it("shows recorded roles and details without giving the reader editing controls", () => {
    const source = directory(false);
    source.data!.suppliers[0].metadata.supplierQualityContacts = {
      notificationName: "Quality", email: "quality@example.test", emailVerified: true, phone: "12345",
      alternateName: "Purchasing", alternateEmail: "purchasing@example.test", alternatePhone: "67890",
    };
    const html = renderProfile(source);
    for (const text of ["Contacto principal", "Quality", "quality@example.test", "Correo confirmado", "12345",
      "Contacto alterno", "Purchasing", "purchasing@example.test", "67890"]) expect(html).toContain(text);
    expect(html).not.toContain("Editar contactos");
  });

  it("does not infer a role from order or RNCP notifications", () => {
    const source = directory(true);
    source.data!.suppliers[0].metadata.supplierQualityContacts = { contacts: [
      { id: "existing", name: "Inspections", email: "first@example.test", notifyRncp: true },
    ] };
    const html = renderProfile(source);
    expect(html).not.toMatch(/Contacto principal|Contacto alterno/);
    expect(html).toContain("Seleccionado para RNCP");
    expect(html).toContain("Editar contactos");
  });

  it("preserves the empty state and does not supply a default contact", () => {
    const html = renderProfile(directory(false));
    expect(html).toContain("Sin correos de contacto registrados.");
    expect(html).not.toMatch(/<article|Contacto principal|Contacto alterno/);
  });
});

describe("supplier audit calendar navigation", () => {
  it("offers each November day for scheduling without a settings panel", () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-06T18:00:00Z"));
    const html = renderToStaticMarkup(createElement(SupplierAuditCalendar, { directory: directory(true), onOpen: vi.fn() }));
    expect(html.match(/aria-label="Programar auditoría el /g)).toHaveLength(30);
    expect(html.match(/aria-pressed=/g)).toHaveLength(12);
    expect(html).not.toMatch(/Configurar inspector|sin titular|Inspector y alcance/);
  });
  it.each([false, true])("a server-denied reader admin=%s cannot bypass the result in the UI", administrator => {
    const html = renderToStaticMarkup(createElement(SupplierAuditCalendar, { directory: directory(false, administrator), onOpen: vi.fn() }));
    expect(html).not.toMatch(/aria-label="Programar auditoría el |Programar auditoría<|Importar histórico|Configurar inspector/);
    expect(html).toContain("Usuarios y acceso");
  });
  it("administrator with inherited effective management sees Programar and selectable dates", () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-06T18:00:00Z"));
    const html = renderToStaticMarkup(createElement(SupplierAuditCalendar, { directory: directory(true, true), onOpen: vi.fn() }));
    expect(html).toContain("Programar auditoría</button>");
    expect(html.match(/aria-label="Programar auditoría el /g)).toHaveLength(30);
    expect(html).not.toMatch(/Vista de consulta|Configurar inspector/);
  });
  it("opens the selected year month and day and includes authorized legacy suppliers without extra checklists", () => {
    const html = renderToStaticMarkup(createElement(SupplierAuditDialog, { directory: directory(true), focus: { year: 2028, month: 2, plannedDate: "2028-02-29" }, onClose: vi.fn() }));
    expect(html).toMatch(/name="plannedDate"[^>]+value="2028-02-29"/);
    expect(html).toMatch(/name="year"[^>]+value="2028"/);
    expect(html).toContain('<option value="2" selected="">Febrero</option>');
    expect(html).toContain('value="supplier-real-id"');
    expect(html).not.toMatch(/confirmar sus relaciones|sin titular/);
  });
});
