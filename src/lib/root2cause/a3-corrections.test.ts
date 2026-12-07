import {expect,it,vi} from "vitest";
import {applyStageSuggestion,stageSnapshot,type StageSuggestion} from "./assistant";
import type {A3Analysis} from "@/lib/types";
import {linkIssues} from "./link-requirements";
import {mapProjectOwners, uniqueEmail} from "./redbooth-owners";
import {resolveRedboothOwner} from "./redbooth";
vi.mock("server-only",()=>({}));
const account=vi.fn(async(id:string)=>({data:{user:{id,email:"a@test.invalid"}}}));
const upsert=vi.fn(async()=>({error:null}));
let links:{profile_id:string;member_id:number}[]=[];
function from(table:string){
  const q={select:()=>q,eq:()=>q,in:()=>q,upsert,then:(ok:(r:unknown)=>void)=>ok({data:table==="profiles"?[{id:"a"},{id:"b"}]:links})};
  return q;
}
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({from,auth:{admin:{getUserById:account}}})}));
const plans=["a","b","c"].map(id=>({id,description:"Manual "+id,owner:"Ana",ownerUserId:"u",dueDate:"2026-12-12",status:id==="c"?"completed":"pending",causeCategory:"method",causeId:"k",cause:"Método"}));
const data={plans,causeItems:[{id:"k",category:"method",text:"Método"}]} as A3Analysis;
const stage:StageSuggestion={step:7,rationale:"",missingData:[],references:[],fields:{},actions:["c","b","a"].map(id=>({id,description:"Acción "+id,cause:"Otra",expectedResult:"Meta "+id,completionEvidence:"Registro",effectivenessMethod:"Comparación",documentRefs:[]}))};
it("edits by ID, respects manual content in full mode, protected rows, owners and original order",()=>{
  const snapshot=stageSnapshot(data,7);
  const full=applyStageSuggestion(data,stage,snapshot,false,true);
  expect(full.plans).toHaveLength(3);
  expect(full.plans[0]).toMatchObject({...plans[0],expectedResult:"Meta a"});
  const step=applyStageSuggestion(data,stage,snapshot);
  expect(step.plans[1]).toEqual({...plans[1],description:"Acción b",expectedResult:"Meta b",completionEvidence:"Registro",effectivenessMethod:"Comparación"});
  expect(step.plans[2]).toEqual(plans[2]);
  expect(()=>applyStageSuggestion(step,stage,snapshot)).toThrow(/cambió/);
  expect(()=>applyStageSuggestion(data,stage,snapshot,true)).toThrow(/validada/);
});
it("reports all missing plan fields with stable editor targets",()=>{
  const list=linkIssues({a3:data,source:"internal",area:"Área",title:"Título",problem:"Problema documentado",dueDate:"",owner:"Ana",processId:"p"}).map(i=>i.field);
  expect(list).toEqual(expect.arrayContaining(["owner","dueDate","plans.a.expectedResult","plans.b.effectivenessMethod","plans.c.completionEvidence"]));
});
it("does not assign by name or ambiguous email and reuses only confirmed project members",async()=>{
  const members=[{id:1,name:"Ana",email:"a@test.invalid"},{id:2,name:"B"}];
  expect(()=>resolveRedboothOwner("Ana",members)).toThrow();
  expect(uniqueEmail("A@test.invalid",members)?.id).toBe(1);
  expect(uniqueEmail("a@test.invalid",[...members,members[0]])).toBeUndefined();
  const owners=[{id:"a",name:"Ana"},{id:"b",name:"B"},{id:"a",name:"Ana"}];
  await expect(mapProjectOwners("org","user",owners,members,{})).rejects.toMatchObject({pending:expect.any(Array)});
  expect(account).toHaveBeenCalledTimes(2);
  await mapProjectOwners("org","user",owners,members,{a:1,b:2});
  expect(upsert).toHaveBeenCalledTimes(1);
  links=[{profile_id:"a",member_id:1},{profile_id:"b",member_id:2}];
  account.mockClear();
  expect((await mapProjectOwners("org","user",owners,members,{})).size).toBe(2);
  expect(account).not.toHaveBeenCalled();
  await expect(mapProjectOwners("org","user",owners,members.slice(1),{})).rejects.toMatchObject({pending:[expect.objectContaining({key:"a"})]});
});
