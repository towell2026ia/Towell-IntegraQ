import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, PUT } from "./route";

const mock = vi.hoisted(() => ({ admin: vi.fn(), auth: vi.fn(), session: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mock.admin }));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => ({ auth: { getUser: mock.auth } }) }));
vi.mock("@/lib/supabase/auth-session", () => ({ getAuthenticatedSession: mock.session }));
const asset = { id: "equipment-tow-lon-011", code: "TOW-LON-011", activity: "verification", name: "Flexómetro", owner: "Calidad", location: "Tejido", standard: "F-CA-37", frequencyMonths: 2, evidenceCount: 0, publicToken: "fixed" };
const updated = { ...asset, observations: "Ajuste" };
const workspace = { assets: [asset], reports: [] };
const request = (payload: unknown) => PUT(new Request("http://localhost/api/metrology/workspace", { method: "PUT", body: JSON.stringify(payload) }));
const db = { rpc: vi.fn(), from: vi.fn() };
const record = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn() };
describe("API de metrología", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.admin.mockReturnValue(db);
    mock.auth.mockResolvedValue({ data: { user: { id: "actor" } } });
    mock.session.mockResolvedValue({ userType: "Administrador" });
    db.from.mockImplementation(table => table === "profiles" ? { ...record, select: () => ({ eq: () => ({ maybeSingle: () => ({ data: { status: "active", user_type: "administrator" } }) }) }) } : record);
    record.maybeSingle.mockResolvedValue({ data: { values: workspace } });
  });
  it("lee el expediente con ID heredado y falla sin sembrar si falta la fila", async () => {
    expect((await (await GET()).json()).workspace).toEqual(workspace);
    record.maybeSingle.mockResolvedValue({ data: null });
    expect((await GET()).status).toBe(503);
    expect(db.rpc).not.toHaveBeenCalled();
    expect(db.from.mock.calls.flat()).not.toContain("form_definitions");
  });
  it("rechaza clientes que intentan sustituir todo el expediente", async () => {
    expect((await request({ workspace })).status).toBe(428);
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it("envía exactamente el antes y después de un solo equipo", async () => {
    const saved = { workspace: { assets: [updated], reports: [] }, updatedAt: "2026-11-30" };
    db.rpc.mockResolvedValue({ data: saved });
    expect(await (await request({ before: asset, asset: updated })).json()).toEqual(saved);
    expect(db.rpc).toHaveBeenCalledWith("iq_metrology_save_asset", { p_actor: "actor", p_before: asset, p_asset: updated, p_report: null });
  });
  it("entrega la versión confirmada para revisar un conflicto", async () => {
    db.rpc.mockResolvedValue({ error: { message: "MET_CONFLICT" } });
    const res = await request({ before: asset, asset: updated });
    expect(res.status).toBe(409);
    expect((await res.json()).current).toEqual(asset);
  });
  it("rechaza la edición de equipo sin permiso de administración del módulo", async () => {
    mock.session.mockResolvedValue({ userType: "Usuario interno", moduleActionPermissions: [] });
    expect((await request({ before: asset, asset: updated })).status).toBe(403);
    expect(db.rpc).not.toHaveBeenCalled();
  });
});
