import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ControlledDocument } from "@/lib/document-control-data";
import { institutionalImageTitles } from "@/lib/home-institutional-images";
import { activeSession, type ActiveSession } from "@/lib/session-data";
import { HomeImageSettings } from "./home-image-settings";
import { HomeSettingsModule } from "./home-settings-module";

const documents: ControlledDocument[] = institutionalImageTitles.map((name, index) => ({
  id: `document-${index}`, name, code: `TEST-${index}`, processId: "P-35", owner: "SGC", documentTypeId: "visual-aids",
  versions: [1, 0].map(revision => ({
    id: `version-${index}-${revision}`, status: revision ? "current" : "obsolete", revision,
    fileName: name + ".png", uploadedBy: "A", validator: "B", modifiedAt: "2026-10-29", changeReason: "Prueba",
  })),
}));

function renderSettings(session: ActiveSession) {
  return renderToStaticMarkup(<HomeSettingsModule documents={documents} session={session}
    appearanceState={{ appearance: { textSize: 100, revision: 0 }, loading: false, error: "", refresh: vi.fn() }}
    onChangeDocument={vi.fn()} onManageDocument={vi.fn()} />);
}

describe("Administración institucional de Inicio", () => {
  it("separa la visibilidad y la muestra de texto de las revisiones documentales", () => {
    const html = renderSettings(activeSession);
    expect(html).toContain("Visibilidad de bloques");
    expect(html).toContain("Vista previa del tamaño de texto");
    expect(html).not.toContain("<h3>Objetivos de Calidad</h3>");
    expect(html.match(/<h3>Contenido institucional<\/h3>/g)).toHaveLength(1);
    for (const label of ["type=\"file\"", "Crear nueva revisión", "Recuperar como nueva revisión", "Enviar / validar en control documental"]) {
      expect(html.split(label)).toHaveLength(5);
    }
    for (const title of institutionalImageTitles) {
      expect(html.split(`<h4>${title}<`)).toHaveLength(2);
      expect(html).toContain("Rev. 0 · " + title);
      expect(html).toContain("Rev. 1 · " + title);
    }
  });

  it("no da por ausentes las cuatro imágenes mientras espera o si falla la consulta", () => {
    function render(loading: boolean, failed: boolean) {
      return renderToStaticMarkup(<HomeImageSettings loading={loading} failed={failed} documents={[]}
        session={activeSession} onChange={vi.fn()} onManage={vi.fn()} policyReference={<span>Enlace de consulta</span>} />);
    }
    expect(render(true, false).match(/Cargando imagen y revisiones/g)).toHaveLength(4);
    for (const html of [render(true, false), render(false, true)]) {
      expect(html).not.toContain("No se encontró");
      expect(html).toContain("Enlace de consulta");
    }
    expect(render(false, false)).toContain("No se encontró");
  });

  it("sin vigente ofrece el histórico únicamente por selección expresa", () => {
    const doc = { ...documents[0], versions: documents[0].versions.slice(1) };
    const html = renderToStaticMarkup(<HomeImageSettings documents={[doc]} session={activeSession}
      onChange={vi.fn()} onManage={vi.fn()} />);
    expect(html).toContain("Sin revisión vigente");
    expect(html).toContain("Rev. 0 · ");
    expect(html).not.toContain("Revisión 0 · Obsoleta");
  });

  it("mantiene el enlace en la misma ficha y no duplica operaciones sobre un mismo documento", () => {
    const policy = documents[0];
    const shared = { ...policy, versions: [policy.versions[0], { ...policy.versions[1], fileName: "Política Ambiental.png" }] };
    const html = renderToStaticMarkup(<HomeImageSettings documents={[shared]} session={activeSession}
      onChange={vi.fn()} onManage={vi.fn()} policyReference={<span>Enlace de consulta</span>} />);
    expect(html.match(/type="file"/g)).toHaveLength(1);
    expect(html.match(/Enlace de consulta/g)).toHaveLength(1);
    expect(html.split("</article>")[0]).toMatch(/Política de Calidad.*Recuperar como nueva revisión.*Enlace de consulta/);
  });

  it("mantiene la referencia aunque la imagen no tenga una coincidencia única", () => {
    const policy = documents[0];
    const html = renderToStaticMarkup(<HomeImageSettings documents={[policy, { ...policy, id: "other" }]}
      session={activeSession} onChange={vi.fn()} onManage={vi.fn()} policyReference={<span>Enlace de consulta</span>} />);
    expect(html).toContain("Enlace de consulta");
    expect(html).toContain("varias referencias");
    expect(html).not.toContain('type="file"');
  });

  it("no ofrece controles de escritura al lector aunque se monte la vista directamente", () => {
    const html = renderSettings({ ...activeSession, userType: "Usuario interno", assignedModuleIds: ["home"] });
    expect(html).not.toMatch(/Guardar bloque|Contenido institucional|Apariencia de IntegraQ|type="file"/);
  });
});
