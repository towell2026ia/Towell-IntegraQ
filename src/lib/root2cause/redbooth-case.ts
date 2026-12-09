import {orderedA3Plans} from "@/lib/corrective-action-query";
import "server-only";
import {createClient} from "@/lib/supabase/server";
import {operationLedger} from "./redbooth-ledger";
import {withRedboothClient} from "./redbooth-mcp";
import {ConnectionError} from "./redbooth-mcp-auth";
import {linked,redboothOperations,subtaskAssignment,syncEntity,hash} from "./redbooth-operations";
import {ROOT2CAUSE_REDBOOTH_TARGET as target} from "./redbooth-target";
import {mapProjectOwners} from "./redbooth-owners";
import {mapStoredAction} from "@/lib/corrective-action-storage";
import {linkIssues} from "./link-requirements";
import {correctiveActionPlanColumns} from "@/lib/corrective-action-query";
import {delivery,refreshProgress} from "./redbooth-progress";
import {syncOfficialPdf} from "./redbooth-pdf";

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type Row=Record<string,unknown>;
function one(rows:Row[]) {if(rows.length>1)throw new ConnectionError("Se encontró más de un vínculo coincidente en QTW.",409);return rows[0];}
function string(value:unknown){return typeof value==="string"?value.trim():"";}

