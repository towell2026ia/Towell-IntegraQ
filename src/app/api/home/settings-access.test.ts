import { expect, it, vi } from "vitest";
import { activeSession } from "@/lib/session-data";
import { getAuthenticatedSession } from "@/lib/supabase/auth-session";
import { createAdminClient } from "@/lib/supabase/admin";
import { PATCH as configure } from "./config/route";
import { GET as references, PATCH as setReference } from "./institutional/route";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/supabase/auth-session", () => ({ getAuthenticatedSession: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

it.each([["config", configure], ["institutional", setReference]] as const)(
  "rechaza escrituras directas de consulta en /api/home/%s antes de procesar el contenido",
  async (path, update) => {
    vi.mocked(getAuthenticatedSession).mockResolvedValue({
      ...activeSession, authUserId: "reader", userType: "Usuario interno", assignedModuleIds: ["home"],
    });
    const request = new Request("https://integraq.test/api/home/" + path, {
      method: "PATCH", body: JSON.stringify({ id: "quality-policy", position: "CODE_ETHICS", active: false }),
    });
    expect((await update(request)).status).toBe(403);
    expect(request.bodyUsed).toBe(false);
    expect(createAdminClient).not.toHaveBeenCalled();
  },
);

it("Inicio sin enlaces no descarga el catálogo ni consulta un documento ficticio", async () => {
  vi.mocked(getAuthenticatedSession).mockResolvedValue(activeSession);
  const from = vi.fn(() => ({ select: () => ({ order: async () => ({ data: [], error: null }) }) }));
  vi.mocked(createClient).mockResolvedValue({ from } as unknown as Awaited<ReturnType<typeof createClient>>);
  const response = await references(new Request("https://test/api/home/institutional?itemsOnly=1"));
  expect(await response.json()).toEqual({ items: [] });
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(from.mock.calls).toEqual([["home_institutional_items"]]);
});

it("los enlaces se vuelven a resolver por sesión, revisión y archivo vigente", async () => {
  const request = new Request("https://test/api/home/institutional?itemsOnly=1");
  let revision = 1;
  let fail = false;
  const rows = (table: string) => {
    if (table === "home_institutional_items") return [{ position: "POLICY_QUALITY", active: true, document_id: "policy", content_kind: "document", visible_to_internal: true }];
    if (table === "controlled_documents") return [{ id: "policy", title: "Política", code: "AV-SGC-0", active: true }];
    if (table === "controlled_document_versions") return [{ document_id: "policy", revision, status: "current", file_id: "original", file: { id: "original", deleted_at: null } }];
    return [];
  };
  const from = (table: string) => {
    const query = {
      select: () => query, order: () => query, eq: () => query, is: () => query,
      in: () => query, range: () => query, abortSignal: () => query,
      data: rows(table), error: fail && table === "controlled_document_versions" ? { code: "57014" } : null,
    };
    return query;
  };
  vi.mocked(createClient).mockResolvedValue({ from } as unknown as Awaited<ReturnType<typeof createClient>>);
  vi.mocked(getAuthenticatedSession).mockResolvedValue(activeSession);
  expect((await (await references(request)).json()).items[0].document.revision).toBe(1);
  revision = 2;
  expect((await (await references(request)).json()).items[0].document.revision).toBe(2);
  fail = true;
  expect((await references(request)).status).toBe(503);
  vi.mocked(getAuthenticatedSession).mockResolvedValue({ ...activeSession, userType: "Cliente", organizationId: "other" });
  expect(await (await references(request)).json()).toEqual({ items: [] });
  expect(createAdminClient).not.toHaveBeenCalled();
});
