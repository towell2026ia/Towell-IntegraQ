import { beforeEach, expect, it, vi } from "vitest";
import { activeSession, type ActiveSession } from "@/lib/session-data";
import { POST } from "./route";

const { rpc, session } = vi.hoisted(() => ({ rpc: vi.fn(), session: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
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
}
