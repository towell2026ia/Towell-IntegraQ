import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { resolveAuthorizedModule } from "@/lib/access-policy";
import type { ControlledDocument } from "@/lib/document-control-data";
import { activeSession, type ActiveSession } from "@/lib/session-data";
import { HomeImageSettings } from "./home-image-settings";
import { HomeModule } from "./home-module";

const admin: ActiveSession = { ...activeSession, workspaceMode: "demo", assignedProcessIds: ["P-35"] };
const reader: ActiveSession = { ...admin, userType: "Usuario interno", assignedModuleIds: ["home", "documents"] };
const policy: ControlledDocument = {
  id: "policy", code: "AV-SGC-0", processId: "P-35", name: "Política de Calidad", owner: "SGC", documentTypeId: "visual-aids",
  versions: [{ id: "current", status: "current", revision: 1, fileName: "Política de Calidad.png",
    modifiedAt: "2026-10-29", uploadedBy: "SGC", validator: "SGC", changeReason: "Original" }],
};

function home(session: ActiveSession, document = policy) {
  return renderToStaticMarkup(<HomeModule sources={{
    session, documents: [document], actions: [], assets: [], indicators: [], indicatorResults: {}, supplierAudits: [], externalAudits: [],
  }} onNavigate={vi.fn()} />);
}

describe("Inicio de consulta", () => {
  it.each([admin, reader])("no ofrece edición a $userType", session => {
    const html = home(session);
    expect(html).toContain("Revisión 1 · Vigente");
    expect(html).toContain("Objetivos de Calidad");
    expect(html).not.toMatch(/Actualizar \/ consultar versiones|Adjuntar|sustituir|Crear nueva revisión|Recuperar como|type="file"|Nuevo documento|Nueva acción|Administrar indicador|Programar auditoría/i);
    expect(html).toContain(session === admin ? "Información documentada" : "Abrir siguiente pendiente");
  });

  it("excluye una revisión pendiente incluso para administración", () => {
    const pending = { ...policy.versions[0], status: "pending" as const, id: "pending", revision: 2 };
    expect(home(admin, { ...policy, versions: [pending] })).not.toContain("Revisión 2");
    expect(home(admin, { ...policy, versions: [pending, ...policy.versions] })).toContain("Revisión 1 · Vigente");
  });

  it("mantiene la gestión de imágenes en Configuración y respeta el acceso directo", () => {
    const settings = (session: ActiveSession) => renderToStaticMarkup(
      <HomeImageSettings documents={[policy]} session={session} onChange={vi.fn()} onManage={vi.fn()} />
    );
    expect(resolveAuthorizedModule(reader, "home-settings")).toBe("home");
    expect(settings(reader)).toBe("");
    expect(resolveAuthorizedModule(admin, "home-settings")).toBe("home-settings");
    const html = settings(admin);
    for (const label of ["Adjuntar / sustituir imagen", "Crear nueva revisión", "Recuperar como nueva revisión", "Enviar / validar en control documental"]) {
      expect(html).toContain(label);
    }
  });
});
