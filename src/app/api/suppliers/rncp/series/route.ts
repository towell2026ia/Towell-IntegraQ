import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { canPerformRncp } from "@/lib/rncp/permissions";
import { mayReadSupplier } from "@/lib/rncp/read-access";
import { paginatedRows, rncpContext, RncpError, type RncpContext } from "@/lib/rncp/server";
import { parsePdfRncpIdentity, pdfReportDate, readRncpPdf } from "@/lib/rncp/pdf";
import { compareSeries, formatNumber, parseSeriesMatrix, type Evidence, type SeriesState } from "@/lib/rncp/series";
import type { SupplierIdentity } from "@/lib/rncp/import";

export const maxDuration=60;
const hash=(data:Uint8Array|string)=>createHash("sha256").update(data).digest("hex");
const response=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const fail=(e:unknown)=>response({error:e instanceof RncpError?e.message:"No se pudo comprobar la conciliación. Revisa el listado antes de reintentar."},e instanceof RncpError?e.status:503);
async function authorize(){
  const c=await rncpContext("admin");
  if(!canPerformRncp(c.session,"rncp.editar_rncp") || !canPerformRncp(c.session,"rncp.configurar_modulo") ||
    !canPerformRncp(c.session,"rncp.crear_rncp") || !mayReadSupplier(c.session,"consultar_documentos","consultar_expedientes","consultar_historicos"))
    throw new RncpError("No tienes permisos para conciliar la serie.",403);
  return c;
}
async function read(c:RncpContext):Promise<SeriesState>{
  const state=await c.supabase.rpc("iq_rncp_series_review");
  if(state.error||!Array.isArray(state.data?.reports))throw new RncpError("No se pudo consultar la serie completa. Reintenta.",503);
  return state.data;
}
function summary(s:SeriesState){return {next:s.next,verified:s.verified,paused:s.paused,version:s.version};}
export async function GET(){
  try{return response(summary(await read(await authorize())));}catch(e){return fail(e);}
}
export async function PATCH(request:Request){
  try{
    const c=await authorize(), body=await request.json();
    if(body.confirmed!==true||typeof body.paused!=="boolean"||typeof body.reason!=="string"||body.reason.trim().length<8)
      throw new RncpError("Confirma el ajuste y escribe el motivo.");
    const result=await c.supabase.rpc("iq_rncp_series_pause",{p_version:body.version,p_paused:body.paused,p_reason:body.reason});
    if(result.error)throw new RncpError("La serie cambió o faltan permisos. Vuelve a consultar.",409);
    const current=await read(c);
    if(current.paused!==body.paused)throw new RncpError("No se verificó el estado de la pausa.",409);
    return response(summary(current));
  }catch(e){return fail(e);}
}

async function prepareFile(c:RncpContext,pdf:Evidence,bytes:Uint8Array){
  const bucket=c.admin.storage.from("integraq-private");
  const existing=await c.admin.from("file_objects").select("id,resource_type,object_path,bucket_id")
    .eq("workspace_id",c.organizationId).eq("sha256",pdf.hash).in("resource_type",["supplier_rncp_original","supplier_rncp_import_pending"]).is("deleted_at",null).maybeSingle();
  if(existing.error || existing.data && (existing.data.resource_type!=="supplier_rncp_import_pending" || existing.data.bucket_id!=="integraq-private"))
    throw new RncpError(pdf.folio+" ya tiene un archivo registrado o no se pudo verificar su identidad.",409);
  // Stable, private, content-addressed staging allows recovery if the response is lost.
  const prefix="rncp-originals/"+c.organizationId+"/";
  const path=existing.data?.object_path ?? prefix+c.profile.id+"/"+pdf.hash+"/"+pdf.folio+".pdf";
  if(!path.startsWith(prefix))throw new RncpError("La ruta del original no pertenece a la organización.",409);
  if(!existing.data){
    const uploaded=await bucket.upload(path,bytes,{contentType:"application/pdf",upsert:false});
    if(uploaded.error && !/already exists|duplicate/i.test(uploaded.error.message))throw new RncpError("No se pudo guardar el original de "+pdf.folio,503);
  }
  const stored=await bucket.download(path);
  if(stored.error || !stored.data || hash(new Uint8Array(await stored.data.arrayBuffer()))!==pdf.hash)
    throw new RncpError("No se pudieron verificar los bytes guardados de "+pdf.folio,503);
  const identity={folio:pdf.folio,supplierCode:pdf.supplierCode,reportDate:pdf.reportDate,ambiguous:false};
  let fileId=existing.data?.id;
  if(!fileId){
    const saved=await c.supabase.rpc("iq_rncp_register_original",{p_report_id:null,p_file:{
      id:randomUUID(),name:pdf.filename,path,sha256:pdf.hash,mimeType:"application/pdf",sizeBytes:bytes.byteLength,identity}});
    if(saved.error||!saved.data?.fileId)throw new RncpError("Conservamos el PDF privado de "+pdf.folio+". Reintenta con el mismo archivo.",409);
    fileId=saved.data.fileId;
  }
  return {fileId,identity,pdfHash:pdf.hash};
}

