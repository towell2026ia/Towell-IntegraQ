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

async function findReceipt(remote:Remote,parent:number,receipt:string) {
  const comments=await remote.list("comments",{target_type:"Task",target_id:parent});
  const entries=comments.filter(r=>Number(r.project_id)===target.projectId && Number(r.target_id)===parent &&
    r.target_type==="Task" && r.body===receipt);
  if(entries.length>1)throw new Error("Hay más de un comentario de entrega del mismo PDF en la tarea.");
  return entries[0];
}

function hasFile(entry:FileRow|undefined,id:number) {
  return Boolean(entry && Array.isArray(entry.file_ids) && entry.file_ids.map(Number).includes(id));
}

export async function confirmedPdfInComment(remote:Remote,parent:number,id:number,folio:string,version:number,digest:string,size:number) {
  const row=fileRecord(await remote.rest("files/"+id));
  const name=folio+"-A3-V"+version+"-"+digest+".pdf";
  if(Number(row.id)!==id || Number(row.project_id)!==target.projectId || Number(row.size)!==size ||
    row.name!==name || row.backend!=="redbooth" || row.is_dir!==false)return;
  if(hasFile(await findReceipt(remote,parent,receiptFor(folio,version,digest)),id))return {id,name};
}

export async function syncOfficialPdf(remote:Remote,ledger:ReturnType<typeof operationLedger>,parent:number,folio:string,version:number,digest:string,bytes:Buffer,publishedAt:string) {
  const name=folio+"-A3-V"+version+"-"+digest+".pdf";
  const taskFilter={project_id:target.projectId,target_type:"Task",target_id:parent};
  const fileMatches=(row:FileRow)=>row.name===name && Number(row.project_id)===target.projectId &&
    Number(row.size)===bytes.length && row.is_dir===false && row.backend==="redbooth";
  let uploadedId:number|undefined;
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
  const delivery=()=>findReceipt(remote,parent,receipt);
  await syncEntity(ledger,"attachment-"+digest,digest,async()=>{
    if(await attached() || hasFile(await delivery(),binary.id))return binary;
  },async()=>{
    await remote.task(parent);
    if(await attached())return;
    const entry=await delivery();
    if(hasFile(entry,binary.id))return;
    const payload={target_type:"Task",target_id:parent,body:receipt,file_ids:[binary.id]};
    if(entry){
      if(!Number.isSafeInteger(entry.id)||!Array.isArray(entry.file_ids)||entry.file_ids.length)throw new Error("El comentario de entrega contiene una referencia de archivo inesperada.");
      await remote.rest("comments/"+entry.id,"PUT",payload);
    } else {
      await remote.rest("comments","POST",payload);
    }
  },async()=>{
    // A confirmed receipt permits updating that comment even after an uncertain first response.
    if(await delivery())return binary;
  });
  return {id:binary.id,name};
}
