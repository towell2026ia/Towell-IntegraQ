import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET, PATCH } from "./route";

const actor = "10000000-0000-4000-8000-000000000001";
const user = "10000000-0000-4000-8000-000000000002";
const revision = "2026-12-01T00:00:00+00:00";
const updated = "2026-12-02T00:00:00+00:00";
const identity = { id:user, email:"local@example.invalid", email_confirmed_at:revision };
const account = {
  id:user, full_name:"Prueba", user_type:"internal", external_id:"USR-LOCAL", position_id:"PU-12",
  organization_id:"org", status:"active", access_blocked:false, workspace_mode:"production", updated_at:revision,
};
const profile = {...account,id:actor,user_type:"administrator"};
const fixtures: Record<string,unknown[]> = {
  profiles:[account],positions:[{id:"PU-12",name:"Calidad",organization_id:"org"}],
  user_module_permissions:[{user_id:user,module_id:"forms",can_view:true}],
  user_module_action_permissions:[{user_id:user,module_id:"forms",action:"update"}],
  user_permission_overrides:[{user_id:user,permission:{code:"usuarios.ver"},allowed:false}],
  user_process_permissions:[{user_id:user,process_id:"P-13",document_role:"modifier",inherited_from_position_id:"PU-12"}],
};
const save = vi.fn<(name:string,args:unknown)=>{data:string}>(()=>({data:revision}));
const updateIdentity = vi.fn(()=>({error:null}));
const state = vi.fn((_name:string,args:{p_action:string;p_revision:string})=>{
  if (args.p_revision !== account.updated_at) return {data:null,error:{code:"40001"}};
  const action=args.p_action;
  account.access_blocked=action==="bloquear";
  account.status=account.access_blocked || action==="desactivar" ? "inactive" : "active";
  account.updated_at=account.updated_at===revision ? updated : "2026-12-03T00:00:00+00:00";
  return {data:account.updated_at};
});
const denied = new Set<string>();
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({
  auth:{getUser:()=>({data:{user:{id:actor}}})},
  from:()=>({select:()=>({eq:()=>({maybeSingle:()=>({data:profile})})})}),
  rpc:(name:string,args:{requested_permission:string;p_action:string;p_revision:string})=>name==="has_permission"
    ? {data:!denied.has(args.requested_permission)} : state(name,args),
})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({
  auth:{admin:{
    listUsers:()=>({data:{users:[identity]}}),getUserById:()=>({data:{user:identity}}),updateUserById:updateIdentity,
  }},
  from:(table:string)=>({select:()=>{
    const data=fixtures[table]??[];
    return {data,order:()=>({data,eq:()=>({data})}),eq:()=>({maybeSingle:()=>({data:data[0]})})};
  }}),
  rpc:(name:string,args:unknown)=>name==="iq_account_permission_inheritance"
    ? {data:{[user]:{"usuarios.ver":{available:true,inherited:true}}}} : save(name,args),
})}));

const patch=(body:unknown)=>PATCH(new Request("https://example.invalid/api/admin/users",{
  method:"PATCH",body:JSON.stringify(body),
}));
const read=async()=>(await (await GET()).json()).accounts[0];

