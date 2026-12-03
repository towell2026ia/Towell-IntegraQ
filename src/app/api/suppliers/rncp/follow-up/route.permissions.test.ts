import { beforeEach, expect, it, vi } from "vitest";
import { activeSession } from "@/lib/session-data";
import { POST } from "./route";

const db = vi.hoisted(() => ({ rpc: vi.fn(), settings: vi.fn(), config: false }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/rncp/server", async original => ({
  ...await original<typeof import("@/lib/rncp/server")>(),
  rncpContext: async () => ({ profile:{user_type:"administrator"}, supabase:{rpc:db.rpc},
    session:{...activeSession,userType:"Administrador",workspaceMode:"production",specificPermissions:{"rncp.configurar_modulo":db.config,"rncp.enviar_rncp":false}} }),
  readRncpSettings:db.settings,
}));
const post = (body: object) => POST(new Request("https://fixture.invalid/api/suppliers/rncp/follow-up",{
  method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),
}));
beforeEach(() => { db.config=false; db.rpc.mockReset(); db.settings.mockReset(); });
it("R2-03 refuses configuration before privileged reads and writes",async () => {
  expect((await post({command:"config"})).status).toBe(403);
  expect(db.settings).not.toHaveBeenCalled();
  expect(db.rpc).not.toHaveBeenCalled();
});
it("R2-05 refuses initial communication before invoking the report RPC",async () => {
  expect((await post({command:"record_manual_notification",reportId:"30000000-0000-4000-8000-000000000095"})).status).toBe(403);
  expect(db.rpc).not.toHaveBeenCalled();
});
it("configuration cannot enable outbound mail",async () => {
  db.config=true; db.settings.mockResolvedValue({settings:{semanticAiApproved:false}});
  expect((await post({command:"config",emailEnabled:true})).status).toBe(403);
  expect(db.rpc).not.toHaveBeenCalled();
});
