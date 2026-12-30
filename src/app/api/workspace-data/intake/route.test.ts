import { beforeEach, expect, it, vi } from "vitest";
import { activeSession, type ActiveSession } from "@/lib/session-data";
import { GET, POST } from "./route";

const { rpc, session, from } = vi.hoisted(() => ({ rpc: vi.fn(), session: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc, from }) }));
vi.mock("@/lib/supabase/auth-session", () => ({ getAuthenticatedSession: session }));

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockReturnValue({ single: async () => ({ data: { revision: 2 }, error: null }) });
});

const id = "7f600ffc-5034-440b-834f-cda566122e08";
for (const moduleId of ["audits", "continuous-improvement"] as const) {
  function send(userType: ActiveSession["userType"], command: string) {
    session.mockResolvedValue({
      ...activeSession, userType, workspaceMode: "production", authUserId: "actor",
      organizationId: "org", assignedProcessIds: ["P-03"],
      moduleActionPermissions: [{ moduleId, action: "create" }, { moduleId, action: "manage" }],
    });
    return POST(new Request("https://integraq.test/api/workspace-data/intake?module=" + moduleId, {
      method: "POST",
      body: JSON.stringify({ id, revision: 1, command, administrator: true,
        payload: { processIds: ["P-03"], processId: "P-03", userType: "Administrador" } }),
    }));
  }

  it.each(["Usuario interno", "Cliente", "Proveedor"] as const)(moduleId + " denies deletion for %s before the RPC", async role => {
    expect((await send(role, "delete")).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it(moduleId + " preserves administrator deletion and uses the session identity", async () => {
    expect((await send("Administrador", "delete")).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("iq_save_intake", expect.objectContaining({
      p_actor: "actor", p_org: "org", p_command: "delete", p_id: id, p_module: moduleId,
    }));
  });

  it.each(["update", "retire"])(moduleId + " restricts %s to administrators of registered audits", async command => {
    expect((await send("Usuario interno",command)).status).toBe(403);
    if (moduleId === "continuous-improvement") expect((await send("Administrador",command)).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
}

it("permite ver al administrador las auditorías registradas de su organización y solo sus propios borradores", async () => {
  const query = { ...priorRow(null), or:vi.fn().mockReturnThis() };
  from.mockReturnValue(query);
  const request = new Request("https://integraq.test/api/workspace-data/intake?module=audits");
  const actor = {...activeSession, authUserId:"actor", organizationId:"org", workspaceMode:"production",
    moduleActionPermissions:[{moduleId:"audits",action:"manage"}]};
  session.mockResolvedValue(actor);
  expect((await GET(request)).status).toBe(200);
  expect(query.eq).toHaveBeenCalledWith("organization_id","org");
  expect(query.eq).toHaveBeenCalledWith("module","audits");
  expect(query.is).toHaveBeenCalledWith("deleted_at",null);
  expect(query.or).toHaveBeenCalledWith("actor_id.eq.actor,code.not.is.null");
  session.mockResolvedValue({...actor,userType:"Usuario interno"});
  expect((await GET(request)).status).toBe(200);
  expect(query.or).toHaveBeenCalledOnce();
  expect(query.eq).toHaveBeenCalledWith("actor_id","actor");
});

const url = "https://integraq.test/api/workspace-data/intake?module=continuous-improvement";
const project = {
  mode: "project", title: "Prueba de mejora", processId: "P-03",
  problem: "Demora", objective: "Reducir tiempos", scope: "Proceso piloto",
  leader: "Líder", customer: "Interno", metric: "Minutos", baseline: "10", target: "5",
  startDate: "2026-01-02", targetDate: "2026-02-02",
  estimatedInvestment: 0, estimatedSavings: 0,
};

function improvementRequest(command: string, payload: object, revision = 0) {
  session.mockResolvedValue({
    ...activeSession, userType: "Usuario interno", workspaceMode: "production",
    authUserId: "actor", organizationId: "org", assignedProcessIds: ["P-03"],
    moduleActionPermissions: [{ moduleId: "continuous-improvement", action: "create" }],
  });
  return new Request(url, { method: "POST", body: JSON.stringify({ id, revision, command, payload }) });
}

function priorRow(payload: object | null) {
  const row = payload && { id, payload, revision: 2, code: null };
  const query = {
    eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(), order: async () => ({ data: [row], error: null }),
    single: async () => ({ data: row, error: row ? null : { message: "unavailable" } }),
  };
  from.mockReturnValue(query);
  return query;
}

it.each(["save", "register"])("allows %s of an improvement without a sponsor", async command => {
  expect((await POST(improvementRequest(command, project))).status).toBe(200);
  expect(rpc.mock.calls[0][1].p_payload).toEqual(project);
  expect(from).not.toHaveBeenCalled();
});

it.each(["project", "idea"])("ignores retired inputs sent by older clients for new %s records", async mode => {
  const res = await POST(improvementRequest("register", { ...project, mode, sponsor: "Por asignar" }));
  expect(res.status).toBe(200);
  expect(rpc.mock.calls[0][1].p_payload).not.toHaveProperty("sponsor");
});

it.each(["leader", "scope", "customer", "metric", "baseline", "target"])("still requires %s on registration", async key => {
  expect((await POST(improvementRequest("register", { ...project, [key]: "" }))).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
});

it.each(["save", "register"])("retains only the stored historical value during %s", async command => {
  const original = { ...project, sponsor: "Histórico" };
  const query = priorRow(original);
  const request = improvementRequest(command, { ...project, title: "Cambio", sponsor: "Otro" }, 2);
  const list = await GET(new Request(url));
  expect((await list.json())[0].payload).toEqual(project);
  rpc.mockReturnValue({ single: async () => ({ data: { id, payload: original }, error: null }) });
  const result = await POST(request);
  expect(result.status).toBe(200);
  expect((await result.json()).payload).not.toHaveProperty("sponsor");
  expect(query.eq).toHaveBeenCalledWith("id", id);
  expect(query.eq).toHaveBeenCalledWith("organization_id", "org");
  expect(query.eq).toHaveBeenCalledWith("actor_id", "actor");
  expect(query.eq).toHaveBeenCalledWith("module", "continuous-improvement");
  expect(query.is).toHaveBeenCalledWith("deleted_at", null);
  expect(rpc.mock.calls[0][1]).toMatchObject({
    p_revision: 2, p_payload: { ...project, title: "Cambio", sponsor: "Histórico" },
  });
  expect(original.sponsor).toBe("Histórico");
});

it("does not overwrite the previous intake when it cannot be read", async () => {
  priorRow(null);
  expect((await POST(improvementRequest("save", project, 2))).status).toBe(409);
  expect(rpc).not.toHaveBeenCalled();
});