describe("administración de cuentas",()=>{
  beforeEach(()=>{vi.clearAllMocks();denied.clear();profile.user_type="administrator";
    Object.assign(account,{updated_at:revision,status:"active",access_blocked:false});
  });
  it("does not rewrite unchanged permissions or identity on a round trip",async()=>{
    const data=await read();
    expect(data.specificPermissions).toEqual({"usuarios.ver":false});
    expect(data.permissionBasis["usuarios.ver"].inherited).toBe(true);
    expect((await patch(data)).status).toBe(200);
    expect(save).not.toHaveBeenCalled();
    expect(updateIdentity).not.toHaveBeenCalled();
  });
  it("passes only the edited decision, retaining module and process inheritance",async()=>{
    const data=await read();
    expect((await patch({...data,specificPermissions:{"evidencias.ver":false}})).status).toBe(200);
    expect(save).toHaveBeenCalledWith("iq_save_account_permissions",expect.objectContaining({
      p_user:user,p_actor:actor,p_modules:null,p_actions:null,p_processes:null,
      p_specific:{"evidencias.ver":false},p_profile:{changed_modules:[]},
    }));
    expect(updateIdentity).not.toHaveBeenCalled();
  });
  it("rejects stale and forged status changes",async()=>{
    const data=await read();
    expect((await patch({...data,revision:"old"})).status).toBe(409);
    expect((await patch({...data,status:"disabled"})).status).toBe(400);
    expect((await patch({...data,authUserId:actor})).status).toBe(403);
    expect(save).not.toHaveBeenCalled();
  });
  it("checks the authenticated operator and never accepts a client-supplied actor",async()=>{
    const op={authUserId:user,action:"bloquear",reason:"Prueba",stateConfirmed:true,revision,actor:user};
    expect((await patch({...op,reason:"  "})).status).toBe(400);
    expect((await patch({...op,authUserId:actor})).status).toBe(403);
    denied.add("usuarios.bloquear");
    expect((await patch(op)).status).toBe(403);
    denied.clear();
    profile.user_type="internal";
    expect((await patch(op)).status).toBe(403);
    expect(state).not.toHaveBeenCalled();
    profile.user_type="administrator";
    expect((await patch(op)).status).toBe(200);
    expect(state).toHaveBeenCalledWith("iq_change_account_state",{
      p_action:"bloquear",p_reason:"Prueba",p_user:user,p_revision:revision,
    });
  });

  it("accepts the published profile payload without reassigning defaults or permissions", async()=>{
    const data = await read();
    expect((await patch({...data,fullName:"Nombre revisado",preserveModuleAssignments:true,
      continuousImprovementRole:"submitter",inheritPermissions:[]})).status).toBe(200);
    expect(save).toHaveBeenCalledWith("iq_save_account_permissions",expect.objectContaining({
      p_profile:{full_name:"Nombre revisado",short_name:"Nombre r.",initials:"NR",changed_modules:[]},
      p_specific:{},p_modules:null,p_actions:null,p_processes:null,
    }));
  });

  it.each([
    ["active",false,"inactive","desactivar"],
    ["inactive",false,"active","reactivar"],
    ["inactive",true,"active","desbloquear"],
  ] as const)("resumes %s (blocked=%s) → %s via %s only after confirmation",async (status,blocked,next,action)=>{
    Object.assign(account,{status,access_blocked:blocked});
    const data = await read();
    const old = {...data,status:next,confirmed:true};
    delete old.blocked;
    const response = await patch(old);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({code:"STATE_CONFIRMATION_REQUIRED",action,error:expect.stringContaining("motivo")});
    const cookie = response.headers.get("set-cookie")!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).not.toContain(user);
    const resume = async()=>GET(new NextRequest("https://example.invalid/api/admin/users?resumeState=1",{
      headers:{cookie:cookie.split(";")[0]},
    }));
    expect((await (await GET()).json()).pendingState).toBeUndefined();
    const pending = await resume();
    expect((await pending.json()).pendingState).toEqual({userId:user,action});
    expect(pending.headers.get("set-cookie")).toContain("Max-Age=0");
    denied.add("usuarios."+action);
    expect((await (await resume()).json()).pendingState).toBeUndefined();
    expect((await patch(old)).status).toBe(403);
    denied.clear();
    account.updated_at=updated;
    expect((await (await resume()).json()).pendingState).toBeUndefined();
    account.updated_at=revision;
    expect((await patch({...old,reason:"Revisión"})).status).toBe(409);
    expect((await patch({...old,stateConfirmed:true,reason:"  "})).status).toBe(409);
    expect(state).not.toHaveBeenCalled();
    const confirmed = await patch({...old,stateConfirmed:true,reason:"  Revisión  "});
    expect(confirmed.status).toBe(200);
    expect(state).toHaveBeenCalledExactlyOnceWith("iq_change_account_state",{
      p_action:action,p_user:user,p_revision:revision,p_reason:"Revisión",
    });
    expect(save).not.toHaveBeenCalled();
    expect(updateIdentity).not.toHaveBeenCalled();
    expect((await read()).status).toBe(next);
    expect((await patch(old)).status).toBe(409);
    expect(state).toHaveBeenCalledTimes(1);
  });

  it("keeps a mixed edit pending and allows saving it first without altering state",async()=>{
    const data = await read();
    const draft = {...data,status:"inactive",specificPermissions:{"usuarios.ver":true}};
    const result = await patch(draft);
    expect(result.status).toBe(409);
    expect((await result.json()).code).toBe("SAVE_EDITS_FIRST");
    expect(result.headers.has("set-cookie")).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(state).not.toHaveBeenCalled();
    expect((await patch({...draft,status:"active"})).status).toBe(200);
    expect(save).toHaveBeenCalledWith("iq_save_account_permissions",expect.objectContaining({
      p_specific:{"usuarios.ver":true},p_modules:null,p_actions:null,p_processes:null,
    }));
  });

  it("rejects an unverified write, a missing confirmation and an incorrect state",async()=>{
    const op={authUserId:user,action:"bloquear",reason:"Control",revision};
    expect((await patch(op)).status).toBe(400);
    expect(state).not.toHaveBeenCalled();
    state.mockReturnValueOnce({data:updated});
    expect((await patch({...op,stateConfirmed:true})).status).toBe(409);
    state.mockImplementationOnce(()=>{
      Object.assign(account,{status:"inactive",access_blocked:false,updated_at:updated});
      return {data:updated};
    });
    expect((await patch({...op,stateConfirmed:true})).status).toBe(409);
  });

  it("does not report a second success for two confirmations of one revision",async()=>{
    const data = await read();
    const old = {...data,status:"inactive",stateConfirmed:true,reason:"Revisión"};
    const replies = await Promise.all([patch(old),patch(old)]);
    expect(replies.map(r=>r.status).sort()).toEqual([200,409]);
    expect(account.updated_at).toBe(updated);
    expect(save).not.toHaveBeenCalled();
  });

  it("confirms blocking and unblocking only after reading both status fields",async()=>{
    const op={authUserId:user,reason:"Control",stateConfirmed:true};
    expect((await patch({...op,action:"bloquear",revision})).status).toBe(200);
    expect(await read()).toMatchObject({blocked:true,status:"inactive"});
    expect((await patch({...op,action:"desbloquear",revision:updated})).status).toBe(200);
    expect(await read()).toMatchObject({blocked:false,status:"active"});
  });
});
