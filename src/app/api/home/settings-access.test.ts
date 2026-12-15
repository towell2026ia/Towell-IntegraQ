import { expect, it, vi } from "vitest";
import { activeSession } from "@/lib/session-data";
import { getAuthenticatedSession } from "@/lib/supabase/auth-session";
import { createAdminClient } from "@/lib/supabase/admin";
import { PATCH as configure } from "./config/route";
import { PATCH as setReference } from "./institutional/route";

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
