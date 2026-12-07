import "server-only";
import {createHash} from "node:crypto";
import {ConnectionError} from "./redbooth-mcp-auth";
import type {RedboothTools} from "./redbooth-mcp";
import {ROOT2CAUSE_REDBOOTH_TARGET as target} from "./redbooth-target";
import {operationLedger,type LinkedEntity} from "./redbooth-ledger";

type Row = Record<string,unknown>;
const api="https://redbooth.com/api/3/";
const numericId=(value:unknown)=>{const id=Number(value);if(!Number.isSafeInteger(id)||id<=0)throw new Error("Identificador externo inválido.");return id;};
export const hash=(value:string|Buffer)=>createHash("sha256").update(value).digest("hex");
export class RedboothHttpError extends ConnectionError {
  constructor(readonly remoteStatus:number,resource:string,detail:string) {super("Redbooth respondió HTTP "+remoteStatus+" en "+resource+"."+detail,remoteStatus===401||remoteStatus===403?remoteStatus:502);}
}

async function providerDetail(response:Response) {
  const challenge=response.headers.get("www-authenticate")??"";
  if(response.headers.get("cf-mitigated")==="challenge")return " La pasarela de Redbooth pidió una comprobación interactiva.";
  const error=await response.json().catch(()=>null);
  const details=[challenge,error?.error?.message,error?.error?.description,error?.error_description,error?.message,typeof error?.error==="string"?error.error:""].filter(Boolean).join(" ");
  const requested=challenge.match(/\bscope="([a-z ]+)"/i)?.[1];
  if(/insufficient.scope|required.scope|scope.*(required|invalid|insufficient)|does not have.*scope/i.test(details) || requested){
    return " El proveedor indica que el alcance OAuth es insuficiente."+(requested?" Alcance solicitado: "+requested+".":"");
  }
  if(/subscription|paid plan|upgrade|payment required/i.test(details))return " El proveedor indica una restricción de suscripción.";
  if(/invalid.token|token.*expired/i.test(details))return " Redbooth indica que la sesión OAuth ha vencido o es inválida.";
  if(response.headers.get("content-type")?.includes("text/html"))return " La pasarela devolvió una página HTML.";
  return "";
}

const ownerFields=["assigned_user_id","assigned_id","assigned_user_ids","assignee_id"];
const dateFields=["due_on","due_date"];
export function subtaskContract(catalog:RedboothTools["catalog"],name:string){
  const schema=catalog.find(t=>t.name===name)?.inputSchema;
  const props=schema?.properties??{};
  const assignee=ownerFields.find(k=>k in props);
  const date=dateFields.find(k=>k in props);
  return {assignee,date,properties:Object.keys(props),required:schema?.required??[]};
}
export function subtaskAssignment(row:Row) {
  return {
    owners:ownerFields.flatMap(k=>[row[k]].flat()).map(Number).filter(n=>Number.isSafeInteger(n)&&n>0),
    date:dateFields.map(k=>String(row[k]??"").slice(0,10)).find(d=>/^\d{4}-\d\d-\d\d$/.test(d))
  };
}
export function redboothOperations(access:string,tools?:RedboothTools) {
  async function rest(path:string,method="GET",body?:Row|FormData):Promise<unknown> {
    const form=body instanceof FormData;
    const response=await fetch(api+path,{method,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(12000),
      headers:{Authorization:"Bearer "+access,Accept:"application/json",...(!form&&body?{"Content-Type":"application/json"}:{})},
      body:form?body:body?JSON.stringify(body):undefined});
    if(!response.ok)throw new RedboothHttpError(response.status,path.split(/[/?]/,1)[0],await providerDetail(response));
    return response.json();
  }
  async function list(path:string,params:Record<string,string|number>,complete?:(page:Row[])=>boolean) {
    const rows:Row[]=[];
    for(let page=1;page<=50;page++){
      const query=new URLSearchParams(Object.entries({...params,page,per_page:100}).map(([k,v])=>[k,String(v)]));
      const batch=await rest(path+"?"+query);
      if(!Array.isArray(batch))throw new Error("Listado incompleto de Redbooth.");
      rows.push(...batch); if(batch.length<100 || complete?.(batch))return rows;
    }
    throw new Error("Redbooth devolvió un listado demasiado extenso para comprobarlo.");
  }
  async function write(toolName:string,path:string,method:"POST"|"PUT",body:Row,id?:number) {
    const tool=tools?.catalog.find(entry=>entry.name===toolName);
    if(tool && tools){
      const props=tool.inputSchema.properties??{};
      const args:Row={...body};
      if(id)args[toolName.endsWith("subtask")?"subtask_id":"task_id"]=id;
      if("workspace_id" in props && !("project_id" in props) && "project_id" in args){args.workspace_id=args.project_id;delete args.project_id;}
      if("title" in props && !("name" in props) && "name" in args){args.title=args.name;delete args.name;}
      if(Object.keys(args).every(key=>key in props) && (tool.inputSchema.required??[]).every(key=>key in args)){
        const result=await tools.client.callTool({name:tool.name,arguments:args},undefined,{timeout:15000});
        if(result.isError)throw new Error("Redbooth rechazó "+tool.name+". Consulta el avance antes de reintentar.");
        return;
      }
    }
    if(path==="subtasks" && Object.keys(body).some(k=>!["task_id","position","name","resolved"].includes(k)))
      throw new ConnectionError("El contrato de subtareas no permite confirmar asignación y fecha.",422);
    await rest(path,method,body);
  }
  async function projectMembers() {
    const people=await list("people",{project_id:target.projectId});
    const ids=new Set(people.filter(row=>Number(row.project_id)===target.projectId).map(row=>numericId(row.user_id)));
    const users=await list("users",{});
    return users.filter(user=>ids.has(Number(user.id))&&!user.deleted && user.active!==false && !user.deleted_at).map(user=>({id:numericId(user.id),name:[user.first_name,user.last_name].filter(Boolean).join(" "),email:String(user.email??"")}));
  }
  async function task(id:number) {
    const row=await rest("tasks/"+numericId(id)) as Row;
    if(Number(row.id)!==id || Number(row.project_id)!==target.projectId || Number(row.task_list_id)!==target.listId)throw new Error("La tarea ya no pertenece a la lista QTW autorizada.");
    return row;
  }
  async function assertList(){
    const row=await rest("task_lists/"+target.listId) as Row;
    if(Number(row.id)!==target.listId||Number(row.project_id)!==target.projectId)throw new Error("La lista no pertenece al proyecto QTW.");
  }
  const create=subtaskContract(tools?.catalog??[],"redbooth_create_subtask");
  const update=subtaskContract(tools?.catalog??[],"redbooth_update_subtask");
  const canUpdate=update.properties.includes("subtask_id") &&
    update.required.every(k=>["subtask_id","task_id",update.assignee,update.date].includes(k));
  async function completeAssignment(row:Row,memberId:number,dueDate:string){
    const actual=subtaskAssignment(row);
    const body:Row={};
    if(canUpdate && update.assignee && !actual.owners.length)
      body[update.assignee]=update.assignee==="assigned_user_ids"?[memberId]:memberId;
    if(canUpdate && update.date && !actual.date)body[update.date]=dueDate;
    if(!Object.keys(body).length)return row;
    const id=numericId(row.id), parent=numericId(row.task_id);
    if(update.required.includes("task_id"))body.task_id=parent;
    await task(parent);
    await write("redbooth_update_subtask","subtasks","PUT",body,id);
    const verified=(await list("subtasks",{task_id:parent})).find(r=>Number(r.id)===id && Number(r.task_id)===parent);
    if(!verified)throw new ConnectionError("No se pudo verificar la subtarea actualizada.",409);
    return verified;
  }
  return {list,rest,write,task,assertList,projectMembers,completeAssignment,
    assignee:create.assignee,date:create.date,verifyOwner:!!(create.assignee || canUpdate && update.assignee),
    verifyDate:!!(create.date || canUpdate && update.date)};
}

