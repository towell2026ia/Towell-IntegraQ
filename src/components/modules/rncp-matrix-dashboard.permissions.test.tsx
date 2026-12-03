import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { activeSession } from "@/lib/session-data";
import { RncpMatrixDashboard } from "./rncp-matrix-dashboard";
import type { MatrixListCache } from "@/hooks/use-rncp-matrix";

vi.mock("./rncp-official-charts", () => ({ RncpOfficialCharts: () => null }));
vi.mock("@/hooks/use-rncp-matrix", () => ({
  useRncpMatrix: () => ({
    data: { reports: [], deletedReports: [], alerts: [], now: "2026-01-01", options: { materials: [], suppliers: [] },
      metrics: { total: 0, timely: 0, overdueNoResponse: 0, responseCompliance: null }, settings: {} },
    filters: {}, visibleReports: [], pdfCounts: {}, page: 0, pages: 1,
  }),
}));

it.each([true,false,undefined])("R2-01/02 renders the configuration control only with an effective decision (%s)", allowed => {
  const html = renderToStaticMarkup(createElement(RncpMatrixDashboard, {
    year: "2026", cache: {} as MatrixListCache, onEdit: () => {}, onChanged: async () => {},
    session: { ...activeSession, workspaceMode:"production", userType:"Administrador", specificPermissions: {"rncp.configurar_modulo":allowed} },
  }));
  expect(html.includes('aria-label="Configuración y reglas RNCP"')).toBe(allowed === true);
});
