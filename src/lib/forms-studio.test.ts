import { afterEach, expect, it, vi } from "vitest";
import { appFormCatalog, createDraftAppForm, formatFormDateValue, normalizeAppForms } from "./form-data";
import { pendingLegacyForms, saveCapture, saveStudioForm } from "./forms-studio";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));
afterEach(() => rpc.mockReset());
const form = createDraftAppForm({id:"template",name:"Prueba",registrationNumber:"F-TEST",processId:"P-01",createdAt:"2026-12-09"});
it("preserves the entered calendar day in historical responses", () => {
  expect(formatFormDateValue("2026-12-10")).toMatch(/^10\b/);
});
it("requires an independent read of the same version after saving one definition", async () => {
  rpc.mockResolvedValueOnce({ data:{id:form.id,revision:"v1"} }).mockResolvedValueOnce({data:{forms:[{...form,revision:"v2"}]}});
  await expect(saveStudioForm("structure",form,"one")).rejects.toThrow("verificar");
  expect(rpc.mock.calls[0][1].body).not.toHaveProperty("records");
  expect(rpc.mock.calls[1]).toEqual(["iq_forms_read",{fid:form.id}]);
});
it("does not report a capture as saved if confirmation fails; the same UUID and input can be retried", async () => {
  const input={ recordId:"r1",version:2,revision:null,values:{result:"Conforme"} };
  rpc.mockResolvedValueOnce({data:{id:"r1",revision:"v1"}}).mockResolvedValueOnce({error:{message:"Sin conexión"}});
  await expect(saveCapture("submit","template",input)).rejects.toThrow("Sin conexión");
  rpc.mockResolvedValueOnce({data:{id:"r1",revision:"v1"}}).mockResolvedValueOnce({data:{id:"r1",updatedAt:"v1",number:"CAP-F-TEST-000001"}});
  expect((await saveCapture("submit","template",input)).number).toBe("CAP-F-TEST-000001");
  expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[2]);
});
it("retains unowned browser entries for reconciliation even if they use a known format code", () => {
  const canonical=normalizeAppForms(appFormCatalog.map(f=>({...f,records:[]})));
  expect(pendingLegacyForms(JSON.stringify(canonical))).toBeNull();
  const legacy=JSON.stringify([{...canonical[0], name:"Nombre local", records:[{id:"anterior",values:{a:"original"}}]}]);
  expect(pendingLegacyForms(legacy)).toContain("1 definiciones y 1 capturas");
  expect(JSON.parse(legacy)[0].records[0].values.a).toBe("original");
});
