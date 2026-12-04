import "server-only";
import {createClient} from "@/lib/supabase/server";
import {operationLedger} from "./redbooth-ledger";
import {withRedboothClient} from "./redbooth-mcp";
import {ConnectionError} from "./redbooth-mcp-auth";
import {linked,redboothOperations,syncEntity,hash} from "./redbooth-operations";
import {ROOT2CAUSE_REDBOOTH_TARGET as target} from "./redbooth-target";
import {resolveRedboothOwner} from "./redbooth";

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type Row=Record<string,unknown>;
function one(rows:Row[]) {if(rows.length>1)throw new ConnectionError("Se encontró más de un vínculo coincidente en QTW.",409);return rows[0];}
function string(value:unknown){return typeof value==="string"?value.trim():"";}

export async function caseOperation(operation:string,body:Row,owner:string,access:string,origin:string){
  const [org,actor]=owner.split(":");
  const actionId=string(body.actionId);
  if(!uuid.test(actionId))throw new ConnectionError("Identificador de expediente inválido.",400);
  const db=await createClient();
  const scope=await db.rpc("iq_u08_read_case",{p_action:actionId});
  if(scope.error||scope.data!==true)throw new ConnectionError("Expediente fuera del alcance autorizado.",403);
  const result=await db.from("corrective_actions").select("id,folio,title,problem,owner_name,due_date,process_id,corrective_action_a3(root_cause,workflow_metadata),corrective_action_plans(id,description,owner_name,due_date,status,cause_text,expected_result,completion_evidence,effectiveness_method)")
    .eq("id",actionId).eq("organization_id",org).neq("source","supplier").is("deleted_at",null).maybeSingle();
  if(result.error||!result.data)throw new ConnectionError("No se encontró el expediente autorizado.",404);
  const action=result.data;
  const analysis=Array.isArray(action.corrective_action_a3)?action.corrective_action_a3[0]:action.corrective_action_a3;
  if(!analysis)throw new ConnectionError("El expediente carece de un análisis persistido.",409);
  const plans=action.corrective_action_plans??[];
  const ledger=operationLedger(org,actionId,actor);
  async function run(remote:ReturnType<typeof redboothOperations>){
    await remote.assertList();
    const members=await remote.projectMembers();
    const record=await ledger.read("principal");
    const planRecords=new Map(await Promise.all(plans.map(async plan=>[plan.id,await ledger.read(plan.id)] as const)));
    const caseTitle=string(analysis.workflow_metadata?.descriptiveTitle)||action.title;
    const storedTitle=(item:string,source:string)=>{const link=item==="principal"?record:planRecords.get(item);return link?.task?.sourceTitle===source?link.task.displayTitle:undefined;};
    const titles=Object.fromEntries(plans.map(p=>[p.id,storedTitle(p.id,p.description)??p.description]));
    const mainTitle=storedTitle("principal",caseTitle)??caseTitle;
    if(operation==="progress"){
      const id=record?.task?.id;
      if(!id)return {titles,mainTitle,members,task:null,subtasks:[],files:[],state:record?.state??"pendiente"};
      const task=linked(await remote.task(id));
      const subtasks=(await remote.list("subtasks",{task_id:id})).map(row=>({...linked(row,id,"subtask"),name:string(row.name)}));
      const files=await remote.list("files",{project_id:target.projectId,target_type:"Task",target_id:id});
      return {titles,mainTitle,members,task,subtasks,files:files.filter(f=>Number(f.project_id)===target.projectId).map(f=>({id:f.id,name:f.name})),state:record?.state};
    }
    if(!plans.length)throw new ConnectionError("El plan requiere al menos una acción correctiva.",422);
    const fileResult=await db.from("file_objects").select("id,bucket_id,object_path,sha256,size_bytes,version")
      .eq("workspace_id",org).eq("resource_type","root2cause_official_pdf").eq("resource_id",actionId).eq("is_current",true).is("deleted_at",null).maybeSingle();
    const file=fileResult.data;
    if(fileResult.error||!file||file.bucket_id!=="integraq-private" || !/^[a-f0-9]{64}$/.test(file.sha256) ||
      file.object_path!=="root2cause-official-pdf/"+org+"/"+actionId+"/"+file.sha256+".pdf")throw new ConnectionError("Genera el PDF oficial vigente antes de sincronizar.",409);
    const download=await db.storage.from(file.bucket_id).download(file.object_path);
    if(download.error||!download.data)throw new ConnectionError("No se autorizó leer el PDF oficial.",403);
    const bytes=Buffer.from(await download.data.arrayBuffer());
    if(hash(bytes)!==file.sha256||!bytes.includes(Buffer.from("/Subject (IntegraQ A3 analysis v2)")))throw new ConnectionError("Genera una versión oficial del formato A3 actualizado.",409);
    const process=action.process_id?await db.from("processes").select("name").eq("id",action.process_id).eq("organization_id",org).maybeSingle():null;
    const mappings=(body.members && typeof body.members==="object"?body.members:{}) as Record<string,number>;
    const assignee=(key:string,name:string)=>{
      const previous=key==="principal"?record?.task:planRecords.get(key)?.task;
      return resolveRedboothOwner(name,members,mappings[key]??(previous?.sourceOwner===name?previous.ownerId:undefined));
    };
    const mainOwner=assignee("principal",action.owner_name??"");
    const children=plans.map(plan=>({plan,member:assignee(plan.id,plan.owner_name??"")}));
    const title=string(body.title)||mainTitle;
    if(title.length>240)throw new ConnectionError("El título supera 240 caracteres.",422);
    const required=[action.folio,title,action.problem,process?.data?.name,action.owner_name,action.due_date,analysis.root_cause,
      ...plans.flatMap(p=>[p.description,p.owner_name,p.due_date,p.cause_text,p.expected_result,p.completion_evidence,p.effectiveness_method])];
    if(required.some(v=>!string(v)))throw new ConnectionError("Faltan campos del expediente o del plan. Revisa causa, proceso, responsables, fechas, resultado, evidencia y efectividad.",422);
    const marker="[IntegraQ A3 "+actionId+"]";
    const description=[marker,action.problem,"Proceso: "+process?.data?.name,"Responsable: "+action.owner_name,"Fecha compromiso: "+action.due_date,
      "Causa raíz: "+analysis.root_cause,"Expediente "+action.folio+": "+origin+"/?a3="+actionId+"#corrective-actions",
      ...children.map(({plan,member},i)=>["Acción "+(i+1)+": "+plan.description,"Causa: "+plan.cause_text,"Responsable: "+member.name+" (Redbooth "+member.id+")",
        "Compromiso: "+plan.due_date,"Resultado esperado: "+plan.expected_result,"Evidencia requerida: "+plan.completion_evidence,
        "Efectividad: "+plan.effectiveness_method,"Estado: "+plan.status].join("\n"))].join("\n\n");
    const main={project_id:target.projectId,task_list_id:target.listId,name:action.folio+" · "+title,description,due_on:action.due_date,assigned_user_ids:[mainOwner.id]};
    let verifyMain=false;
    const parent=await syncEntity(ledger,"principal",hash(JSON.stringify(main)),async id=>{
      const row=id?await remote.task(id):one((await remote.list("tasks",{project_id:target.projectId,task_list_id:target.listId})).filter(r=>Number(r.task_list_id)===target.listId && string(r.description).includes(marker)));
      if(row && verifyMain && (string(row.name)!==main.name || string(row.description)!==main.description || string(row.due_on)!==main.due_on ||
        !(Array.isArray(row.assigned_user_ids)?row.assigned_user_ids.map(Number).includes(mainOwner.id):Number(row.assigned_id)===mainOwner.id))) {
        throw new Error("Redbooth no confirmó los datos actualizados de la tarea principal.");
      }
      return row?{...linked(row),displayTitle:title,sourceTitle:caseTitle,sourceOwner:action.owner_name??"",ownerId:mainOwner.id}:undefined;
    },async id=>{
      verifyMain=true;
      await remote.write(id?"redbooth_update_task":"redbooth_create_task",id?"tasks/"+id:"tasks",id?"PUT":"POST",main,id);
    });
    const subtasks=[];
    for(const [i,{plan,member}] of children.entries()){
      const overrides=body.titles && typeof body.titles==="object"?body.titles as Row:{};
      const subTitle=string(overrides[plan.id])||titles[plan.id];
      if(!subTitle||subTitle.length>1000)throw new ConnectionError("Revisa el título de la subtarea.",422);
      const suffix=" [IntegraQ "+plan.id+"]";
      const sub={task_id:parent.id,name:subTitle+suffix,position:i+1,resolved:["completed","effective","closed"].includes(plan.status)};
      let verifySubtask=false;
      const item=await syncEntity(ledger,plan.id,hash(JSON.stringify(sub)),async id=>{
        const row=one((await remote.list("subtasks",{task_id:parent.id})).filter(r=>Number(r.task_id)===parent.id && (id?Number(r.id)===id:string(r.name).endsWith(suffix))));
        if(row && verifySubtask && (row.name!==sub.name || row.resolved!==sub.resolved))throw new Error("Redbooth no confirmó los datos actualizados de la subtarea.");
        return row?{...linked(row,parent.id,"subtask"),displayTitle:subTitle,sourceTitle:plan.description,sourceOwner:plan.owner_name??"",ownerId:member.id}:undefined;
      },async id=>{
        verifySubtask=true;
        await remote.task(parent.id);
        await remote.write(id?"redbooth_update_subtask":"redbooth_create_subtask",id?"subtasks/"+id:"subtasks",id?"PUT":"POST",sub,id);
      });
      subtasks.push(item);
    }
    const name=action.folio+"-A3-V"+file.version+"-"+file.sha256+".pdf";
    const pdf=await syncEntity(ledger,"pdf-"+file.sha256,file.sha256,async id=>{
      const files=await remote.list("files",{project_id:target.projectId,target_type:"Task",target_id:parent.id});
      const row=one(files.filter(r=>r.name===name && (!id||id===Number(r.id))&&Number(r.project_id)===target.projectId && Number(r.size)===bytes.length && !r.is_dir));
      return row?linked(row,parent.id,"file"):undefined;
    },async ()=>{
      await remote.task(parent.id);
      const form=new FormData();
      form.set("project_id",String(target.projectId));form.set("target_type","Task");form.set("target_id",String(parent.id));
      form.set("is_dir","false");form.set("name",name);form.set("backend","redbooth");form.set("asset",new Blob([new Uint8Array(bytes)],{type:"application/pdf"}),name);
      await remote.rest("files","POST",form);
    });
    return {task:parent,subtasks,files:[{id:pdf.id,name}],members,state:"confirmada"};
  }
  const runWithRest=()=>run(redboothOperations(access));
  if(operation==="progress") return runWithRest();
  return withRedboothClient(access,tools=>run(redboothOperations(access,tools)),runWithRest);
}
