import "server-only";
import type {operationLedger} from "./redbooth-ledger";
import {linked, redboothOperations, syncEntity} from "./redbooth-operations";
import {ROOT2CAUSE_REDBOOTH_TARGET as target} from "./redbooth-target";

type Remote=ReturnType<typeof redboothOperations>;
type FileRow=Record<string,unknown>;

function fileRecord(value:unknown):FileRow {
  const row=Array.isArray(value) && value.length===1 ? value[0] : value;
  if(!row || Array.isArray(row) || typeof row!=="object") throw new Error("Redbooth no devolvió el archivo solicitado.");
  return row as FileRow;
}

function receiptFor(folio:string,version:number,digest:string) {
  return "PDF oficial "+folio+" · V"+version+" ["+digest+"]";
}

async function attachedInComment(remote:Remote,parent:number,receipt:string,uploadId:number) {
  const comments=await remote.list("comments",{target_type:"Task",target_id:parent});
  const entries=comments.filter(r=>Number(r.project_id)===target.projectId && Number(r.target_id)===parent &&
    r.target_type==="Task" && r.body===receipt);
  return entries.some(r=>Array.isArray(r.upload_ids) && r.upload_ids.map(Number).includes(uploadId)) ? "attached" :
    entries.length ? "pending" : "absent";
}

export async function confirmedPdfInComment(remote:Remote,parent:number,id:number,folio:string,version:number,digest:string,size:number) {
  const row=fileRecord(await remote.rest("files/"+id));
  const name=folio+"-A3-V"+version+"-"+digest+".pdf";
  if(Number(row.id)!==id || Number(row.project_id)!==target.projectId || Number(row.size)!==size ||
    row.name!==name || row.backend!=="redbooth" || row.is_dir!==false)return;
  if(await attachedInComment(remote,parent,receiptFor(folio,version,digest),Number(row.backend_id))==="attached")return {id,name};
}

export async function syncOfficialPdf(remote:Remote,ledger:ReturnType<typeof operationLedger>,parent:number,folio:string,version:number,digest:string,bytes:Buffer,publishedAt:string) {
  const name=folio+"-A3-V"+version+"-"+digest+".pdf";
  const taskFilter={project_id:target.projectId,target_type:"Task",target_id:parent};
  const fileMatches=(row:FileRow)=>row.name===name && Number(row.project_id)===target.projectId &&
    Number(row.size)===bytes.length && row.is_dir===false && row.backend==="redbooth";
  let uploadedId:number|undefined;
  let uploadId=0;
  const binary=await syncEntity(ledger,"pdf-"+digest,digest,async knownId=>{
    let id=knownId??uploadedId;
    if(!id){
      // A published version can only have been sent at or after its creation.
      const oldest=Math.floor(Date.parse(publishedAt)/1000)-60;
      const results=await remote.list("files",{project_id:target.projectId,order:"created_at-DESC"},
        page=>page.some(r=>Number(r.created_at)>0 && Number(r.created_at)<oldest));
      const hits=results.filter(fileMatches);
      if(hits.length>1)throw new Error("Hay más de una copia del PDF con el mismo nombre en QTW.");
      if(!hits.length)return;
      id=Number(hits[0].id);
    }
    if(!Number.isSafeInteger(id)||id<=0)throw new Error("Identificador de archivo inválido.");
    const row=fileRecord(await remote.rest("files/"+id));
    if(Number(row.id)!==id || !fileMatches(row))throw new Error("El archivo encontrado no corresponde al PDF oficial en QTW.");
    uploadId=Number(row.backend_id);
    return linked(row,parent,"file");
  },async()=>{
    await remote.task(parent);
    const form=new FormData();
    for(const [key,value] of Object.entries({...taskFilter,name,backend:"redbooth",is_dir:false}))form.set(key,String(value));
    form.set("asset",new Blob([new Uint8Array(bytes)],{type:"application/pdf"}),name);
    const row=fileRecord(await remote.rest("files","POST",form));
    uploadedId=Number(row.id);
  });

  const attached=async()=>{
    const files=await remote.list("files",taskFilter);
    return files.some(row=>Number(row.id)===binary.id && fileMatches(row));
  };
  const receipt=receiptFor(folio,version,digest);
  const confirmedComment=async()=>{
    const state=await attachedInComment(remote,parent,receipt,uploadId);
    if(state==="pending"){
      throw new Error("El comentario del PDF existe, pero Redbooth aún no confirma el adjunto.");
    }
    return state==="attached";
  };
  await syncEntity(ledger,"attachment-"+digest,digest,async()=>{
    if(await attached() || await confirmedComment())return binary;
  },async existing=>{
    if(existing)return;
    await remote.task(parent);
    await remote.rest("files/"+binary.id,"PUT",{...taskFilter,name,backend:"redbooth",is_dir:false});
    if(await attached())return;
    if(!Number.isSafeInteger(uploadId)||uploadId<=0)throw new Error("Redbooth no confirmó el identificador de la carga.");
    await remote.rest("comments","POST",{target_type:"Task",target_id:parent,body:receipt,upload_ids:[uploadId]});
  });
  return {id:binary.id,name};
}
