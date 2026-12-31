"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CalendarClock, ChevronDown, ClipboardPenLine, MessageSquareText } from "lucide-react";
import { actions, activeAudit, auditOutcomes, initialDate, isVisit, outcomeLabel, type Action } from "@/lib/supplier-audits/management";
import { auditRequest } from "@/lib/supplier-audits/client";
import { displayNotice } from "@/lib/operation-message";
import { withdrawalReason } from "@/lib/supplier-audits/withdrawal";
import { auditStates, type AuditWorkspace, type SupplierAudit } from "@/lib/supplier-audits/model";
import type { AuditFocus } from "./supplier-audit-calendar";
import styles from "./supplier-audit-calendar.module.css";

type Props = {event:SupplierAudit; data:AuditWorkspace};
const nameOf=(data:AuditWorkspace,e:SupplierAudit)=>data.suppliers.find(s=>s.id===e.supplier_id)?.name ?? e.historical_supplier_name ?? "Sin conciliar";
const date=(v?:string|null)=>v?.split("-").reverse().join("/") || "Sin fecha";
const period=(e:SupplierAudit)=>String(e.calendar_month).padStart(2,"0")+"/"+e.calendar_year;
const plan=(e:SupplierAudit)=>date(e.planned_date ?? e.week_start) === "Sin fecha" ? period(e) : date(e.planned_date ?? e.week_start);
export function jumpToAudit(e:SupplierAudit, withdrawn = false) {
  window.dispatchEvent(new CustomEvent("supplier-audit-month",{detail:{year:e.calendar_year,month:e.calendar_month,receipt:withdrawn ? {id:e.id, revision:e.revision+1} : undefined}}));
}
export function AuditButtons({event:e,data,open,compact=false}:Props & {open:(action:Action)=>void;compact?:boolean}) {
  const movable=activeAudit(e) && !isVisit(e) && e.state!=="rejected";
  const button=(a:Action,blocked=false)=> <button type="button" className="button button-secondary" key={a} onClick={()=>open(a)} disabled={blocked}>
    {a==="edit"?<ClipboardPenLine size={15}/>:a==="move"?<CalendarClock size={15}/>:a==="response"?<MessageSquareText size={15}/>:null}{actions[a]}</button>;
  const primary=e.withdrawn_at ? button("restore") : <>
    {button("edit")}{button("move",!movable)}{button("response",!movable)}
    {!e.supplier_id && button("link")}{e.state==="rejected" && button("rectify")}
  </>;
  const more=<>
    {movable && button("correct")}
    {movable && e.supplier_id && !e.audit_control?.parent && button("follow")}
    {movable && button("cancel")}{!e.withdrawn_at && button("withdraw")}{button("history")}
    {activeAudit(e) && e.supplier_id && isVisit(e) && button("publish")}
    {activeAudit(e) && e.portal_copy?.record.portalVisible && button("unpublish")}
  </>;
  if(!data.canOperate) return null;
  return <div className={styles.actions}>
    {!compact && primary}
    <details className={styles.menu}><summary className="button button-secondary">{compact?"Acciones":"Más acciones"} <ChevronDown size={15}/></summary>
      <div className={styles.actions} onClick={ev=>{if((ev.target as Element).closest("button")) ev.currentTarget.closest("details")?.removeAttribute("open");}}>{compact && primary}{more}</div>
    </details>
  </div>;
}

