"use client";

import { confirmAction, promptForValue } from "@/lib/window-questions";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useContinuityState, useFormDraft } from "@/components/workspace-continuity";
import { confirmLeaving, listenForBackgroundRefresh, traceContinuity } from "@/lib/workspace-continuity";
import { Plus, X } from "lucide-react";
import { claimMetrics, claimStatusLabels, claimStatuses, claimsRequest, type ClaimsCatalog, type CustomerClaim, type ClaimEvidence } from "@/lib/customer-claims";
import { canPerformModuleAction } from "@/lib/module-permissions";
import { isAdministrator, type ActiveSession } from "@/lib/session-data";
import { DocumentPreviewViewer } from "@/components/modules/document-preview-viewer";
import { CustomerClaimFilters } from "@/components/modules/customer-claim-filters";

export function useClaimsCatalog(enabled = true) {
  const [data,setData]=useState<ClaimsCatalog|null>(null);
  const [error,setError]=useState("");
  const pending=useRef<Promise<void>|null>(null);
  const refresh=useCallback(()=>{
    if(!enabled)return Promise.resolve();if(pending.current)return pending.current;
    const task=(async()=>{traceContinuity("refetch-start","claims");try{const snapshot=await claimsRequest<ClaimsCatalog>();setData(current=>JSON.stringify(current)===JSON.stringify(snapshot)?current:snapshot);setError("");}catch(e){if([401,403].includes(Number((e as {status?:number}).status)))setData(null);setError((e as Error).message);}finally{pending.current=null;traceContinuity("refetch-end","claims");}})();
    pending.current=task;return task;
  },[enabled]);
  useEffect(()=>{if(!enabled)return;void Promise.resolve().then(refresh);return listenForBackgroundRefresh("claims",refresh);},[refresh,enabled]);
  return {data,error,refresh};
}
export type ClaimsDirectory = ReturnType<typeof useClaimsCatalog>;
export function CustomerClaimsPanel({directory,session,customerId,onCreateA3,onOpenA3,onCustomerCatalog}:{directory:ClaimsDirectory;session:ActiveSession;customerId?:string;onCreateA3:(claim:CustomerClaim)=>void;onOpenA3:(id:string)=>void;onCustomerCatalog?:()=>void}) {
  const context=customerId??"all";
  const [query,setQuery]=useContinuityState(`claims:${context}:query`,"");const [client,setClient]=useContinuityState(`claims:${context}:client`,"");const [from,setFrom]=useContinuityState(`claims:${context}:from`,"");const [to,setTo]=useContinuityState(`claims:${context}:to`,"");
  const [status,setStatus]=useContinuityState(`claims:${context}:status`,"");const [a3,setA3]=useContinuityState(`claims:${context}:a3`,"");const [editorId,setEditorId]=useContinuityState(`claims:${context}:editor`,"");
  const [selectedId,setSelectedId]=useContinuityState(`claims:${context}:selected`,"");const [error,setError]=useState("");const [busy,setBusy]=useState(false);
  const [preview,setPreview]=useState<ClaimEvidence|null>(null);
  const data=directory.data;
  const customerFilter=customerId||client;
  const metrics=useMemo(()=>claimMetrics(data?.claims??[],data?.actions??[],{customerId:customerFilter,from,to}),[data,customerFilter,from,to]);
  if(directory.error&&!data)return <section role="alert"><p>{directory.error}</p><button type="button" className="button button-secondary" onClick={()=>void directory.refresh()}>Reintentar</button></section>;
  if(!data)return <p role="status">Consultando reclamos persistentes…</p>;
  const administrator=isAdministrator(session);
  const internal=["Administrador","Usuario interno"].includes(session.userType)&&session.workspaceMode!=="demo";
  const canCreate=internal&&canPerformModuleAction(session,"customers","create");
  const canEdit=internal&&canPerformModuleAction(session,"customers","update");
  const editor=editorId==="new"&&canCreate?"new":canEdit?data.claims.find(c=>c.id===editorId&&!c.cancelled_at&&(!customerFilter||c.external_organization_id===customerFilter))??null:null;
  const setEditor=(value:CustomerClaim|"new"|null)=>setEditorId(typeof value==="string"?value:value?.id??"");
  const selected=data.claims.find(c=>c.id===selectedId&&(!customerFilter||c.external_organization_id===customerFilter));
  const filtered=data.claims.filter(c=>(!customerFilter||c.external_organization_id===customerFilter)&&(!from||c.received_at>=from)&&(!to||c.received_at<=to)&&(!status||(status==="cancelled"?Boolean(c.cancelled_at):!c.cancelled_at&&c.status===status))&&(!query||`${c.folio} ${c.title}`.toLocaleLowerCase("es").includes(query.toLocaleLowerCase("es")))&&(!a3||(a3==="with")===(Boolean(c.linkedDraftIds?.length)||data.actions.some(a=>a.quality_case_id===c.id&&a.external_organization_id===c.external_organization_id))));
  function a3Links(claim:CustomerClaim) {
    if (!data || !internal || !canPerformModuleAction(session,"corrective-actions","view")) return null;
    const actions = data.actions.filter(a=>a.quality_case_id===claim.id && a.external_organization_id===claim.external_organization_id);
    const drafts = claim.linkedDraftIds ?? [];
    return <>{actions.map(a=><button key={a.id} type="button" className="button button-secondary" onClick={()=>onOpenA3(a.id)}>Ver A3 · {a.folio}</button>)}
      {drafts.map((id,index)=><button key={id} type="button" className="button button-secondary" onClick={()=>onCreateA3({...claim,selectedDraftId:id})}>Continuar A3 · Borrador{drafts.length>1 ? " "+(index+1) : ""}</button>)}
      {!actions.length && !drafts.length && !claim.cancelled_at && canPerformModuleAction(session,"corrective-actions","create") &&
        <button type="button" className="button button-secondary" onClick={()=>onCreateA3(claim)}>Crear A3</button>}</>;
  }
  const customerName=(id:string)=>{const c=data.customers.find(c=>c.id===id);return c?`${c.code} · ${c.name}`:"Cliente no disponible";};
  async function mutate(command:string,body:object){setError("");setBusy(true);try{await claimsRequest("",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({command,...body})});await directory.refresh();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  async function upload(file:File,claim:CustomerClaim,replaceId?:string){setBusy(true);setError("");try{const form=new FormData();form.set("file",file);if(replaceId)form.set("replaceId",replaceId);await claimsRequest(`/${claim.id}/evidence`,{method:"POST",body:form});await directory.refresh();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  async function openFile(file:ClaimEvidence,download=false){try{const result=await claimsRequest<{url:string}>(`/${file.resource_id}/evidence/${file.id}${download?"":"?preview=1"}`);if(download)window.open(result.url,"_blank","noopener,noreferrer");else setPreview(file);}catch(e){setError((e as Error).message);}}
  return <section className="quality-table-panel">
    <header><div><h3>Reclamos de cliente</h3><p>Fecha de recepción · Excluye anulados del KPI</p></div><button type="button" className="button button-secondary" onClick={()=>void directory.refresh()}>Actualizar</button>{canCreate?<button type="button" className="button button-primary" onClick={()=>setEditor("new")}><Plus size={16}/> Nuevo reclamo</button>:null}</header>
    <div className="party-detail-facts"><div><small>Reclamos recibidos</small><strong>{metrics.received}</strong></div><div><small>Abiertos</small><strong>{metrics.open}</strong></div><div><small>Cerrados</small><strong>{metrics.closed}</strong></div><div><small>Sin A3</small><strong>{metrics.withoutA3}</strong></div></div>
    {!customerId?<p>Hallazgos registrados (separados del KPI de reclamos): {data.findings}</p>:null}
    <CustomerClaimFilters values={{query,client,from,to,status,a3}} customers={data.customers} fixedCustomer={Boolean(customerId)} onChange={(field,value)=>{
      const setters={query:setQuery,client:setClient,from:setFrom,to:setTo,status:setStatus,a3:setA3};
      setters[field](value);
      if(field==="client")setSelectedId("");
    }} onClear={()=>{setQuery("");setClient("");setFrom("");setTo("");setStatus("");setA3("");setSelectedId("");}}/>
    {directory.error?<p role="alert">No se pudo actualizar. Se conserva la vista cargada. <button type="button" onClick={()=>void directory.refresh()}>Reintentar</button></p>:null}
    {error?<p role="alert">{error}</p>:null}
    <div className="quality-table-wrap"><table className="quality-table"><thead><tr><th>Folio / recepción</th><th>Cliente / asunto</th><th>Estado</th><th>A3</th><th>Evidencia</th><th>Acciones</th></tr></thead><tbody>{filtered.map(c=><tr key={c.id}><td><code>{c.folio}</code><br/>{c.received_at}</td><td>{customerName(c.external_organization_id)}<br/><strong>{c.title}</strong></td><td>{c.cancelled_at?"Anulado":claimStatusLabels[c.status]}</td><td>{a3Links(c)}</td><td>{data.evidence.filter(f=>f.resource_id===c.id&&f.is_current).length||"Sin evidencia adjunta"}</td><td><button className="button button-secondary" type="button" onClick={()=>setSelectedId(c.id)}>Consultar</button>{canEdit&&!c.cancelled_at?<button type="button" className="button button-secondary" onClick={()=>setEditor(c)}>Editar</button>:null}</td></tr>)}{!filtered.length?<tr><td colSpan={6}>No hay reclamos para estos filtros.</td></tr>:null}</tbody></table></div>
    {selected?<section className="party-detail-section"><div className="section-title-row"><h4>{selected.folio} · {selected.title}</h4><button type="button" className="icon-button" title="Cerrar expediente" onClick={()=>setSelectedId("")}><X size={18}/></button></div><p>{selected.description}</p><p>Referencia externa: {selected.external_reference||"Sin referencia"}</p>{selected.cancelled_at?<p>Anulado: {selected.cancellation_reason} · {selected.cancelled_at}</p>:null}
      {a3Links(selected)}
      {!selected.cancelled_at&&administrator?<div className="customer-detail-actions"><label>Vincular A3 existente<select defaultValue="" disabled={busy} onChange={async e=>{const actionId=e.currentTarget.value;if(actionId&&(await confirmAction("¿Vincular este A3 al reclamo? Se conservarán los registros y no se publicará contenido nuevo.")))void mutate("link",{id:selected.id,actionId:actionId});e.target.value="";}}><option value="">Seleccionar A3 del mismo cliente</option>{data.actions.filter(a=>a.external_organization_id===selected.external_organization_id&&(!a.quality_case_id||a.quality_case_id===selected.id)).map(a=><option key={a.id} value={a.id}>{a.folio} · {a.title}</option>)}</select></label><button type="button" className="button button-secondary" disabled={busy} onClick={async ()=>{if(!(await confirmAction(`Anular ${selected.folio} · ${selected.title}. Los A3 y las evidencias se conservarán. ¿Continuar?`)))return;const reason=(await promptForValue("Motivo obligatorio de anulación:"))?.trim();if(reason)void mutate("cancel",{id:selected.id,reason});}}>Anular reclamo</button></div>:null}
      <h4>Evidencias del cliente</h4>{!data.evidence.some(f=>f.resource_id===selected.id)?<p>Sin evidencia adjunta</p>:null}
      {data.evidence.filter(f=>f.resource_id===selected.id).map(f=><div key={f.id}><strong>{f.original_name}</strong> · v{f.version} · {f.is_current?"Vigente":"Histórica"} · {f.size_bytes} bytes · {f.created_at} · {f.uploaded_by} <button type="button" onClick={()=>void openFile(f,true)}>Descargar original</button>{/\.(pdf|png|jpe?g|webp|docx|xlsx)$/i.test(f.original_name)?<button type="button" onClick={()=>void openFile(f)}>Ver evidencia</button>:null}{canEdit&&!selected.cancelled_at&&f.is_current?<label>Sustituir conservando versión<input disabled={busy} type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xlsx,.eml,.msg" onChange={e=>{if(e.target.files?.[0])void upload(e.target.files[0],selected,f.id);e.target.value="";}}/></label>:null}</div>)}
      {canEdit&&!selected.cancelled_at?<label>Adjuntar evidencia<input disabled={busy} type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xlsx,.eml,.msg" onChange={async e=>{const files=Array.from(e.target.files??[]);e.target.value="";for(const f of files)await upload(f,selected);}}/></label>:null}
      <h4>Historial del expediente</h4><ul>{data.history.filter(h=>h.resource_id===selected.id).map(h=><li key={h.id}>{h.created_at} · {h.action} · {h.actor_id}{h.reason?` · ${h.reason}`:""}</li>)}</ul>
    </section>:null}
    {editor?<ClaimEditor catalog={data} claim={editor==="new"?undefined:editor} customerId={customerId} administrator={administrator} onCustomerCatalog={onCustomerCatalog} onClose={()=>setEditor(null)} onSaved={async c=>{await directory.refresh();setSelectedId(c.id);setEditor(null);}}/>:null}
    {preview?<div className="modal-backdrop"><div className="modal" role="dialog" aria-modal="true" aria-label="Vista previa de evidencia"><button data-window-dismiss="action" type="button" className="button button-secondary" onClick={()=>setPreview(null)}>Cerrar</button><DocumentPreviewViewer code="Evidencia de reclamo" version={{id:preview.id,revision:preview.version,status:"current",fileName:preview.original_name,uploadedBy:preview.uploaded_by,validator:"",modifiedAt:preview.created_at,changeReason:"Evidencia original",mimeType:preview.mime_type}} onReadyChange={()=>undefined} sourceUrl={async()=> (await claimsRequest<{url:string}>(`/${preview.resource_id}/evidence/${preview.id}?preview=1`)).url}/></div></div>:null}
  </section>;
}

export function ClaimEditor({catalog,claim:incomingClaim,customerId,title,description,administrator,onClose,onSaved,onCustomerCatalog}:{catalog:ClaimsCatalog;claim?:CustomerClaim;customerId?:string;title?:string;description?:string;administrator:boolean;onClose:()=>void;onSaved:(claim:CustomerClaim)=>Promise<void>|void;onCustomerCatalog?:()=>void}) {
  const [claim]=useState(incomingClaim);
  const [draftId,setId]=useContinuityState(`claim:new-id:${customerId??"all"}`,()=>crypto.randomUUID());const id=claim?.id??draftId;const [customer,setCustomer]=useState(claim?.external_organization_id??customerId??"");
  const [search,setSearch]=useState("");const [files,setFiles]=useState<File[]>([]);const [error,setError]=useState("");const [busy,setBusy]=useState(false);const [saved,setSaved]=useState<CustomerClaim|null>(null);
  const {formRef:recoveryRef,notice:recoveryNotice,clear:clearRecovery}=useFormDraft(`claim:${claim?.id??"new"}:${customerId??"all"}:${claim?.updated_at??"new"}`,["customerId","customerSearch","receivedAt","title","description","reference","processId","status","actionId"],values=>{
    const restoredCustomer=catalog.customers.some(c=>c.id===values.customerId&&c.active)?values.customerId:"";
    return {...values,customerId:restoredCustomer,processId:catalog.processes.some(p=>p.id===values.processId)?values.processId:"",actionId:catalog.actions.some(a=>a.id===values.actionId&&a.external_organization_id===(claim?.external_organization_id??customerId??restoredCustomer))?values.actionId:""};
  });
  const confirmed=saved??(!claim?catalog.claims.find(c=>c.id===id)??null:null);
  const effectiveCustomer=claim?.external_organization_id??confirmed?.external_organization_id??customer;
  async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();setBusy(true);setError("");const f=new FormData(e.currentTarget);let current=saved??claim??confirmed;
    const metadataChanged=!current||current.title!==String(f.get("title")??"").trim()||current.description!==String(f.get("description")??"").trim()||current.received_at!==f.get("receivedAt")||current.status!==f.get("status")||(current.external_reference??"")!==String(f.get("reference")??"")||(current.process_id??"")!==String(f.get("processId")??"")||Boolean(f.get("actionId"));
    try{if(metadataChanged){const result=await claimsRequest<{claim:CustomerClaim}>("",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({command:"save",id,customerId:effectiveCustomer,receivedAt:f.get("receivedAt"),title:f.get("title"),description:f.get("description"),externalReference:f.get("reference"),status:f.get("status"),processId:f.get("processId"),actionId:f.get("actionId"),updatedAt:claim?.updated_at??current?.updated_at})});current=result.claim;setSaved(current);}
      if(!current)throw new Error("No se confirmó el reclamo.");
      if(current.cancelled_at)throw new Error("El reclamo fue anulado. No se adjuntaron archivos ni se creó otro registro.");
      let remaining=[...files];for(const file of files){const form=new FormData();form.set("file",file);await claimsRequest(`/${current.id}/evidence`,{method:"POST",body:form});remaining=remaining.slice(1);setFiles(remaining);}clearRecovery();if(!claim)setId(crypto.randomUUID());await onSaved(current);
    }catch(cause){setError(`${current?"El reclamo ya está guardado; quedan archivos pendientes. ":""}${(cause as Error).message}`);}finally{setBusy(false);}}
  const close=async ()=>{if(!(await confirmLeaving()))return;if(saved)void onSaved(saved);else onClose();};
  return <div className="modal-backdrop"><section className="modal modal-compact" role="dialog" aria-modal="true" aria-labelledby="claim-editor-title"><div className="modal-header"><h3 id="claim-editor-title">{claim?"Editar reclamo":"Nuevo reclamo"}</h3><button data-window-dismiss="icon" type="button" title="Cerrar" className="icon-button" disabled={busy} onClick={close}><X size={18}/></button></div><form ref={recoveryRef} onSubmit={e=>void submit(e)}><fieldset disabled={busy} className="form-grid single-column"><label>Buscar cliente<input name="customerSearch" type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label><label>Cliente registrado<select name="customerId" required value={effectiveCustomer} disabled={Boolean(claim||customerId||confirmed)} onChange={e=>setCustomer(e.target.value)}><option value="">Seleccionar cliente</option>{catalog.customers.filter(c=>(c.active||c.id===customer)&&(c.id===customer||`${c.code} ${c.name}`.toLowerCase().includes(search.toLowerCase()))).map(c=><option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select><small>Si no existe, acude al catálogo administrativo de Clientes.</small>{onCustomerCatalog?<button className="button button-secondary" type="button" onClick={async ()=>{if(await confirmLeaving()){onClose();onCustomerCatalog();}}}>Abrir catálogo administrativo</button>:null}</label><label>Fecha de recepción<input name="receivedAt" type="date" required defaultValue={claim?.received_at??""}/></label><label>Asunto<input name="title" maxLength={500} required defaultValue={claim?.title??title??""}/></label><label>Descripción<textarea name="description" maxLength={20000} required rows={4} defaultValue={claim?.description??description??""}/></label><label>Referencia externa<input name="reference" maxLength={500} defaultValue={claim?.external_reference??""}/></label><label>Proceso<select name="processId" defaultValue={claim?.process_id??""}><option value="">Sin proceso asociado</option>{catalog.processes.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label>Estado<select name="status" defaultValue={claim?.status??"open"}>{claimStatuses.map(s=><option key={s} value={s}>{claimStatusLabels[s]}</option>)}</select></label>{administrator?<label>Análisis A3 (opcional)<select name="actionId"><option value="">Sin nuevo vínculo</option>{catalog.actions.filter(a=>a.external_organization_id===customer&&(!a.quality_case_id||a.quality_case_id===id)).map(a=><option key={a.id} value={a.id}>{a.folio} · {a.title}</option>)}</select></label>:null}<label>Evidencias del cliente (hasta 4 MB por archivo)<input type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xlsx,.eml,.msg" onChange={e=>setFiles(Array.from(e.target.files??[]))}/></label><p>El reclamo y las evidencias son internos. No se publican automáticamente.</p></fieldset>{recoveryNotice?<p role="status">{recoveryNotice}</p>:null}{error?<p role="alert">{error}</p>:null}<div className="modal-footer"><button type="button" className="button button-secondary" disabled={busy} onClick={close}>Cerrar</button><button className="button button-primary" type="submit" disabled={busy}>{busy?"Guardando…":saved?"Reintentar archivos pendientes":"Guardar reclamo"}</button></div></form></section></div>;
}
