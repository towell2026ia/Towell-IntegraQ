import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";

import { GET, PATCH } from "@/app/api/metrology/workspace/route";
import { markMetrologyAssetObsolete } from "@/lib/metrology-workspace-storage";
import type { MeasurementAsset } from "@/lib/types";
import { CalibrationsModule } from "./calibrations-module";

const { rpc, read } = vi.hoisted(() => ({ rpc: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: "qa" } } }) }, rpc }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select() { return this; },
      eq() { return this; },
      maybeSingle: async () => ({ data: { user_type: "administrator", status: "active" } }),
    }),
  }),
}));
vi.mock("@/lib/supabase/auth-session", () => ({}));
vi.mock("@/lib/metrology-workspace-server", () => ({
  ensureMetrologyWorkspace: () => ({ values: { assets: [], reports: [] }, updated_at: "v1" }),
  readMetrologyWorkspace: read,
}));

const asset: MeasurementAsset = {
  id: "qa", code: "QA-01", name: "Prueba", activity: "calibration", owner: "QA", location: "Lab",
  frequencyMonths: 6, lastCompletedAt: "2026-10-01", nextDueDate: "2027-04-01", evidenceCount: 1, standard: "QA",
};
const retirement = { reason: "Sustitución", at: "2026-12-16", by: "qa" };
const request = (reason: string) => new Request("https://example.test/api/metrology/workspace", {
  method: "PATCH", body: JSON.stringify({ assetId: asset.id, updatedAt: "v1", reason }),
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it("recupera una consulta de permiso transitoria sin convertir el error en una denegación", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  rpc.mockResolvedValueOnce({ error: { code: "timeout" } }).mockResolvedValueOnce({ data: true });
  expect((await (await GET()).json()).canMarkObsolete).toBe(true);
  expect(rpc).toHaveBeenCalledTimes(2);
  rpc.mockResolvedValue({ error: { code: "timeout" } });
  expect((await (await GET()).json()).canMarkObsolete).toBeNull();
  expect((await PATCH(request(retirement.reason))).status).toBe(503);
  expect(read).not.toHaveBeenCalled();
});

it("respeta la denegación y exige un motivo antes de acceder al equipo", async () => {
  rpc.mockResolvedValueOnce({ data: false }).mockResolvedValue({ data: true });
  expect((await PATCH(request(retirement.reason))).status).toBe(403);
  expect(rpc).toHaveBeenCalledTimes(1);
  for (const reason of ["", "   ", "x".repeat(501)]) expect((await PATCH(request(reason))).status).toBe(400);
  expect(read).not.toHaveBeenCalled();
});

const conflict = () => Response.json({ error: "El padrón cambió." }, { status: 409 });
const retire = () => markMetrologyAssetObsolete(asset, retirement.reason, "v1", []);

it("ante un cambio ajeno solo reintenta una vez sobre la revisión comprobada", async () => {
  const workspace = { assets: [asset, { ...asset, id: "otro" }], reports: [] };
  const send = vi.fn().mockResolvedValueOnce(conflict())
    .mockResolvedValueOnce(Response.json({ workspace, updatedAt: "v2", canMarkObsolete: true }))
    .mockResolvedValueOnce(conflict());
  vi.stubGlobal("fetch", send);
  await expect(retire()).rejects.toThrow("El padrón cambió.");
  expect(send.mock.calls.map(([, init]) => init.method ?? "GET")).toEqual(["PATCH", "GET", "PATCH"]);
  expect(JSON.parse(send.mock.calls[2][1].body)).toEqual({ reason: retirement.reason, assetId: asset.id, updatedAt: "v2" });
});

it.each(["equipo", "historial", "permiso"])("no reenvía la baja si cambia el %s", async change => {
  const workspace = {
    assets: [change === "equipo" ? { ...asset, code: "QA-02" } : asset],
    reports: change === "historial" ? [{ assetId: asset.id }] : [],
  };
  const send = vi.fn().mockResolvedValueOnce(conflict())
    .mockResolvedValueOnce(Response.json({ workspace, updatedAt: "v2", canMarkObsolete: change !== "permiso" }));
  vi.stubGlobal("fetch", send);
  await expect(retire()).rejects.toThrow("El padrón cambió.");
  expect(send).toHaveBeenCalledTimes(2);
});

it("conserva las ocho próximas actividades y muestra todos los obsoletos, incluso sin fecha", () => {
  const assets = Array.from({ length: 9 }, (_, i) => ({ ...asset, id: String(i), code: "ACT-" + i }));
  const html = renderToStaticMarkup(createElement(CalibrationsModule, {
    assets: [...assets, { ...asset, obsolescence: retirement },
      { ...asset, id: "otro", code: "QA-02", obsolescence: retirement, nextDueDate: "", schedulePending: true }],
    session: { userType: "Administrador", userId: "qa", name: "QA", shortName: "QA", initials: "QA",
      position: "", department: "", company: "", assignedProcessIds: [] },
    onAssetsChange: vi.fn(),
  }));
  const calendar = html.split('class="metrology-calendar-panel"')[1].split("</section>")[0];
  expect(calendar).toContain("8 próximas actividades");
  expect(calendar.match(/<article>/g)).toHaveLength(10);
  expect(calendar.match(/>Obsoleto</g)).toHaveLength(2);
  expect(calendar).toContain("QA-01");
  expect(calendar).toContain("QA-02");
  expect(calendar).toContain("Sin fecha");
  expect(calendar).toContain("2027-04-01");
});