export function linked(row:Row,parent?:number,kind:"task"|"subtask"|"file"="task"):LinkedEntity {
  const id=numericId(row.id);
  if(kind==="task" && (Number(row.project_id)!==target.projectId||Number(row.task_list_id)!==target.listId) ||
    kind==="subtask" && (!parent||Number(row.task_id)!==parent) ||
    kind==="file" && (!parent||Number(row.project_id)!==target.projectId)) throw new Error("La respuesta no corresponde al expediente en QTW.");
  return {id,projectId:target.projectId,listId:target.listId,parentId:parent,url:"https://redbooth.com/a/#!/projects/"+target.projectId+"/tasks/"+(parent??id),
    status:kind==="subtask"?(row.resolved?"resuelta":"abierta"):String(row.status??"confirmado")};
}

export async function syncEntity(ledger:ReturnType<typeof operationLedger>,item:string,fingerprint:string,
  lookup:(id?:number,claimed?:boolean)=>Promise<LinkedEntity|undefined>,mutate:(id?:number)=>Promise<void>,
  recoverIncomplete?:()=>Promise<LinkedEntity|undefined>){
  const previous=await ledger.read(item);
  if(previous?.state==="reserved" && Date.now()-Date.parse(previous.updated_at)<120000)throw new Error("Hay una operación en curso. Actualiza el avance antes de reintentar.");
  const confirmed=await lookup(previous?.task?.id);
  const existing=confirmed??await recoverIncomplete?.();
  if(previous?.task?.id && !existing)throw new Error("El vínculo existente no pudo verificarse en QTW.");
  if(previous?.state==="done" && confirmed)return confirmed;
  if(previous && !existing && !previous.task?.retryable)throw new Error("Redbooth aún no confirma la operación anterior. La creación sigue pendiente de conciliación.");
  const lease=await ledger.claim(item,previous,fingerprint);
  let known=existing;
  try{
    await ledger.audit("iniciada",item,existing?.id);
    if(!existing || (!confirmed && item.startsWith("attachment-"))) await mutate(existing?.id);
    known=await lookup(existing?.id,true);
    if(!known)throw new Error("La escritura todavía no aparece en la consulta de Redbooth.");
    await ledger.audit("confirmada",item,known.id);
    await ledger.finish(item,lease,true,known);
    return known;
  } catch(error){
    const retryable=error instanceof RedboothHttpError && [400,401,403,404,422,429].includes(error.remoteStatus);
    await ledger.finish(item,lease,false,{...known,retryable});
    await ledger.audit("error: "+(error instanceof Error?error.message:"operación incierta"),item,known?.id);
    throw error;
  }
}
