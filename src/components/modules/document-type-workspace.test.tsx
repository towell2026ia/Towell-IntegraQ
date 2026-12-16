import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { activeSession } from "@/lib/session-data";
import type { ControlledDocument, ControlledDocumentVersion } from "@/lib/document-control-data";
import { revisionUnavailable } from "@/lib/document-replacement";
import { AuthorizedDocumentPreview, DocumentHistoryModal } from "./document-type-workspace";

vi.mock("./document-preview-viewer", () => ({ DocumentPreviewViewer: () => <div>Contenido autorizado</div> }));

const live: ControlledDocumentVersion = {
  id: "live", revision: 1, status: "current", fileName: "prueba.pdf", uploadedBy: "QA",
  validator: "QA", modifiedAt: "2026-12-01", changeReason: "Prueba",
};
const doc: ControlledDocument = {
  id: "doc", processId: "P-35", documentTypeId: "visual-aid", code: "AV-TEST", name: "Documento",
  owner: "QA", versions: [live],
};
const admin = { ...activeSession, workspaceMode: "demo" as const, assignedProcessIds: ["P-35"] };
const preview = (record: ControlledDocument) => renderToStaticMarkup(
  <AuthorizedDocumentPreview document={record} session={admin} onClose={() => undefined} />,
);

describe("visor documental", () => {
  it("espera el expediente completo antes de identificar la revisión", () => {
    const html = preview({ ...doc, catalogSummary: true });
    expect(html).toContain("Cargando el expediente autorizado");
    expect(html).not.toMatch(/Vigente|Histórica|Contenido autorizado/);
  });
  it("no atribuye estado ni abre el archivo sin identidad verificable", () => {
    const html = preview({ ...doc, versions: [{ ...live, id: "" }] });
    expect(html).toContain(revisionUnavailable);
    expect(html).not.toMatch(/Vigente|Histórica|Contenido autorizado/);
  });
  it("muestra el estado real y no asigna número al borrador", () => {
    expect(preview(doc)).toContain("AV-TEST · Rev. 1 · Vigente");
    const draft = preview({ ...doc, versions: [{ ...live, status: "draft" }] });
    expect(draft).toContain("AV-TEST · Borrador");
    expect(draft).not.toMatch(/Vigente|Histórica|Rev\./);
  });
  it("separa revisión anterior, vigente y propuesta en el mismo historial", () => {
    const record: ControlledDocument = { ...doc, versions: [
      { ...live, id: "old", revision: 0, status: "obsolete" }, live,
      { ...live, id: "next", revision: 2, status: "pending" },
    ] };
    const html = renderToStaticMarkup(<DocumentHistoryModal document={record} canRestore={false} onClose={() => undefined} onRestore={async () => undefined} />);
    for (const state of ["Histórica", "Vigente", "En validación"]) expect(html.split(state)).toHaveLength(2);
    expect(preview(record)).toContain("Rev. 2 · En validación");
  });
});
