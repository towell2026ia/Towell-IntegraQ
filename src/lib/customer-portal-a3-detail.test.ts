import {createHash,randomUUID} from "node:crypto";
import {beforeEach,expect,it,vi} from "vitest";
import {readPortalA3} from "./customer-portal-a3-detail";
import {publishedActions,scopeA3Reader} from "./customer-portal-actions-reader";

vi.mock("server-only",()=>({}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({from,storage:{from:()=>({download})}})}));
const workspaceId=randomUUID(), id=randomUUID(), fileId=randomUUID();
const client=()=>({kind:"customer" as const,userId:null,companyId:randomUUID(),linkId:randomUUID(),workspaceId,companyName:"Cliente sintético"});
const a=client(),b=client();
const bytes="%PDF-1.7 prueba", sha256=createHash("sha256").update(bytes).digest("hex");
const download=vi.fn(async()=>({data:new Blob([bytes])}));
const action={id,folio:"AC-TEST",organization_id:workspaceId,external_organization_id:a.companyId,source:"customer",portal_visible:true,deleted_at:null,
  corrective_action_a3:{workflow_metadata:{portalPdf:{customerId:a.companyId,actionId:id,fileId}}},corrective_action_plans:[]};
const file={id:fileId,workspace_id:workspaceId,resource_type:"root2cause_official_pdf",resource_id:id,bucket_id:"integraq-private",deleted_at:null,
  object_path:"root2cause-official-pdf/"+workspaceId+"/"+id+"/"+sha256+".pdf",sha256};
const publishedRecords = [action];
const receipts: Record<string,unknown>[] = [];
function from(table:string){
  let rows:Record<string,unknown>[]=table==="corrective_actions"?publishedRecords:table==="file_objects"?[file]:table==="root2cause_redbooth_reservations"?receipts:[];
  const filter=(k:string,v:unknown)=>{rows=rows.filter(row=>row[k]===v);return q;};
  const q={select:()=>q,eq:filter,is:filter,in:async(k:string,values:unknown[])=>({data:rows.filter(row=>values.includes(row[k]))}),order:async()=>({data:rows}),maybeSingle:async()=>({data:rows[0]??null})};
  return q;
}
beforeEach(()=>{receipts.length=0;publishedRecords.splice(1);action.portal_visible=true;download.mockClear();});
it("uses the company from the private link and denies a second customer even with the correct action ID",async()=>{
  const secondId=randomUUID();
  publishedRecords.push({...action,id:secondId,folio:"AC-TEST-2"});
  expect((await (await publishedActions(a)).json()).actions.map((row:{id:string})=>row.id)).toEqual([id,secondId]);
  expect(await scopeA3Reader(b,a.companyId)).toBeNull();
  expect(await (await publishedActions(b)).json()).toEqual({actions:[]});
  for (const record of publishedRecords) {
    expect((await readPortalA3(b,record.id)).status).toBe(404);
    expect((await readPortalA3(b,record.id,undefined,true)).status).toBe(404);
  }
  expect((await readPortalA3(null,id)).status).toBe(403);
  expect(download).not.toHaveBeenCalled();
});
it("streams only the pinned document and revokes list, detail and PDF on withdrawal",async()=>{
  expect((await (await publishedActions(a)).json()).actions).toHaveLength(1);
  expect((await (await readPortalA3(a,id)).json()).folio).toBe(action.folio);
  const pdf=await readPortalA3(a,id,undefined,true);
  expect(pdf.headers.get("Cache-Control")).toContain("no-store");
  expect(await pdf.text()).toBe(bytes);
  action.portal_visible=false;
  expect(await (await publishedActions(a)).json()).toEqual({actions:[]});
  expect((await readPortalA3(a,id)).status).toBe(404);
  expect((await readPortalA3(a,id,undefined,true)).status).toBe(404);
  expect(download).toHaveBeenCalledTimes(1);
});
it("rejects changed PDF bytes and a publication withdrawn during download",async()=>{
  download.mockResolvedValueOnce({data:new Blob(["otro"])});
  expect((await readPortalA3(a,id,undefined,true)).status).toBe(503);
  download.mockImplementationOnce(async()=>{action.portal_visible=false;return {data:new Blob([bytes])};});
  expect((await readPortalA3(a,id,undefined,true)).status).toBe(404);
});

it("reports the same confirmed reading in the portal list and detail, including a failed refresh",async()=>{
  const verifiedAt="2026-12-04T16:20:00Z";
  const snapshot=async()=>{
    const list=await (await publishedActions(a)).json();
    const detail=await (await readPortalA3(a,id)).json();
    expect(list.actions[0].planProgress).toEqual(detail.planProgress);
    return detail.planProgress;
  };
  expect(await snapshot()).toEqual({linked:false,value:null,verifiedAt:null,unavailable:false});
  receipts.push({correlation:workspaceId+":"+id+":principal:2233821:6673813",state:"done",updated_at:verifiedAt,
    task:{id:17,projectId:2233821,listId:6673813,verifiedProgress:0,verifiedAt,progressUnavailable:true}});
  expect(await snapshot()).toEqual({linked:true,value:0,verifiedAt,unavailable:true});
});