export function WithdrawalConfirmation({event:e, data, refresh, cancel, done}: Props & {
  refresh: () => Promise<void>; cancel: () => void; done: () => void;
}) {
  const [cause, setCause] = useState("mistake");
  const [reason, setReason] = useState("");
  const [duplicate, setDuplicate] = useState("");
  const [error, setError] = useState("");
  const [serverError, setServerError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.scrollIntoView?.({block:"nearest"});
    form.current?.querySelector("select")?.focus({preventScroll:true});
  }, []);
  useEffect(() => {
    if (error || serverError) form.current?.querySelector('[role="alert"]')?.scrollIntoView?.({block:"nearest"});
  }, [error, serverError]);
  const files = data.files.filter(f => f.resource_id === e.id && f.is_current);
  const tasks = e.manual_record?.record.actions.filter(x => !e.audit_control?.retiredActions?.includes(x.id)) ?? [];
  const pending = tasks.some(t => t.status !== "closed");
  const outcome = auditOutcomes(data,e.calendar_year,e.calendar_month).evaluated.find(r => r.event.id === e.id);
  const alternatives = data.events.filter(x => x.id !== e.id && activeAudit(x) && x.supplier_id === e.supplier_id &&
    (x.supplier_id || x.historical_supplier_name === e.historical_supplier_name));
  const missing = cause === "duplicate" && !alternatives.length;
  const invalidReason = Array.from(reason.trim()).length < 5;
  if (!data.canOperate || e.withdrawn_at) return null;

  async function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (lock.current || pending || missing || serverError) return;
    if (cause === "duplicate" && !alternatives.some(x => x.id === duplicate)) {
      setError("Selecciona la auditoría que seguirá vigente.");
      form.current?.querySelector<HTMLSelectElement>("[name=duplicate]")?.focus();
      return;
    }
    let cleanReason;
    try { cleanReason = withdrawalReason(reason); }
    catch (err) {
      setError((err as Error).message);
      form.current?.querySelector("textarea")?.focus();
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await auditRequest<{id:string; revision:number; action:string}>("", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({command:"manage", action:"withdraw", id:e.id, revision:e.revision, reason:cleanReason,
          input:{cause, confirmed:true, duplicate:cause === "duplicate" ? duplicate : undefined}})
      });
      if (result.id !== e.id || result.revision !== e.revision + 1 || result.action !== "withdraw") {
        throw new Error("No se pudo confirmar el retiro. Actualiza el expediente para verificarlo.");
      }
    } catch (err) {
      setServerError(displayNotice(err instanceof Error ? err.message : "", "No se pudo confirmar el retiro. Recarga para verificar el estado de la cita."));
      lock.current = false;
      setBusy(false);
      return;
    }
    // The write is confirmed. A failed reload must never trigger a second withdrawal.
    jumpToAudit(e, true);
    done();
    await refresh();
  }

  return <form ref={form} onSubmit={submit} noValidate data-withdrawal aria-busy={busy}
    aria-label="Eliminar por error" className={styles.withdrawForm}>
    <div className={styles.withdrawHeading}>
      <div><strong>{nameOf(data,e)}</strong><span>{plan(e)} · {auditStates[e.state]} · Expediente {e.id.slice(0,8)}</span></div>
      <span className={styles.state}>Eliminar por error</span>
    </div>
    <p>{e.state === "cancelled" ? "La cita saldrá del calendario y del conteo de canceladas." : "La cita saldrá del calendario y de los indicadores."} Podrás recuperarla con su historial en <strong>Retiradas de programación</strong>.</p>
    <div className={styles.withdrawImpact}>
      {outcome ? outcomeLabel(outcome) : "Sin calificación"} · {files.length} documentos · {tasks.length} acciones
      {outcome?.refusal && <p>Se revertirá el cero por negativa y se actualizará la alerta.</p>}
      {e.portal_copy?.record.portalVisible && <p>Se retirará la publicación del portal. Los enlaces emitidos pueden funcionar hasta 60 segundos.</p>}
      {files.length > 0 && <p>Se conservarán {files.map(f => f.original_name).join(", ")}.</p>}
      {tasks.length > 0 && <p>{tasks.map(t => t.description+" · "+(t.status === "closed" ? "Cerrada" : "Pendiente")).join(", ")}</p>}
    </div>
    {pending ? <p role="alert" className={styles.error}>Hay acciones abiertas. Ciérralas con evidencia o retíralas por error en el expediente antes de continuar.</p> :
      <fieldset disabled={busy || Boolean(serverError)} className={styles.grid}>
        <label className={cause === "duplicate" ? undefined : styles.wide}>Tipo de error
          <select name="cause" value={cause} onChange={ev=>{setCause(ev.target.value);setDuplicate("");setError("");}}>
            <option value="mistake">Alta accidental</option><option value="supplier">Proveedor equivocado</option><option value="duplicate">Duplicado</option>
          </select>
        </label>
        {cause === "duplicate" && (missing ? <p role="alert" className={styles.pending}>No hay otra auditoría vigente del mismo proveedor. Verifica el expediente antes de marcarlo como duplicado.</p> :
          <label>Expediente que seguirá vigente
            <select name="duplicate" required value={duplicate} onChange={ev=>{setDuplicate(ev.target.value);setError("");}}>
              <option value="">Seleccionar expediente</option>
              {alternatives.map(x => <option key={x.id} value={x.id}>{plan(x)} · {auditStates[x.state]} · {x.id}</option>)}
            </select>
          </label>)}
        <label className={styles.wide}>Motivo del retiro (mínimo 5 caracteres)
          <textarea name="reason" rows={2} required minLength={5} maxLength={2000} value={reason}
            aria-invalid={Boolean(reason && invalidReason)} onChange={ev=>{setReason(ev.target.value);setError("");}}/>
        </label>
      </fieldset>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {serverError && <p className={styles.error} role="alert">{serverError}</p>}
    <footer className={styles.footer}>
      {serverError && <button type="button" className="button button-secondary" onClick={()=>void refresh().then(cancel)}>Recargar expediente</button>}
      <button type="button" className="button button-secondary" disabled={busy} onClick={cancel}>Volver</button>
      {!pending && !missing && !serverError && <button type="submit" className="button button-danger" disabled={busy}>
        {busy ? "Retirando…" : "Confirmar retiro"}
      </button>}
    </footer>
  </form>;
}

