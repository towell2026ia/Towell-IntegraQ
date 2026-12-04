import {expect,it,vi} from "vitest";
vi.mock("server-only",()=>({}));
vi.mock("./redbooth-ledger",()=>({}));
vi.mock("./redbooth-mcp-auth",()=>({ConnectionError:class extends Error{}}));
vi.mock("./redbooth-mcp",()=>({listOfficialTools:async()=>[]}));
import {syncEntity,linked} from "./redbooth-operations";
import {syncOfficialPdf} from "./redbooth-pdf";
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

it.each([false,true])("recupera el binario sin duplicar el comentario (comentario previo: %s)",async(previousComment)=>{
  const digest="a".repeat(64),name="AC-1-A3-V1-"+digest+".pdf";
  const file={id:27,name,project_id:2233821,size:3,is_dir:false,backend:"redbooth",backend_id:"81"};
  const states=new Map<string,unknown>([["pdf-"+digest,{state:"uncertain",updated_at:"2020-01-01",task:{retryable:false}}]]);
  const ledger={read:async(k:string)=>states.get(k),claim:vi.fn(),audit:vi.fn(),
    finish:async(k:string,_lease:unknown,ok:boolean,task:unknown)=>states.set(k,{state:ok?"done":"uncertain",fingerprint:digest,task})};
  const comments:Record<string,unknown>[]=[];
  if(previousComment){
    states.set("attachment-"+digest,{state:"uncertain",updated_at:"2020-01-01",task:{retryable:false}});
    comments.push({id:102,project_id:2233821,target_type:"Task",target_id:101,body:"PDF oficial AC-1 · V1 ["+digest+"]",file_ids:[]});
  }
  const remote={task:vi.fn(),list:async(path:string,params:Record<string,unknown>)=>path==="files" && !params.target_id?[file]:path==="comments"?comments:[],
    rest:vi.fn(async(path:string,method?:string,body?:Record<string,unknown>)=>{
      if(path==="files/27")return file;
      if(path==="comments" && method==="POST"){comments.push({...body,id:102,project_id:2233821});return comments[0];}
      if(path==="comments/102" && method==="PUT"){Object.assign(comments[0],body);return comments[0];}
      throw new Error("Operación inesperada");
    })};
  for(let i=0;i<2;i++){
    await expect(syncOfficialPdf(remote as never,ledger as never,101,"AC-1",1,digest,Buffer.from("pdf"),"2026-12-04")).resolves.toEqual({id:27,name});
  }
  expect(comments).toHaveLength(1);
  expect(comments[0]).toMatchObject({target_id:101,file_ids:[27]});
  expect(remote.rest.mock.calls.filter(([path])=>path==="files")).toHaveLength(0);
});
