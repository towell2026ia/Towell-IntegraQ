"use client";
import {useEffect,useState} from "react";
import {ROOT2CAUSE_REDBOOTH_TARGET as target, readSyncRecords, getPlanSync, type SyncRecord} from "@/lib/root2cause/redbooth-target";
import type {CorrectiveAction} from "@/lib/types";

export function A3RedboothPlan({action,administer}:{action:CorrectiveAction;administer:boolean}) {
  type Item={id:number;url:string;name?:string;status:string};
  type Progress={state:string;members:{id:number;name:string}[];task:Item|null;subtasks:Item[];files:{id:number;name:string}[]};
  const [progress,setProgress]=useState<Progress>();
  const [records,setRecords]=useState<SyncRecord[]|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const [title,setTitle]=useState<string>();
  const [titles,setTitles]=useState<Record<string,string>>({});
  const [members,setMembers]=useState<Record<string,number>>({});
  useEffect(()=>{
    const controller=new AbortController();
    readSyncRecords(action.id,controller.signal).then(rows=>{if(!controller.signal.aborted)setRecords(rows);})
      .catch(()=>{if(!controller.signal.aborted)setError("No se pudo verificar el historial de sincronización.");});
    return ()=>controller.abort();
  },[action.id]);
  async function run(operation:"sync"|"progress"){
    setBusy(true);setError("");
    try {
      const response=await fetch("/api/root2cause/redbooth-mcp?operation="+operation,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({actionId:action.id,title,titles,members})});
      const data=await response.json();
      if(!response.ok)throw new Error(data.error??"No se pudo verificar Redbooth.");
      if(operation==="progress"){setTitle(data.mainTitle);setTitles(data.titles??{});}
      setProgress(data);setRecords(await readSyncRecords(action.id));
    }catch(e){setError(e instanceof Error?e.message:"No se pudo completar la operación.");}
    finally{setBusy(false);}
  }
  const main=getPlanSync(records,"principal");
  return <section className="print-hidden a3-stage-content"><h3>Plan de acción en Redbooth</h3>
    <p><a href={target.url} target="_blank" rel="noreferrer">QTW · lista {target.listId}</a> · {progress?.task?.status??main.label}</p>
    {(progress?.task?.url??main.url) && <a href={progress?.task?.url??main.url} target="_blank" rel="noreferrer">Abrir tarea principal</a>}
    {administer && <><RedboothDiscovery/>
      <label>Título de la tarea <input value={title??action.a3?.descriptiveTitle??action.title} maxLength={240} onChange={e=>setTitle(e.target.value)}/></label>
      {progress?.task && <details><summary>Editar subtareas vinculadas</summary>{action.a3?.plans.map((p,i)=><label key={p.id}>Subtarea {i+1}
        <input value={titles[p.id]??p.description} maxLength={1000} onChange={e=>setTitles(current=>({...current,[p.id]:e.target.value}))}/></label>)}</details>}
      {Boolean(progress?.members.length) && <details><summary>Correspondencia de responsables</summary>
        {[{id:"principal",owner:action.owner},...(action.a3?.plans??[])].map(item=><label key={item.id}>{item.owner}
          <select value={members[item.id]??""} onChange={e=>setMembers(current=>{const next={...current};if(e.target.value)next[item.id]=Number(e.target.value);else delete next[item.id];return next;})}>
          <option value="">Coincidencia por nombre</option>{progress?.members.map(member=><option key={member.id} value={member.id}>{member.name} · {member.id}</option>)}</select></label>)}
      </details>}
      <button type="button" className="button button-secondary" disabled={busy} onClick={()=>void run("progress")}>Consultar avance</button>
      <button type="button" className="button button-primary" disabled={busy} onClick={()=>void run("sync")}>Sincronizar con Redbooth</button>
    </>}
    {busy && <p role="status">Consultando Redbooth…</p>}{error && <p role="alert">{error}</p>}
    {progress && <><p role="status">{progress.state==="confirmada"?"Sincronización confirmada en QTW":progress.state}</p>
      {progress.subtasks.map(item=><p key={item.id}><a href={item.url} target="_blank" rel="noreferrer">{item.name??"Subtarea "+item.id}</a> · {item.status}</p>)}
      {progress.files.map(file=><p key={file.id}>Archivo {file.id} · {file.name}</p>)}</>}
  </section>;
}

function RedboothDiscovery() {
  const [busy,setBusy]=useState(false), [error,setError]=useState("");
  const [tools,setTools]=useState<{name:string;inputSchema:unknown;outputSchema?:unknown}[]|null>(null);
  async function run(operation:"connect"|"discover") {
    setBusy(true);setError("");setTools(null);
    try {
      const response=await fetch("/api/root2cause/redbooth-mcp?operation="+operation,{method:"POST",cache:"no-store"});
      const result=await response.json();
      if(!response.ok) throw new Error(result.error ?? "Redbooth no está disponible.");
      if(operation==="connect") {
        const endpoint=new URL(result.location);
        if(endpoint.origin!=="https://redbooth.com" || endpoint.pathname!=="/oauth2/authorize") throw new Error("Destino OAuth no válido.");
        window.location.assign(endpoint.href);
      } else setTools(result.tools);
    } catch(e) {setError(e instanceof Error ? e.message : "No se pudo consultar Redbooth.");}
    finally {setBusy(false);}
  }
  return <details><summary>Conexión oficial de Redbooth</summary>
    <button type="button" className="button button-secondary" disabled={busy} onClick={()=>void run("connect")}>Conectar mi cuenta</button>
    <button type="button" className="button button-secondary" disabled={busy} onClick={()=>void run("discover")}>Consultar herramientas disponibles</button>
    {error && <p role="alert">{error}</p>}
    {tools && <details><summary>Herramientas devueltas por Redbooth ({tools.length})</summary>
      {tools.map(tool=><details key={tool.name}><summary>{tool.name}</summary><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify({input:tool.inputSchema,output:tool.outputSchema},null,2)}</pre></details>)}
    </details>}
  </details>;
}
