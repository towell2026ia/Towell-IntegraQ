import {expect,it,vi} from "vitest";
vi.mock("server-only",()=>({}));
vi.mock("./redbooth-ledger",()=>({}));
vi.mock("./redbooth-mcp-auth",()=>({ConnectionError:class extends Error{}}));
vi.mock("./redbooth-mcp",()=>({listOfficialTools:async()=>[]}));
import {syncEntity,linked} from "./redbooth-operations";
const entity=linked({id:101,project_id:2233821,task_list_id:6673813,status:"open"});
it("reuses a confirmed task and blocks a second create after an ambiguous provider response",async()=>{
  const last={state:"done",fingerprint:"v1",task:entity,updated_at:"2020-01-01"};
  const ledger={read:vi.fn().mockResolvedValue(last),claim:vi.fn(),audit:vi.fn(),finish:vi.fn()};
  const mutate=vi.fn();
  expect(await syncEntity(ledger as never,"principal","v1",async()=>entity,mutate)).toEqual(entity);
  ledger.read.mockResolvedValue({...last,state:"uncertain",task:null});
  await expect(syncEntity(ledger as never,"principal","v1",async()=>undefined,mutate)).rejects.toThrow(/conciliación/);
  expect(mutate).not.toHaveBeenCalled();
});
it("updates the linked ID and confirms it through an independent read",async()=>{
  const ledger={read:vi.fn().mockResolvedValue({state:"done",fingerprint:"old",task:entity}),claim:vi.fn().mockResolvedValue("lease"),audit:vi.fn(),finish:vi.fn()};
  const mutate=vi.fn(),lookup=vi.fn().mockResolvedValue(entity);
  await syncEntity(ledger as never,"principal","new",lookup,mutate);
  expect(mutate).toHaveBeenCalledWith(101);
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(ledger.finish).toHaveBeenCalledWith("principal","lease",true,entity);
});
it("rejects a moved task or a subtask on another parent",()=>{
  expect(()=>linked({id:101,project_id:2233821,task_list_id:7})).toThrow();
  expect(()=>linked({id:201,task_id:100},101,"subtask")).toThrow();
});
