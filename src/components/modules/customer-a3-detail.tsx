"use client";
import {planProgressLabel,type PlanProgress} from "@/lib/root2cause/plan-progress";

import {useEffect,useState} from "react";
import {readCustomerLink} from "@/lib/customer-portal-link-client";

type Detail = {folio:string;title:string;area:string;problem:string;eventType?:string;rootCause?:string;nonDetection?:string;status:string;dueDate:string;planProgress:PlanProgress;
  characterization:{label:string;value:string}[]; causeAnalysis:string[]; detectionAnalysis:string[];
  plans:{id:string;description:string;dueDate:string;status:string}[];evidence:{id:string;name:string}[]};
function read(path:string, key?:string, signal?:AbortSignal) {
  return key ? readCustomerLink(path,key,signal) : fetch("/api/customer-portal"+path,{cache:"no-store", signal});
}
export function CustomerA3Detail({id,accessKey,back,customerId}:{customerId?:string;id:string;accessKey?:string;back:()=>void}) {
  const [item,setItem]=useState<Detail|null>(null), [error,setError]=useState("");
  const path="/actions/"+encodeURIComponent(id);
  const query=customerId?"?customerId="+encodeURIComponent(customerId):"";
  useEffect(()=>{
    const controller=new AbortController();
    void read(path+query,accessKey,controller.signal).then(async r=>{
      if (!r.ok) throw new Error([401,403,404].includes(r.status)?"Sin autorización o publicación retirada.":"Error al consultar el expediente."); const data=await r.json(); if (!controller.signal.aborted) setItem(data);
    }).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[path,accessKey,query]);
  async function openPdf(){
    const tab=window.open("about:blank","_blank");
    if(!tab){setError("Permite abrir una pestaña para consultar el PDF.");return;}
    tab.opener=null;
    try{
      const res=await read(path+query+(query?"&":"?")+"pdf=1",accessKey);
      if(!res.ok || !res.headers.get("Content-Type")?.includes("application/pdf"))throw new Error(res.status===403 || res.status===404?"Sin autorización o PDF retirado.":"No se pudo consultar el PDF.");
      const url=URL.createObjectURL(await res.blob());
      tab.location.replace(url);
      window.setTimeout(()=>URL.revokeObjectURL(url),60000);
    }catch(e){tab.close();setError(e instanceof Error?e.message:"No se pudo consultar el PDF.");}
  }
  async function openEvidence(fileId:string) {
    const tab=window.open("about:blank","_blank");
    if(!tab){setError("Permite abrir una pestaña para consultar el archivo.");return;}
    tab.opener=null;
    try{
      const r=await read(path+"/evidence/"+encodeURIComponent(fileId)+query,accessKey);
      if(!r.ok)throw new Error();
      const {url}=await r.json();if(new URL(url).protocol!=="https:")throw new Error();
      tab.location.replace(url);
    }catch{tab.close();setError("Evidencia no disponible.");}
  }
  return <section className="party-detail-section"><button className="button button-secondary" type="button" onClick={back}>Volver a Mis análisis A3</button>
    {error && <p role="alert">{error}</p>}{!item && !error && <p role="status">Consultando expediente…</p>}
    {item && <><header><code>{item.folio}</code><h3>{item.title}</h3><button type="button" className="button button-secondary" onClick={()=>void openPdf()}>Ver PDF</button></header>
      <p>{item.problem}</p><dl>{[["Área",item.area],["Tipo de evento",item.eventType],["Causa raíz",item.rootCause],["Causa de no detección",item.nonDetection],
        ["Estado",item.status],["Avance",planProgressLabel(item.planProgress)],["Vencimiento",item.dueDate]].map(([label,value])=>value && <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {item.characterization.length>0 && <><h4>Descripción del problema</h4><dl>{item.characterization.map(field=><div key={field.label}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}</dl></>}
      {[["Análisis de causa raíz",item.causeAnalysis],["Análisis de no detección",item.detectionAnalysis]].map(([heading,answers]) =>
        Array.isArray(answers) && answers.length>0 && <div key={String(heading)}><h4>{String(heading)}</h4><ol>{answers.map((answer,i)=><li key={i}>{answer}</li>)}</ol></div>)}
      <h4>Planes de acción</h4>{item.plans.length ? item.plans.map(p=><article key={p.id}><strong>{p.description}</strong><p>{p.status} · {p.dueDate}</p></article>) : <p>Sin planes registrados.</p>}
      <h4>Evidencias autorizadas</h4>{item.evidence.length ? item.evidence.map(f=><button key={f.id} className="button button-secondary" type="button" onClick={()=>void openEvidence(f.id)}>{f.name}</button>) : <p>Sin evidencias autorizadas para este expediente.</p>}</>}
  </section>;
}
