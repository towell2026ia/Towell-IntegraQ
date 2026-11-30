import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { IntegraQWorkspace } from "@/components/integraq-workspace";
import { ResponsiveWindows } from "@/components/windows/responsive-windows";
import { PhotoAttachmentPicker } from "@/components/images/photo-attachment-picker";
import { NewSupplierDialog } from "@/components/modules/new-supplier-dialog";
import { StakeholderPortalModule } from "@/components/modules/stakeholder-portal-module";
import { DocumentPreviewViewer } from "@/components/modules/document-preview-viewer";
import { Dialog } from "@/components/modules/supplier-portal-view";
import { useFilePreview } from "@/components/modules/file-preview-dialog";
import { confirmAction, promptForValue } from "@/lib/window-questions";
import { workspaceModuleMeta } from "@/lib/navigation";
import "@/app/globals.css";

const workbook = { id: "local-book", fileName: "archivo.xlsx", revision: 1, status: "current" };
const originalBook = async () => "/fixtures/archivo.xlsx";
const printedBook = async () => "/fixtures/archivo.pdf";
const ready = () => {};

const session = {
  userId: "ux-fixture",
  name: "Prueba",
  shortName: "Prueba",
  initials: "PR",
  company: "Local",
  position: "Calidad",
  department: "Pruebas",
  userType: "Administrador",
  assignedProcessIds: [],
  workspaceMode: "demo",
};
function App() {
  const [view, setView] = useState(""),
    [answer, setAnswer] = useState("");
  const preview = useFilePreview();
  const kind =
    location.pathname === "/customer" ? "customer" : location.pathname === "/supplier" ? "supplier" : null;
  if (kind)
    return (
      <>
        <ResponsiveWindows />
        <StakeholderPortalModule
          kind={kind}
          actions={[]}
          session={{
            ...session,
            userType: kind === "customer" ? "Cliente" : "Proveedor",
            workspaceMode: "production",
            authUserId: "fixture-user",
            externalParty: { kind, companyId: kind + "-qa", companyName: "Empresa de prueba" },
          }}
        />
      </>
    );
  return (
    <>
      <ResponsiveWindows />
      {location.pathname === "/workspace" ? (
        <IntegraQWorkspace session={session} onSignOut={() => {}} />
      ) : (
        <>
          <button onClick={() => setView("supplier")}>Formulario proveedor</button>
          <button onClick={() => setView("portal")}>Ventana del portal</button>
          {["archivo.pdf", "archivo.docx", "archivo.xlsx", "archivo.png"].map((name) => (
            <button key={name} onClick={() => preview.show({ name, url: "/fixtures/" + name })}>
              {name}
            </button>
          ))}
          <output>{answer}</output>
          {preview.dialog}
          <button onClick={() => setView("print")}>Libro con impresión</button>
          {view === "print" && <Dialog title="Libro" onClose={() => setView("")}>
            <DocumentPreviewViewer code="Libro" version={workbook} sourceUrl={originalBook} printSourceUrl={printedBook} onReadyChange={ready}/>
          </Dialog>}
          {view === "supplier" && (
            <NewSupplierDialog onClose={() => setView("")} onSaved={() => setView("")} />
          )}
          {view === "portal" && (
            <Dialog title="Prueba de portal" onClose={() => setView("")}>
              <label>
                Texto capturado
                <input />
              </label>
              <button onClick={async () => setAnswer(String(await confirmAction("¿Continuar?")))}>
                Confirmar
              </button>
              <button onClick={async () => setAnswer(String(await promptForValue("Motivo", "Inicial")))}>
                Solicitar motivo
              </button>
              <PhotoAttachmentPicker scope="supplier-response" onAccept={(file) => setAnswer(file.name)} />
              <div style={{ width: 1200, height: 950 }}>Contenido extenso</div>
              <footer>
                <button onClick={() => setView("")}>Guardar</button>
              </footer>
            </Dialog>
          )}
        </>
      )}
    </>
  );
}
window.moduleInventory = Object.entries(workspaceModuleMeta).map(([id, meta]) => [id, meta.label]);
createRoot(document.getElementById("root")).render(<App />);
