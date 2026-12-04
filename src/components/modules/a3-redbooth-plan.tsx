"use client";

import {useCallback,useEffect,useRef,useState} from "react";
import type {CorrectiveAction} from "@/lib/types";

type Mapping = {key:string;owner:string;choices:{id:number;name:string}[]};
export function A3RedboothPlan({action,administer}:{action:CorrectiveAction;administer:boolean}) {
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  const [mapping,setMapping]=useState<Mapping>();
  const members=useRef<Record<string,number>>({});
  const running=useRef(false);
  const run=useCallback(async (renew=true)=>{
    if(!administer || running.current)return;
    running.current=true;
    setBusy(true);setError("");setMessage("");setMapping(undefined);
    const pending="root2cause.redbooth.resume";
    try {
      const response=await fetch("/api/root2cause/redbooth-mcp?operation=sync",{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({actionId:action.id,members:members.current})});
      const result=await response.json();
      if(response.status===401 && renew){
        const consent=await fetch("/api/root2cause/redbooth-mcp?operation=connect&a3="+encodeURIComponent(action.id),{method:"POST"});
        const body=await consent.json();
        if(!consent.ok)throw new Error("No se pudo conectar con Redbooth.");
        const url=new URL(body.location);
        if(url.origin!=="https://redbooth.com" || url.pathname!=="/oauth2/authorize")throw new Error("Autorización no disponible.");
        sessionStorage.setItem(pending,action.id);
        window.location.assign(url.href);
        return;
      }
      if(!response.ok && result.mapping){setMapping(result.mapping);return;}
      if(!response.ok || result.state!=="confirmada")throw new Error(response.status===422 ? result.error : "No se completó la sincronización. Vuelve a intentarlo.");
      setMessage("A3 sincronizado con Redbooth.");
    } catch(e){setError(e instanceof Error?e.message:"No se pudo sincronizar.");}
    finally{running.current=false;setBusy(false);}
  },[action.id,administer]);
  useEffect(()=>{
    if(administer && sessionStorage.getItem("root2cause.redbooth.resume")===action.id){
      sessionStorage.removeItem("root2cause.redbooth.resume");
      void run(false);
    }
  },[action.id,administer,run]);
  if(!administer)return null;
  return <>
    <button className="button button-secondary" type="button" disabled={busy} onClick={()=>void run()}>{busy?"Sincronizando…":"Sincronizar con Redbooth"}</button>
    {mapping && <label>Responsable en Redbooth para {mapping.owner}
      <select defaultValue="" onChange={e=>{if(e.target.value){members.current[mapping.key]=Number(e.target.value);void run();}}}>
        <option value="">Seleccionar responsable</option>{mapping.choices.map(person=><option key={person.id} value={person.id}>{person.name}</option>)}
      </select></label>}
    {message && <span role="status">{message}</span>}{error && <span role="alert">{error}</span>}
  </>;
}
