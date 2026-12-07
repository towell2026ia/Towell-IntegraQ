import { ROOT2CAUSE_REDBOOTH_ENABLED } from "@/lib/root2cause/redbooth-target";
import {after,NextResponse} from "next/server";
import {accessForDiscovery,beginConsent,connectionOrigin,connectionOwner,ConnectionError} from "@/lib/root2cause/redbooth-mcp-auth";
import {discoverRedboothTools} from "@/lib/root2cause/redbooth-mcp";
// Probe advertised fields only when readback was incomplete. No case contents or tokens in diagnostics.
let checkedAt=0;
function checkSubtaskSupport(token:string){
  if(Date.now()-checkedAt<900000)return;
  checkedAt=Date.now();
  after(async()=>{
    try{
      const catalog=await discoverRedboothTools(token);
      const fields=catalog.filter(t=>/subtask/i.test(t.name)).map(t=>[t.name,Object.keys(t.inputSchema.properties??{})]);
      console.info("root2cause.redbooth.subtask_fields",JSON.stringify(fields));
    }catch{console.info("root2cause.redbooth.subtask_fields","unavailable");}
  });
}
const headers={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"};
export async function POST(request:Request) {
  if (!ROOT2CAUSE_REDBOOTH_ENABLED) return new Response(null, { status: 404, headers });
  try {
    const origin=connectionOrigin(request);
    if(request.headers.get("origin")!==origin) throw new ConnectionError("Origen no autorizado.",403);
    const owner=await connectionOwner();
    const op=new URL(request.url).searchParams.get("operation");
    if(op==="connect") {
      const id=new URL(request.url).searchParams.get("a3");
      const actionId=id && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? id : undefined;
      return NextResponse.json({location:(await beginConsent(origin,owner,actionId)).href},{headers});
    }
    if(op==="sync"||op==="progress") {
      const body=await request.json().catch(()=>null);
      if(!body||typeof body!=="object")throw new ConnectionError("Solicitud inválida.",400);
      const {caseOperation}=await import("@/lib/root2cause/redbooth-case");
      const access=await accessForDiscovery(origin,owner);
      const prepare=async()=>{
        const {POST:preparePdf}=await import("@/app/api/root2cause/published-actions/[actionId]/pdf/route");
        const pdf=await preparePdf(request,{params:Promise.resolve({actionId:body.actionId})});
        if(!pdf.ok)throw new ConnectionError("No se pudo preparar el PDF oficial.",pdf.status);
      };
      const result=await caseOperation(op,body,owner,access,origin,prepare);
      if(op==="progress" && "limitation" in result && result.limitation)checkSubtaskSupport(access);
      return NextResponse.json(result,{headers});
    }
    if(op!=="discover") throw new ConnectionError("Operación no disponible.",400);
    const token=await accessForDiscovery(origin,owner);
    return NextResponse.json({tools:await discoverRedboothTools(token)},{headers});
  } catch(e) {
    return NextResponse.json({mapping:e instanceof ConnectionError && "pending" in e ? e.pending:undefined,error:e instanceof Error?e.message:"No se pudo completar la operación."},{status:e instanceof ConnectionError?e.status:502,headers});
  }
}
