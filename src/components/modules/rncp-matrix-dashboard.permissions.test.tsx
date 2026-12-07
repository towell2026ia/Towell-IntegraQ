import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { activeSession } from "@/lib/session-data";
import { RncpInitialPhotos } from "./rncp-initial-photos";
import { RncpMatrixDashboard } from "./rncp-matrix-dashboard";
import type { MatrixListCache } from "@/hooks/use-rncp-matrix";

vi.mock("./rncp-official-charts", () => ({ RncpOfficialCharts: () => null }));
vi.mock("@/hooks/use-rncp-matrix", () => ({
  useRncpMatrix: () => ({
    data: { reports: [], deletedReports: [], alerts: [], now: "2026-01-01", options: { materials: [], suppliers: [] },
      metrics: { total: 0, timely: 0, overdueNoResponse: 0, responseCompliance: null }, settings: {} },
    filters: {}, visibleReports: [{id:"r2",folio:"TEST",origin:"native",legacyStatus:"draft",originalFiles:[],missingRequirements:[]}], pdfCounts: {}, page: 0, pages: 1,
  }),
}));

it.each([true,false,undefined])("R2-01/02 renders the configuration control only with an effective decision (%s)", allowed => {
  const html = renderToStaticMarkup(createElement(RncpMatrixDashboard, {
    year: "2026", cache: {} as MatrixListCache, onEdit: () => {}, onChanged: async () => {},
    session: { ...activeSession, workspaceMode:"production", userType:"Administrador", specificPermissions: {"rncp.configurar_modulo":allowed} },
  }));
  expect(html.includes('aria-label="Configuración y reglas RNCP"')).toBe(allowed === true);
});

it.each([
  ["Administrador",false,false,false], ["Administrador",true,true,true],
  ["Usuario interno",true,true,false],
] as const)("resolves edit and administrative withdrawal for %s (%s)",(userType,grant,edit,withdraw) => {
  const html = renderToStaticMarkup(createElement(RncpMatrixDashboard, {
    year:"2026",cache:{} as MatrixListCache,onEdit:()=>{},onChanged:async()=>{},
    session:{...activeSession,userType,workspaceMode:"production",assignedModuleIds:["suppliers"],
      specificPermissions:{"rncp.consultar_expedientes":true,"rncp.editar_rncp":grant}},
  }));
  expect(html.includes(">Editar</button>")).toBe(edit);
  expect(html.includes('aria-label="Eliminar borrador"')).toBe(withdraw);
});

it.each([false, true])("keeps ordering available and restricts photo removal (admin=%s)", administrator => {
  const photos = { ready: true, entries: [{ key: "a", name: "foto.jpg", size: 42, preview: "/photo", uploadedId: "a" }] };
  const html = renderToStaticMarkup(createElement(RncpInitialPhotos, {
    administrator, editable: true, disabled: false, photos: photos as never,
  }));
  expect(html.includes('aria-label="Quitar foto.jpg"')).toBe(administrator);
  expect(html).toContain('aria-label="Subir foto.jpg"');
  expect(html).toContain('aria-label="Agregar fotografías del defecto inicial"');
});