export function AuditIndicators({data,year,onOpen}:{data:AuditWorkspace;year:number;onOpen:(f:AuditFocus)=>void}) {
  const [supplier,setSupplier]=useState(""),[month,setMonth]=useState(0);
  const {evaluated,rejected,events,mean}=auditOutcomes(data,year,month,supplier);
  const universe=new Set(data.events.filter(e=>activeAudit(e)&&e.calendar_year===year).map(e=>e.supplier_id));
  return <details className={styles.indicator}>
    <summary><strong>Peores proveedores · Auditoría rechazada ({rejected.size})</strong>
      <span>{year} · {events.length} citas válidas · {evaluated.length} resultados · Promedio {mean==null?"sin datos":mean.toLocaleString("es-MX",{maximumFractionDigits:2})+"/100"}</span></summary>
    <div className={styles.grid}><label>Periodo<select value={month} onChange={ev=>setMonth(Number(ev.target.value))}><option value={0}>Todo el año</option>
      {Array.from({length:12},(_,i)=><option key={i} value={i+1}>{i+1}/{year}</option>)}</select></label>
      <label>Proveedor<select value={supplier} onChange={ev=>setSupplier(ev.target.value)}><option value="">Todos los agendados</option>
        {data.suppliers.filter(s=>universe.has(s.id)).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label></div>
    {Array.from(rejected,([key,rows])=><section key={key}><h4>{nameOf(data,rows[0].event)} · Negativas vigentes ({rows.length})</h4>
      {rows.map(({event:e,refusal})=><button className={styles.record} key={e.id} type="button" onClick={()=>onOpen({id:e.id,year,month:e.calendar_month})}>
        <strong>0/100 · Proveedor no aceptó la auditoría</strong><small>Programada {plan(e)} · Negativa {date(refusal?.date)} · {refusal?.reason}</small>
      </button>)}</section>)}
    {!rejected.size && <p>Sin negativas documentadas en este periodo.</p>}
  </details>;
}

export function AuditHistory({data,event}:Props){
  const rows=data.history.filter(h=>h.resource_id===event.id).sort((a,b)=>b.created_at.localeCompare(a.created_at));
  return <section className={styles.section}><h4>Historial del expediente</h4><ol className={styles.history}>{rows.map(h=>{
    const a=h.action.replace("audit.",""), input=h.new_value?.input;
    const label:Record<string,string>={created:"Alta",updated:"Actualización",restored:"Restauración",withdrawn:"Retiro de programación",incident:"Incidencia interna sin penalización",
      "history.imported":"Importación histórica","report.attached":"Archivo adjunto","manual.saved":"Revisión interna",completed:"Evaluación finalizada","result.saved":"Corrección de evaluación"};
    return <li key={h.id}><strong>{a==="rescheduled" ? `Se reprogramó del ${date(h.previous_value?.planned_date)} al ${date(h.new_value?.planned_date)}${input?.requester?" a solicitud de "+input.requester:""}`:label[a] ?? actions[a as Action] ?? a}</strong> · {h.user_name_snapshot ?? h.actor_id}
      <small>{new Date(h.created_at).toLocaleString("es-MX")} · {h.reason}</small>
      {input?.note && <p>{input.note}</p>}
      {data.canOperate && <details><summary>Ver cambios y referencias</summary><Changes before={h.previous_value??{}} after={h.new_value??{}}/></details>}
    </li>;
  })}</ol></section>;
}

export type Selection={action:Action;id?:string};
export function AuditManagement({event:e,data,selection,open,close,refresh,onClose}:Props & {
  selection?:Selection;open:(a:Action,id?:string)=>void;close:()=>void;refresh:()=>Promise<void>;onClose:()=>void;
}){
  const c=e.audit_control, response=c?.response;
  const publication=e.portal_copy;
  const original=data.results.find(r=>r.audit_event_id===e.id);
  const publicReport=publication?.record.score?.sourceFileId ?? publication?.assessment?.report ?? original?.audit_report_file_id;
  const publicScore=publicReport && publication?.record.approvedFileIds.includes(publicReport)
    ? publication.record.score?.value ?? (publication.assessment ? publication.assessment.score : original?.score) : null;
  const outcome=auditOutcomes(data,undefined,undefined,e.supplier_id??"").evaluated.find(x=>x.event.id===e.id);
  return <>
    <AuditButtons event={e} data={data} open={open}/>
    <dl className={styles.facts}>
      <div><dt>P inicial</dt><dd>{date(initialDate(e,data))}</dd></div><div><dt>P vigente</dt><dd>{plan(e)}</dd></div>
      <div><dt>R realizada</dt><dd>{date(e.actual_date)}</dd></div>
      <div><dt>Revisión interna</dt><dd>v{e.revision} · {outcome?outcomeLabel(outcome):!activeAudit(e)?"No aplica":"Sin calificación"}</dd></div>
      <div><dt>Visible para el proveedor</dt><dd>{e.portal_copy?.record.portalVisible && activeAudit(e)?`v${e.portal_copy.revision??e.revision} · ${date(e.portal_copy.record.auditDate)} · ${publicScore ?? "Sin calificación"}`:"Sin publicación"}</dd></div>
      <div><dt>Modalidad y lugar</dt><dd>{[c?.mode,c?.place].filter(Boolean).join(" · ")||"Sin especificar"}</dd></div>
    </dl>
    {e.withdrawn_at?null:isVisit(e)?<p className={styles.note}>Visita realizada. Corrige R en resultados. Para seguimiento programa una nueva cita y vincúlala con esta visita.</p>:
      e.state==="rejected"?<p className={styles.pending}>0/100 · Negativa documentada el {date(c?.refusal?.date)}. Rectifícala antes de volver a agendar.</p>:
      e.state==="cancelled"?<p className={styles.note}>Visita cancelada. No genera evaluación.</p>:null}
    {response && <p className={styles.note}>{response.type==="incident"?"Incidencia pendiente de acreditar, sin penalización":response.answer==="silent"?"Sin respuesta":response.type==="refuse"?"Negativa confirmada":"Aceptación"} · {date(response.date)} · {response.channel} · {response.note}
      {response.next && <> · Intentos {response.attempts} · Seguimiento {date(response.next)}</>}</p>}
    {c?.parent && <p>Seguimiento de {c.parent}</p>}
    {c?.proposal && <div className={styles.pending}>Propuesta pendiente para el {date(c.proposal.date)} · {c.proposal.requester} · {c.proposal.reason}
      <div className={styles.actions}><button className="button button-secondary" type="button" onClick={()=>open("move")}>Aceptar propuesta</button>
      <button type="button" className="button button-secondary" onClick={()=>open("decline")}>Descartar propuesta</button></div></div>}
    {["move","correct"].includes(c?.lastAction??"") && <button className="button button-secondary" type="button" onClick={()=>{jumpToAudit(e);onClose();}}>Ver en nueva fecha</button>}
    {selection?.action==="history"?<AuditHistory event={e} data={data}/>:selection && selection.action!=="withdraw" && <Operation key={selection.action+selection.id+e.revision} event={e} data={data} selection={selection} close={close} refresh={refresh}/>}
  </>;
}

function Operation({event:e,data,selection,close,refresh}:Props & {selection:Selection;close:()=>void;refresh:()=>Promise<void>}) {
  const {action:a,id}=selection, c=e.audit_control;
  const [answer,setAnswer]=useState("accepted"),[supplier,setSupplier]=useState("");
  const [dateValue,setDate]=useState(a==="move"?c?.proposal?.date??"":"");
  const [status,setStatus]=useState("agreed"),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [review,setReview]=useState<Record<string,string>|null>(null), lock=useRef(false);
  const refusal=a==="response"&&answer==="refuse", moving=a==="move"||answer==="propose", changing=moving||a==="correct";
  const duplicate=data.events.find(x=>x.id!==e.id && activeAudit(x) && x.supplier_id && x.supplier_id===(supplier||e.supplier_id) && x.planned_date===(dateValue||e.planned_date));
  const name=nameOf(data,e);
  const files=data.files.filter(f=>f.resource_id===e.id), file=files.find(f=>f.id===id);
  const record=e.manual_record?.record;
  const published=e.portal_copy?.record;
  const eligible=refusal && review && e.supplier_id && (review.reference?.trim().length??0)>=5 && review.reference.trim()!==review.note.trim() && review.when>=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Mexico_City"}).format(new Date(c?.programmedAt || e.created_at || 0));
  const submit=async (ev:FormEvent<HTMLFormElement>)=>{
    ev.preventDefault(); if(lock.current)return;
    const input=review??Object.fromEntries(Array.from(new FormData(ev.currentTarget),([k,v])=>[k,String(v)]));
    if(!review){setReview(input);setError("");return;}
    lock.current=true;setBusy(true);setError("");
    try {
      const action=refusal?"refuse":moving?(status==="agreed"&&a==="move"?"move":"propose"):a;
      const result=await auditRequest<{action:string}>("",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({command:"manage",action,id:e.id,revision:e.revision,reason:input.reason,
          input:{...input,confirmed:!refusal||Boolean(eligible),allowDuplicate:input.allowDuplicate==="on",id}})});
      await refresh();
      if(["move","correct","restore"].includes(result.action)) {
        const day=changing?input.date:e.planned_date;
        jumpToAudit(day?{...e,calendar_year:Number(day.slice(0,4)),calendar_month:Number(day.slice(5,7))}:e);
      }
      close();
    }catch(err){setError(err instanceof Error?err.message:"No se completó la operación.");}
    finally{lock.current=false;setBusy(false);}
  };
  return <form className={styles.operation} onSubmit={submit} data-dirty="true" aria-busy={busy}>
    <h4>{actions[a]}</h4><p>{name} · {e.id.slice(0,8)} · Periodo {period(e)} · P vigente {plan(e)}</p>
    <fieldset className={styles.grid} disabled={Boolean(review)}>
      {a==="edit" && <>
        <label>Criterios<input name="criteria" defaultValue={e.criteria}/></label><label>Método<input name="method" defaultValue={e.audit_method}/></label>
        <label>Responsables<input name="responsible" defaultValue={e.responsible_names}/></label>
        <label>Modalidad<input name="mode" defaultValue={c?.mode}/></label><label>Lugar<input name="place" defaultValue={c?.place}/></label>
        <label className={styles.wide}>Notas internas<textarea name="note" defaultValue={e.observations}/></label>
      </>}
      {a==="link" && <label className={styles.wide}>Proveedor correcto para {e.historical_supplier_name}<select name="supplierId" required value={supplier} onChange={ev=>setSupplier(ev.target.value)}>
        <option value="">Selecciona por código y razón social</option>{data.suppliers.filter(s=>s.active).map(s=><option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}</select></label>}
      {a==="response" && <label className={styles.wide}>Respuesta del proveedor<select name="answer" value={answer} onChange={ev=>{setAnswer(ev.target.value);setDate("");}}>
        <option value="accepted">Acepta la fecha vigente</option><option value="propose">Solicita otra fecha</option><option value="silent">Sin respuesta</option><option value="refuse">{actions.refuse}</option></select></label>}
      {changing && <label>Nueva fecha<input type="date" name="date" value={dateValue} onChange={ev=>setDate(ev.target.value)} required/></label>}
      {moving && <><label>Quién solicita<select defaultValue={c?.proposal?.requester??"Proveedor"} name="requester"><option>Proveedor</option><option>Towell</option></select></label>
        {a==="move" && <label>Confirmación<select value={status} onChange={ev=>setStatus(ev.target.value)}><option value="agreed">Fecha acordada</option><option value="pending">Propuesta pendiente</option></select></label>}
        <label>Comentario<textarea name="note" defaultValue={c?.proposal?.note}/></label></>}
      {a==="response" && !moving && <>
        <label>Fecha de contacto<input name="when" type="date" required/></label><label>Canal<input name="channel" required/></label>
        {answer==="silent" && <><label>Intentos<input type="number" name="attempts" min="1" required/></label><label>Próximo seguimiento<input type="date" name="next" required/></label></>}
        <label className={styles.wide}>Nota interna<textarea name="note" minLength={5} required/></label>
      </>}
      {refusal && <label>Documento de soporte<select name="kind"><option>Correo</option><option>Carta</option><option>Minuta</option></select></label>}
      {(refusal||a==="rectify") && <label>Referencia verificable del documento<input name="reference" required={!refusal} minLength={5} placeholder="Folio, ubicación o identificador"/></label>}
      {a==="follow" && <label>Visita anterior<select name="parent" required><option value="">Seleccionar expediente</option>
        {data.events.filter(x=>x.id!==e.id && x.supplier_id===e.supplier_id && (x.supplier_id||x.historical_supplier_name===e.historical_supplier_name)&&activeAudit(x)&&isVisit(x)).map(x=><option value={x.id} key={x.id}>{plan(x)} · {x.id}</option>)}</select></label>}
      {duplicate && (changing||a==="restore"||a==="link") && <label className={styles.check}><input name="allowDuplicate" type="checkbox" required/>Posible duplicado con {duplicate.id}. Confirmo que son visitas distintas.</label>}
      <label className={styles.wide}>Motivo<textarea name="reason" minLength={5} maxLength={2000} required/></label>
    </fieldset>
    {a==="move" && <p>{status==="agreed"?"La cita se moverá una vez al día elegido.":"Solo se guardará la propuesta. Se conserva la programación vigente."}</p>}
    {a==="response" && !refusal && <p>La respuesta no genera penalización. Se conserva la cita vigente.</p>}
    {a==="correct" && <p>Corrección de captura, sin contar una reprogramación.</p>}
    {a==="cancel" && <p>La visita se contará como cancelada, sin calificación.</p>}
    {a==="rectify" && <p>Se retira únicamente este cero. La visita vuelve a pendiente.</p>}
    {a==="restore" && <p>Se recupera el mismo expediente sin reactivar negativas ni publicaciones.</p>}
    {a==="retireAction" && <p>Se retira {record?.actions.find(x=>x.id===id)?.description}. Las respuestas y versiones anteriores se conservan. Revisa la publicación por separado.</p>}
    {file && <p>{file.original_name} · v{file.version} · {a==="restoreFile"?"Se restaura como interno.":"Se retira solo esta versión y se conserva en el historial."}</p>}
    {(a==="unpublish" || (file && published?.approvedFileIds.includes(file.id))) && <p>Se impiden nuevos accesos al contenido retirado. Los enlaces ya firmados pueden durar hasta 60 segundos.</p>}
    {a==="publish" && !record?.classification && <p className={styles.pending}>Guarda la clasificación en Editar resultados antes de publicar.</p>}
    {a==="publish" && <p>Se reemplazará la versión del portal por la revisión interna guardada. Archivos seleccionados ({record?.approvedFileIds.length??0}) {files.filter(f=>record?.approvedFileIds.includes(f.id)).map(f=>f.original_name+" v"+f.version).join(", ")}.</p>}
    {review && refusal && <p className={styles.pending}>{eligible?"Al confirmar, la evaluación de esta auditoría quedará en 0/100 y el proveedor aparecerá en la alerta de peores proveedores":"Falta vínculo, evidencia identificable o programación previa. Solo se guardará la incidencia interna, sin cero ni alerta."}</p>}
    {review && a==="edit" && <Changes before={{criteria:e.criteria,method:e.audit_method,responsible:e.responsible_names,mode:c?.mode,place:c?.place,note:e.observations}} after={review}/>}
    {error && <p role="alert" className={styles.error}>{error} <button type="button" className="button button-secondary" onClick={()=>void refresh().then(close)}>Recargar expediente</button></p>}
    <footer className={styles.footer}>
      <button type="button" className="button button-secondary" disabled={busy} onClick={()=>review?setReview(null):close()}>Volver</button>
      <button type="submit" className="button button-primary" disabled={busy}>{busy?"Guardando…":!review?"Revisar cambios":refusal?(eligible?"Confirmar negativa y aplicar 0":"Guardar incidencia interna"):"Confirmar y guardar"}</button>
    </footer>
  </form>;
}

export function Changes({before,after}:{before:object;after:object}){
  const changes:string[]=[];
  const labels: Record<string,string> = {
    criteria:"Criterios", responsible:"Responsables", method:"Método", mode:"Modalidad", place:"Lugar", note:"Nota", reason:"Motivo",
    evaluator_name:"Evaluador", evaluatorName:"Evaluador", actual_date:"Realización", auditDate:"Realización", assessment_date:"Fecha de evaluación",
    score:"Calificación", value:"Valor", reference:"Referencia", sourceFileId:"Informe", verified:"Verificada",
    actions:"Acciones", description:"Descripción", status:"Estado", responsibleName:"Responsable", evidenceFileIds:"Evidencias",
    commitmentDate:"Plazo", completedDate:"Cierre", audit_report_file_id:"Informe", action_plan_file_id:"Plan",
    classification:"Clasificación", questionnaire:"Cuestionario", observations:"Observaciones", findings:"Hallazgos", rubric_scores:"Rubro",
    discrepancy:"Discrepancia", methodology:"Metodología", approvedFileIds:"Archivos seleccionados", planned_date:"Fecha programada", state:"Estado",
    revision:"Revisión", supplier_id:"Proveedor", input:"Solicitud", confirmed:"Confirmado", requester:"Solicitante", channel:"Canal", date:"Fecha",
    refusal:"Negativa", response:"Respuesta", audit_control:"Gestión", proposal:"Propuesta", manual_record:"Captura", record:"Datos"
  };
  const value=(v:unknown)=>v==null||v===""?"—":v===true?"Sí":v===false?"No":String(v);
  function compare(path:string,x:unknown,y:unknown) {
    if(x===y)return;
    if((x&&typeof x==="object")||(y&&typeof y==="object")){
      for(const k of new Set([...Object.keys(x??{}),...Object.keys(y??{})])){
        if (["source_payload","lastRequest","receipt","source_sha256","updated_by","updated_at","portal_copy","allowDuplicate"].includes(k)) continue;
        const label=Array.isArray(x)||Array.isArray(y)?String(Number(k)+1):labels[k]??k;
        compare((path+" "+label).trim(),(x as Record<string,unknown>)?.[k],(y as Record<string,unknown>)?.[k]);
      }
    }else changes.push(path+" · "+value(x)+" → "+value(y));
  }
  compare("",before,after);
  return <div className={styles.changes}><strong>Valores anteriores y nuevos</strong><ul>{changes.map(s=><li key={s}>{s}</li>)}</ul></div>;
}