export async function caseOperation(operation:string,body:Row,owner:string,getAccess:()=>Promise<string>,origin:string,preparePdf:()=>Promise<void>){
  const [org,actor]=owner.split(":");
  const actionId=string(body.actionId);
  if(!uuid.test(actionId))throw new ConnectionError("Identificador de expediente inválido.",400);
  const db=await createClient();
  const scope=await db.rpc("iq_u08_read_case",{p_action:actionId});
  if(scope.error||scope.data!==true)throw new ConnectionError("Expediente fuera del alcance autorizado.",403);
  const result=await db.from("corrective_actions").select(correctiveActionPlanColumns)
    .eq("id",actionId).eq("organization_id",org).neq("source","supplier").is("deleted_at",null).maybeSingle();
  if(result.error||!result.data)throw new ConnectionError("No se encontró el expediente autorizado.",404);
  const action=result.data;
  const analysis=Array.isArray(action.corrective_action_a3)?action.corrective_action_a3[0]:action.corrective_action_a3;
  if(!analysis)throw new ConnectionError("El expediente carece de un análisis persistido.",409);
  const link=await delivery(org,actionId);
  if(operation==="progress"){
    if(!link)return {state:"pendiente",progress:null};
    return {state:"confirmada",...await refreshProgress(link,getAccess)};
  }
  const access=await getAccess();
  if(operation==="complete-assignments"){
    if(!link || action.status==="closed" || body.expectedUpdatedAt!==action.updated_at)
      throw new ConnectionError("Actualiza el expediente antes de recuperar los campos.",409);
    const parent=link.parent.task.id;
    const ledger=operationLedger(org,actionId,actor);
    return withRedboothClient(access,async tools=>{
      const remote=redboothOperations(access,tools);
      if(!remote.verifyOwner || !remote.verifyDate)throw new ConnectionError("Redbooth no admite completar responsable y fecha en esta conexión.",409);
      await remote.task(parent);
      const rows=await remote.list("subtasks",{task_id:parent});
      const pending=link.unverified.flatMap(({planId,task})=>{
        const plan=action.corrective_action_plans.find(p=>p.id===planId);
        const row=one(rows.filter(r=>Number(r.task_id)===parent && Number(r.id)===task.id));
        if(!row || row.resolved!==false)return [];
        const current=subtaskAssignment(row);
        if(current.date && current.owners.length)return [];
        if(!plan || !plan.owner_id || !plan.due_date || plan.description!==task.sourceTitle || plan.owner_name!==task.sourceOwner)
          throw new ConnectionError("El plan cambió desde la vinculación. Se conservaron los datos de Redbooth.",409);
        return [{plan,task,needsOwner:!current.owners.length}];
      });
      const people=pending.filter(p=>p.needsOwner).map(({plan})=>({id:plan.owner_id,name:plan.owner_name}));
      const choices=(body.members && typeof body.members==="object"?body.members:{}) as Record<string,number>;
      const owners=people.length?await mapProjectOwners(org,actor,people,await remote.projectMembers(),choices):new Map();
      for(const {plan,task,needsOwner} of pending){
        const member=needsOwner?owners.get(plan.owner_id)?.id:undefined;
        if(needsOwner && (!member || (task.ownerId && member!==task.ownerId)))
          throw new ConnectionError("La identidad confirmada no corresponde a la asignación original.",409);
        const item="assignment-"+plan.id;
        await syncEntity(ledger,item,hash(JSON.stringify([task.id,member,plan.due_date])),async (_,claimed)=>{
          const current=one((await remote.list("subtasks",{task_id:parent})).filter(r=>Number(r.task_id)===parent && Number(r.id)===task.id));
          if(!current || current.resolved!==false)throw new ConnectionError("Cambió la subtarea. Actualiza el avance.",409);
          if(!claimed)return linked(current,parent,"subtask");
          const before=subtaskAssignment(current);
          if(!before.owners.length && !member)throw new ConnectionError("Cambió la asignación. Actualiza el avance.",409);
          const actual=await remote.completeAssignment(current,member??before.owners[0],plan.due_date);
          const confirmed=subtaskAssignment(actual);
          if(!confirmed.owners.includes(before.owners[0]??member) || confirmed.date!==(before.date??plan.due_date))
            throw new ConnectionError("Redbooth no confirmó todos los campos de la subtarea.",422);
          return {...linked(actual,parent,"subtask"),assignmentVerified:true,ownerId:confirmed.owners[0]};
        },async()=>{throw new ConnectionError("La recuperación no permite crear subtareas.",409);});
      }
      const updated=await delivery(org,actionId);
      if(!updated)throw new ConnectionError("No se pudo verificar la vinculación.",409);
      return {state:"confirmada",...await refreshProgress(updated,access)};
    });
  }
  if(link){
    return {state:"confirmada",...await refreshProgress(link,access)};
  }
  if(operation!=="sync") throw new ConnectionError("Operación no disponible.",400);
  const stored=mapStoredAction(action);
  const issues=linkIssues(stored);
  if(issues.length)throw new ConnectionError(issues.map(issue=>issue.message).join(" · "),422);
  const identity=stored.ownerId!;
  const plans=orderedA3Plans(action.corrective_action_plans??[],analysis.workflow_metadata?.planOrder);
  const ledger=operationLedger(org,actionId,actor);
  async function run(remote:ReturnType<typeof redboothOperations>){
    await remote.assertList();
    if(!remote.verifyOwner || !remote.verifyDate)throw new ConnectionError("Redbooth no ofreció la asignación y fecha de subtareas. Reintenta cuando el servicio esté disponible.",409);
    const members=await remote.projectMembers();
    const mappings=(body.members && typeof body.members==="object"?body.members:{}) as Record<string,number>;
    const owners=await mapProjectOwners(org,actor,[{id:identity,name:action.owner_name},
      ...plans.map(p=>({id:p.owner_id,name:p.owner_name}))],members,mappings);
    const mainOwner=owners.get(identity)!;
    const children=plans.map(plan=>({plan,member:owners.get(plan.owner_id)!}));
    await preparePdf();
    const caseTitle=string(analysis.workflow_metadata?.descriptiveTitle)||action.title;
    const titles=Object.fromEntries(plans.map(p=>[p.id,p.description]));
    const mainTitle=caseTitle;
    const fileResult=await db.from("file_objects").select("id,bucket_id,object_path,sha256,size_bytes,version,created_at")
      .eq("workspace_id",org).eq("resource_type","root2cause_official_pdf").eq("resource_id",actionId).eq("is_current",true).is("deleted_at",null).maybeSingle();
    const file=fileResult.data;
    if(!plans.length)throw new ConnectionError("El plan requiere al menos una acción correctiva.",422);
    if(fileResult.error||!file||file.bucket_id!=="integraq-private" || !/^[a-f0-9]{64}$/.test(file.sha256) ||
      file.object_path!=="root2cause-official-pdf/"+org+"/"+actionId+"/"+file.sha256+".pdf")throw new ConnectionError("Genera el PDF oficial vigente antes de sincronizar.",409);
    const download=await db.storage.from(file.bucket_id).download(file.object_path);
    if(download.error||!download.data)throw new ConnectionError("No se autorizó leer el PDF oficial.",403);
    const bytes=Buffer.from(await download.data.arrayBuffer());
    if(hash(bytes)!==file.sha256||!bytes.includes(Buffer.from("/Subject (IntegraQ A3 analysis v2)")))throw new ConnectionError("Genera una versión oficial del formato A3 actualizado.",409);
    const process=action.process_id?await db.from("processes").select("name").eq("id",action.process_id).eq("organization_id",org).maybeSingle():null;
    const title=mainTitle;
    if(title.length>240)throw new ConnectionError("El título supera 240 caracteres.",422);
    const processName=action.process_id?process?.data?.name:string(action.area);
    if(!processName)throw new ConnectionError("El proceso del expediente no está disponible.",422);
    const marker="Expediente "+action.folio+": "+origin+"/?a3="+actionId+"#corrective-actions";
    const description=[action.problem,"Proceso: "+processName,"Responsable: "+action.owner_name,"Fecha compromiso: "+action.due_date,
      "Causa raíz: "+analysis.root_cause,marker,
      ...children.map(({plan,member},i)=>["Acción "+(i+1)+": "+plan.description,"Causa: "+plan.cause_text,"Responsable: "+member.name,
        "Compromiso: "+plan.due_date,"Resultado esperado: "+plan.expected_result,"Evidencia requerida: "+plan.completion_evidence,
        "Efectividad: "+plan.effectiveness_method,"Estado: "+plan.status].join("\n"))].join("\n\n");
    const main={project_id:target.projectId,task_list_id:target.listId,name:action.folio+" · "+title,description,due_on:action.due_date,assigned_user_ids:[mainOwner.id]};

    const parent=await syncEntity(ledger,"principal",hash(JSON.stringify(main)),async id=>{
      const row=id?await remote.task(id):one((await remote.list("tasks",{project_id:target.projectId,task_list_id:target.listId})).filter(r=>Number(r.task_list_id)===target.listId && (string(r.description).includes(marker)||string(r.description).includes("[IntegraQ A3 "+actionId+"]"))));
      if(row && !id && (string(row.name)!==main.name || !string(row.description).includes(marker) || string(row.due_on)!==main.due_on ||
        !(Array.isArray(row.assigned_user_ids)?row.assigned_user_ids.map(Number).includes(mainOwner.id):Number(row.assigned_id)===mainOwner.id))) {
        throw new ConnectionError("Redbooth no confirmó la tarea principal, su responsable o su fecha.",422);
      }
      return row?{...linked(row),displayTitle:title,sourceTitle:caseTitle,sourceOwner:action.owner_name??"",ownerId:mainOwner.id}:undefined;
    },async ()=>{

      await remote.write("redbooth_create_task","tasks","POST",main);
    });
    const limitations=new Set<string>();
    const initialRows=await remote.list("subtasks",{task_id:parent.id});
    const base=initialRows.length ? Math.min(...initialRows.map(row=>Number(row.position))) : 1;
    for(const [i,{plan,member}] of children.entries()){
      const subTitle=titles[plan.id];
      if(!subTitle||subTitle.length>1000)throw new ConnectionError("Revisa el título de la subtarea.",422);
      const suffix=" [IntegraQ "+plan.id+"]";
      const name=(i+1)+". "+subTitle;
      // Only REST supports position. The advertised MCP update tool handles assignment after ID readback.
      const sub={task_id:parent.id,name,position:base+i,resolved:["completed","effective","closed"].includes(plan.status)};
      const reservation=await ledger.read(plan.id);
      let createdHere=false;
      await syncEntity(ledger,plan.id,hash(JSON.stringify(sub)),async (id,claimed)=>{
        const row=one((await remote.list("subtasks",{task_id:parent.id})).filter(r=>Number(r.task_id)===parent.id && (id?Number(r.id)===id:string(r.name).endsWith(suffix)||string(r.name)===name)));
        if(!row)return;
        if(!id && !createdHere && !reservation && !string(row.name).endsWith(suffix))
          throw new ConnectionError("Existe una subtarea homónima sin vínculo confirmado. Revisa el plan.",409);
        if(!id && row.resolved!==sub.resolved)throw new ConnectionError("No se confirmó el estado inicial de la subtarea.",409);
        // Never alter a confirmed receipt. Only finish missing fields on an initial delivery.
        if(!claimed && reservation?.state!=="done")return linked(row,parent.id,"subtask");
        const actual=claimed?await remote.completeAssignment(row,member.id,plan.due_date):row;
        const assignment=subtaskAssignment(actual);
        const correctOwner=assignment.owners.includes(member.id);
        const correctDate=assignment.date===plan.due_date;
        if(claimed && remote.verifyOwner && !correctOwner)
          throw new ConnectionError("Acción "+(i+1)+" · Redbooth no confirmó al responsable.",422);
        if(claimed && remote.verifyDate && !correctDate)
          throw new ConnectionError("Acción "+(i+1)+" · Redbooth no confirmó la fecha.",422);
        if(!correctOwner)limitations.add("responsable");
        if(!correctDate)limitations.add("fecha");
        return {...linked(actual,parent.id,"subtask"),displayTitle:subTitle,sourceTitle:plan.description,sourceOwner:plan.owner_name??"",...(correctOwner?{ownerId:member.id}:{}),assignmentVerified:correctOwner && correctDate};
      },async ()=>{
        await remote.task(parent.id);
        await remote.rest("subtasks","POST",sub);
        createdHere=true;
      });
    }
    const ordered=(await remote.list("subtasks",{task_id:parent.id})).filter(r=>Number(r.task_id)===parent.id)
      .sort((a,b)=>Number(a.position)-Number(b.position));
    const ids=await Promise.all(plans.map(async plan=>(await ledger.read(plan.id))?.task?.id));
    const observed=ordered.filter(r=>ids.includes(Number(r.id)));
    if(observed.length!==ids.length || observed.some((row,i)=>Number(row.id)!==ids[i]))throw new ConnectionError("Redbooth no confirmó el orden del plan.",409);
    await syncOfficialPdf(remote,ledger,parent.id,action.folio,file.version,file.sha256,bytes,file.created_at);
    const confirmed=await delivery(org,actionId);
    if(!confirmed)throw new ConnectionError("Vinculación incompleta.",409);
    return {state:"confirmada",...await refreshProgress(confirmed,access),
      limitation:limitations.size?"Vínculo creado. Redbooth no confirmó "+[...limitations].join(" y ")+" en subtareas.":undefined};
  }
  const runWithRest=()=>run(redboothOperations(access));
  return withRedboothClient(access,tools=>run(redboothOperations(access,tools)),runWithRest);
}
