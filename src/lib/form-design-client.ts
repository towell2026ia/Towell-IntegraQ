import type { AppFormDefinition, AppFormField } from "./form-data";
import type { FormImportDraft } from "./form-import-data";
import { uploadSignedFile } from "./repositories/direct-storage-upload";

const route="/api/ai/form-import";
const tickets=new WeakMap<File,{id:string;hash:string}>();
export interface DesignTiming {transfer:number;extraction:number;ai:number}
export interface DesignReview {
  before:AppFormField[];
  after:AppFormField[];
  wasActive:boolean;
  changes:string[];
  warnings:string[];
  timing:DesignTiming;
  newForm?:boolean;
  identity?:string;
  previous?:DesignReview;
}

export async function requestDesign<T>(params:Record<string,string>, cancel:AbortSignal, file?:File, onStage?:(value:string)=>void) {
  const signal=AbortSignal.any([cancel,AbortSignal.timeout(file?180000:55000)]);
  async function post(body:FormData|string) {
    const res=await fetch(route,{method:"POST",body,headers:typeof body==="string"?{"Content-Type":"application/json"}:undefined,signal});
    const data=await res.json().catch(()=>null);
    if(!res.ok || !data) throw new Error(data?.error??"No se completó la operación. Revisa la conexión.");
    return data;
  }
  const start=performance.now();
  let transferred=0;
  let response:T & {timing:DesignTiming};
  if(file && file.size>4*1024*1024) {
    const ticket=tickets.get(file)??{id:crypto.randomUUID(),hash:Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await file.arrayBuffer())),b=>b.toString(16).padStart(2,"0")).join("")};
    tickets.set(file,ticket);
    const metadata=(step:string)=>JSON.stringify({step,fields:params,id:ticket.id,sha256:ticket.hash,name:file.name,type:file.type,size:file.size});
    const grant=await post(metadata("prepare"));
    await uploadSignedFile(file,grant,bytes=>onStage?.("Subiendo archivo · "+Math.round(bytes/file.size*100)+" %"),signal);
    tickets.delete(file);
    transferred=Math.round(performance.now()-start);
    onStage?.("Preparando estructura…");
    response=await post(metadata("register"));
  } else {
    const body=new FormData();
    Object.entries(params).forEach(([k,v])=>body.set(k,v));
    if(file) body.set("file",file);
    onStage?.("Preparando estructura…");
    response=await post(body);
  }
  if(response.timing) response.timing.transfer+=transferred;
  return response;
}

export async function checkDesignSave(form:AppFormDefinition) {
  await requestDesign({mode:"check",processId:form.processId,fid:form.revision?form.id:"",status:form.status},AbortSignal.timeout(12000));
}
export type DesignDraft={draft:FormImportDraft};
export type DesignEdits={fields:AppFormField[];warnings:string[];changes:string[]};