export async function POST(request:Request){
  try{
    const c=await authorize(), form=await request.formData(), mode=form.get("mode");
    if(mode!=="preview" && mode!=="apply")throw new RncpError("Revisa el lote antes de aplicarlo.");
    const state=await read(c);
    const sheet=form.get("matrix");
    if(sheet && (!(sheet instanceof File)||!sheet.name.toLowerCase().endsWith(".xlsx")||sheet.size>4194304))
      throw new RncpError("Selecciona una matriz o extracto XLSX de hasta 4 MB.");
    const data=sheet instanceof File ? new Uint8Array(await sheet.arrayBuffer()):null;
    const source=data?hash(data):"";
    let rows;
    try{rows=data?parseSeriesMatrix(data):[];}catch(e){throw new RncpError(e instanceof Error?e.message:"Matriz ilegible.");}
    const documents:Evidence[]=[], errors:string[]=[], files=new Map<string,Uint8Array>();
    let duplicates=0;
    for(const file of form.getAll("pdf")){
      if(!(file instanceof File)||file.size>4194304||!file.name.toLowerCase().endsWith(".pdf"))throw new RncpError("Se requiere un PDF de hasta 4 MB por original.");
      const bytes=new Uint8Array(await file.arrayBuffer()), digest=hash(bytes);
      if(files.has(digest)){duplicates++;continue;}
      try{
        const text=await readRncpPdf(bytes);
        const {folio,supplierCode,ambiguous}=parsePdfRncpIdentity(text,file.name);
        const date=pdfReportDate(text), supplier=/^\s*Proveedor\s+(.+?)\s+N[uú]mero\s+de\s+Proveedor\b/im.exec(text)?.[1]?.trim();
        if(!date||!folio||ambiguous||!supplierCode||!supplier||!/\bF-CA-25\b/i.test(text))throw new Error();
        files.set(digest,bytes);
        documents.push({folio,supplierCode,supplier,hash:digest,reportDate:date,filename:file.name});
      }catch{errors.push(file.name+" requiere revisión de formato, folio, fecha o proveedor.");}
    }
    if(!rows.length&&!documents.length)throw new RncpError(errors.join(" ")||"Selecciona el listado o los originales.");
    const suppliers=await paginatedRows<SupplierIdentity>((from,to)=>c.admin.from("organizations").select("id,name,code,active",{count:"exact"})
      .eq("kind","supplier").or("owning_organization_id.is.null,owning_organization_id.eq."+c.organizationId).order("id").range(from,to));
    const extras=JSON.parse(String(form.get("extras")??"{}"));
    const candidates=compareSeries(rows,source,documents,state,suppliers,extras);
    const fingerprint=hash(JSON.stringify([c.profile.id,c.organizationId,state.version,candidates,errors,duplicates]));
    if(mode==="preview")return response({rows:candidates,fingerprint,next:state.next,version:state.version,duplicates,errors});
    if(fingerprint!==form.get("fingerprint")||errors.length)throw new RncpError("La revisión cambió o hay PDF ilegibles. Vuelve a comparar.",409);
    const reason=String(form.get("reason")??"").trim(), selected=form.getAll("selected");
    const chosen=candidates.filter(row=>selected.includes(row.folio));
    if(!chosen.length||chosen.length>500||chosen.length!==selected.length||reason.length<8||form.get("confirmed")!=="yes"||
      chosen.some(r=>r.kind==="blocked"||r.kind==="same"||(["test","draft","rectify"].includes(r.kind)&&!form.getAll("release").includes(r.folio))||
        (r.kind==="rectify"&&form.get("ruling:"+r.folio)!==r.folio)))
      throw new RncpError("Confirma cada excepción, los registros seleccionados y el motivo.");
    let next=Number(state.next.slice(4));
    for(const row of chosen){
      if(row.sequence>next)throw new RncpError("Falta respaldar "+formatNumber(next)+". No se permiten saltos.",409);
      if(row.sequence===next)next++;
    }
    if(form.get("next")!==formatNumber(next))throw new RncpError("Revisa el próximo consecutivo antes de aplicar.",409);
    const batchId=randomUUID(), prepared=[];
    for(const row of chosen){
      const attachment=row.pdf?await prepareFile(c,row.pdf,files.get(row.pdf.hash)!):{};
      prepared.push({...row,...attachment,ruling:row.kind==="rectify"?form.get("ruling:"+row.folio):null});
    }
    const attestation=await c.admin.rpc("iq_rncp_prepare_series",{p_id:batchId,p_org:c.organizationId,p_actor:c.profile.id,
      p_plan:{version:state.version,reason,fingerprint,rows:prepared}});
    if(attestation.error)throw new RncpError("No se pudo preparar la operación. Revisa los originales pendientes.",409);
    const applied=await c.supabase.rpc("iq_rncp_apply_series",{p_id:batchId,p_confirmed:true});
    if(applied.error)throw new RncpError("No se confirmó el lote "+batchId+". Vuelve a revisar la serie y los PDF pendientes.",409);
    const after=await read(c);
    const receipt=applied.data as {rows:{id:string;folio:string;pdf:string|null}[];next:string};
    if(receipt.rows.length!==chosen.length||receipt.next!==formatNumber(next)||receipt.rows.some(r=>!after.reports.some(
      a=>a.id===r.id&&a.folio===r.folio&&(!r.pdf||a.pdfs.includes(r.pdf)))))
      throw new RncpError("Lote guardado, verificación pendiente. Consulta la operación "+batchId+" antes de reintentar.",409);
    return response({id:batchId,total:receipt.rows.length,...summary(after)});
  }catch(e){return fail(e);}
}
