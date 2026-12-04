"use client";
import {useEffect,useState} from "react";
import {listAttachments,getAttachmentSignedUrl,type AttachmentRecord} from "@/lib/attachment-storage";
import {a3EvidenceKey} from "./a3-step-evidence";
import type {A3Analysis} from "@/lib/types";
export function A3ReportEvidence({analysis}:{analysis:A3Analysis}){
 const [files,setFiles]=useState<AttachmentRecord[]>([]),[error,setError]=useState('');
 useEffect(()=>{let active=true;void (async()=>{const status=await fetch('/api/root2cause/capabilities',{cache:'no-store'});if(!status.ok||!(await status.json()).enabled||!analysis.evidenceId)return;
 const keys=[...Array.from({length:8},(_,n)=>n),...analysis.plans.map(p=>p.id)];
 const result=await Promise.all(keys.map(step=>listAttachments({moduleId:'corrective-actions',resourceType:'root2cause_evidence',resourceKey:a3EvidenceKey(analysis.evidenceId!,step)})));if(active)setFiles(result.flat());
 })().catch(()=>{if(active)setError('No fue posible consultar las evidencias autorizadas.');});return()=>{active=false;};},[analysis.evidenceId,analysis.plans]);
 return <section>{error && <p role="alert">{error}</p>}{files.map(file => <p key={file.id}>
   <button type="button" className="button button-secondary" onClick={async () => {
     try {
       const url = await getAttachmentSignedUrl(file);
       if (!url) throw new Error();
       const link = document.createElement("a"); link.href = url; link.download = file.originalName; link.click();
     } catch { setError("No se pudo descargar la evidencia."); }
   }}>{file.originalName} · V{file.version}</button>
 </p>)}</section>;
}
