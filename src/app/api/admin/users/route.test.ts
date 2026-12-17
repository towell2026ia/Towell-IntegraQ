import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET, PATCH } from "./route";

const actor = "10000000-0000-4000-8000-000000000001";
const user = "10000000-0000-4000-8000-000000000002";
const revision = "2026-12-01T00:00:00+00:00";
const identity = { id:user, email:"local@example.invalid", email_confirmed_at:revision };
const account = {
  id:user, full_name:"Prueba", user_type:"internal", external_id:"USR-LOCAL", position_id:"PU-12",
  organization_id:"org", status:"active", workspace_mode:"production", updated_at:revision,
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
const updateIdentity = vi.fn();
const state = vi.fn<(name:string,args:unknown)=>{data:string}>(()=>({data:revision}));
const denied = new Set<string>();
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({
  auth:{getUser:()=>({data:{user:{id:actor}}})},
  from:()=>({select:()=>({eq:()=>({maybeSingle:()=>({data:profile})})})}),
  rpc:(name:string,args:{requested_permission:string})=>name==="has_permission"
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
  beforeEach(()=>{vi.clearAllMocks();denied.clear();profile.user_type="administrator";});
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
    expect((await patch({...data,status:"inactive"})).status).toBe(403);
    expect((await patch({...data,authUserId:actor})).status).toBe(403);
    expect(save).not.toHaveBeenCalled();
  });
  it("checks the authenticated operator and never accepts a client-supplied actor",async()=>{
    const op={authUserId:user,action:"bloquear",reason:"Prueba",revision,actor:user};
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
});
