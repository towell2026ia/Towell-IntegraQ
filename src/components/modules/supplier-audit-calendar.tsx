"use client";
import { AuditButtons, AuditIndicators, AuditManagement, Changes, WithdrawalConfirmation, type Selection } from "./supplier-audit-management";
import { auditOutcomes, outcomeLabel, type Action } from "@/lib/supplier-audits/management";
import { displayNotice } from "@/lib/operation-message";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CheckCircle2, ChevronLeft, ChevronRight, Download, Eye, FileSpreadsheet, Mail, Pencil, Phone, Plus, Users, Upload, X } from "lucide-react";
import type { SupplierAuditDirectory } from "@/hooks/use-supplier-audits";
import { auditCommand, auditFileUrl, auditRequest } from "@/lib/supplier-audits/client";
import { auditDayMatch, auditStates, emptyContacts, monthDays, monthSummary, questionnaires, type AuditWorkspace, type AuditSupplier, type Questionnaire, type SupplierAudit, type SupplierAuditFile, type SupplierContacts } from "@/lib/supplier-audits/model";
import { SupplierAuditDocument } from "./supplier-audit-document";
import { SupplierAuditManual } from "./supplier-audit-manual";
import { auditStateLabel, isAuditWithdrawn } from "@/lib/supplier-audits/withdrawal";
import { SupplierAuditWithdrawal } from "./supplier-audit-withdrawal";
import { SupplierContactsForm } from "./supplier-contacts-form";
import { visibleSupplierContacts } from "@/lib/supplier-audits/contacts";
import styles from "./supplier-audit-calendar.module.css";
import profile from "./supplier-directory.module.css";

const months = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
export interface AuditFocus { action?:Action; id?: string; year: number; month: number; plannedDate?: string; }
const nowParts = () => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", timeZone: "America/Mexico_City" }).formatToParts(new Date());
const currentYear = () => Number(nowParts().find(p => p.type === "year")?.value);
const currentMonth = () => Number(nowParts().find(p => p.type === "month")?.value);
const dateLabel = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`)) : "Sin fecha registrada";
const eventName = (event: SupplierAudit, data: AuditWorkspace) => data.suppliers.find(s => s.id === event.supplier_id)?.name ?? event.historical_supplier_name ?? "Proveedor pendiente de conciliación";
const dateDescription = (event: SupplierAudit) => event.date_precision === "week" ? `Semana del ${dateLabel(event.week_start)}` : event.planned_date ? dateLabel(event.planned_date) : `${months[event.calendar_month - 1]} ${event.calendar_year} · fecha por confirmar`;
function useDirtyWarning(dirty: boolean) {
  useEffect(() => { if (!dirty) return; const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); }; window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn); }, [dirty]);
}
function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const section = useRef<HTMLElement | null>(null);
  const close = () => { if (section.current?.querySelector('form[data-withdrawal][aria-busy="true"]')) return; if (section.current?.querySelector('form[data-dirty="true"]') && !window.confirm("¿Cerrar sin guardar los cambios capturados?")) return; onClose(); };
  return <div className={styles.backdrop} role="presentation"><section ref={section} role="dialog" aria-modal="true" aria-label={title} className={styles.dialog}><header><h3>{title}</h3><button className="icon-button" type="button" aria-label="Cerrar" onClick={close}><X size={18} /></button></header><div className={styles.body}>{children}</div></section></div>;
}
function DirectoryStatus({ directory }: { directory: SupplierAuditDirectory }) {
  return <div className={styles.panel}>{directory.error ? <p className={styles.error} role="alert">No se pudieron consultar las auditorías.</p> : <span role="status" aria-label="Cargando auditorías">…</span>}<button type="button" className="button button-secondary" onClick={() => void directory.refresh()}>Reintentar</button></div>;
}
export function SupplierAuditCalendar({ directory, onOpen }: { directory: SupplierAuditDirectory; onOpen: (focus: AuditFocus) => void }) {
  const [year, setYear] = useState(currentYear), [month, setMonth] = useState(currentMonth);
  const [retiring, setRetiring] = useState<string>();
  const [receipt, setReceipt] = useState<{id:string; revision:number}>();
  useEffect(()=>{
    function navigate(ev:Event) {
      const {year,month,receipt}=(ev as CustomEvent<AuditFocus & {receipt?:{id:string; revision:number}}>).detail;
      setReceipt(receipt);
      setRetiring(undefined);
      setYear(year);setMonth(month);
    }
    window.addEventListener("supplier-audit-month",navigate);
    return ()=>window.removeEventListener("supplier-audit-month",navigate);
  },[]);
  const selectedMonth = useRef<HTMLElement | null>(null);
  const [showWithdrawn, setShowWithdrawn] = useState(false);
  const [tool, setTool] = useState<"import" | null>(null);
  const data = directory.data;
  if (!data) return <DirectoryStatus directory={directory} />;
  const withdrawn = data.events.filter(e => isAuditWithdrawn(e) && e.calendar_year === year).sort((a, b) => (b.withdrawn_at ?? "").localeCompare(a.withdrawn_at ?? ""));
  const changed = data.events.find(e => e.id === receipt?.id && e.calendar_year === year && e.calendar_month === month);
  const awaitingRefresh = changed && receipt && changed.revision < receipt.revision;
  const events = data.events.filter(e => !isAuditWithdrawn(e) && e.calendar_year === year && e.calendar_month === month).sort((a, b) => (a.planned_date ?? a.week_start ?? "").localeCompare(b.planned_date ?? b.week_start ?? "") || eventName(a, data).localeCompare(eventName(b, data)));
  return <section className={styles.panel} aria-label="Calendario anual de auditorías a proveedores">
    <header className={styles.toolbar}><div><p className="module-kicker">Programa F-CA-58</p><h3>Calendario anual de auditorías</h3><p>Fecha programada, realización e informe en un mismo expediente.</p></div><div className={styles.actions}>
      <div className={styles.year}><button type="button" className="icon-button" aria-label="Año anterior" disabled={year <= 2000} onClick={() => setYear(y => y - 1)}><ChevronLeft size={18} /></button><strong aria-live="polite">{year}</strong><button type="button" className="icon-button" aria-label="Año siguiente" disabled={year >= 2200} onClick={() => setYear(y => y + 1)}><ChevronRight size={18} /></button></div>
      {data.canManage ? <button className="button button-secondary" type="button" onClick={() => setTool("import")}><FileSpreadsheet size={16} /> Importar histórico</button>:null}{data.canManage||data.canOperate?<button className="button button-primary" type="button" onClick={() => onOpen({ year, month })}><Plus size={16} /> Programar auditoría</button> : null}
    </div></header>
    {directory.error ? <p className={styles.error} role="alert">No se pudieron consultar las auditorías. <button type="button" onClick={() => void directory.refresh()}>Reintentar</button></p> : null}
    {!data.canManage && !data.canOperate ? <p className={styles.note}>Vista de consulta. La programación se habilita con el permiso Proveedores → Editar en Usuarios y acceso.</p> : null}
    {data.canOperate && <AuditIndicators key={year} year={year} data={data} onOpen={onOpen}/>}
    <div className={styles.annual}>{months.map((name, i) => { const items = data.events.filter(e => !isAuditWithdrawn(e) && e.calendar_year === year && e.calendar_month === i + 1), summary = monthSummary(items); return <button type="button" key={name} className={`${styles.month} ${month === i + 1 ? styles.selected : ""}`} aria-pressed={month === i + 1} aria-label={`${name} ${year}, ${items.length} auditorías`} onClick={() => { setMonth(i + 1); selectedMonth.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }}><strong>{name}</strong><div className={styles.counts}><span>{summary.scheduled} programadas</span><span>{summary.performed} realizadas</span><span>{summary.pending} pendientes</span><span>{summary.cancelled} canceladas</span>{items.some(e=>e.state==="rejected") && <span>{items.filter(e=>e.state==="rejected").length} rechazadas</span>}</div><small>{items.length} en el programa</small></button>; })}</div>
    <section ref={selectedMonth} className={styles.selectedMonth} aria-label={`Agenda de ${months[month - 1]} ${year}`}><div className={styles.toolbar}><h4>{months[month - 1]} {year}</h4><span className={styles.note}>{events.length} auditorías{directory.loading ? " · Actualizando…" : null}</span></div>
      <div className={styles.week} aria-hidden="true">{["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].map(day => <span key={day}>{day}</span>)}</div><div className={styles.days}>{monthDays(year, month).map((day, index) => <div key={day ?? `empty-${index}`} className={`${styles.day} ${day ? "" : styles.blank}`}>{day ? <>{data.canManage||data.canOperate ? <button type="button" className={styles.daySelect} aria-label={`Programar auditoría el ${dateLabel(day)}`} onClick={() => onOpen({ year, month, plannedDate: day })}>{Number(day.slice(-2))}<Plus size={12} aria-hidden="true" /></button> : <span className={styles.dayNumber}>{Number(day.slice(-2))}</span>}{events.filter(e => auditDayMatch(e, day)).map(e => <button type="button" className={styles.event} data-state={e.state} key={e.id} disabled={Boolean(awaitingRefresh && e.id === changed.id)} onClick={() => onOpen({ id: e.id, year, month })}>{eventName(e, data)}<br />{auditStates[e.state]}</button>)}</> : null}</div>)}</div>
      {changed && (awaitingRefresh || isAuditWithdrawn(changed)) && <div className={styles.withdrawSuccess} role="status">
        <CheckCircle2 size={18} aria-hidden="true"/>
        <span><strong>{eventName(changed, data)} · {dateDescription(changed)}</strong> · Retiro confirmado.
          {awaitingRefresh ? (directory.loading ? " Actualizando calendario…" : " Falta actualizar el calendario.") : " Puedes consultarla en Retiradas de programación."}</span>
        {awaitingRefresh && !directory.loading && <button type="button" className="button button-secondary" onClick={()=>void directory.refresh()}>Actualizar calendario</button>}
      </div>}
      <div className={styles.eventList}>
        {events.map(e => {
          if (awaitingRefresh && e.id === changed.id) return null;
          if (retiring === e.id && data.canOperate) return <WithdrawalConfirmation key={e.id+":"+e.revision}
            event={e} data={data} refresh={directory.refresh} cancel={()=>setRetiring(undefined)} done={()=>setRetiring(undefined)}/>;
          return <div key={e.id} className={styles.listEntry}>
            <button className={styles.eventRow} type="button" key={e.id} onClick={() => onOpen({ id: e.id, year, month })}><span><strong>{eventName(e, data)}</strong><small>{dateDescription(e)}</small><small>{e.actual_date ? `Realizada: ${dateLabel(e.actual_date)}` : "Sin fecha real registrada"} · {data.files.some(f => f.resource_id === e.id && f.is_current && f.resource_type === "supplier_audit_report") ? "Informe disponible" : "Informe no cargado"}</small></span><span className={styles.state}>{auditStates[e.state]}{e.audit_control?.proposal?" · Propuesta pendiente":""}</span></button>
            <AuditButtons event={e} data={data} compact open={action=>{
              if (action === "withdraw") { setReceipt(undefined); setRetiring(e.id); }
              else onOpen({id:e.id,year,month,action});
            }}/>
          </div>;
        })}
        {!events.length && <p className={styles.note}>No hay auditorías registradas para este mes.</p>}
      </div>
    </section>
    <section className={styles.section} aria-label="Histórico de auditorías retiradas">
      <button type="button" className="button button-secondary" aria-expanded={showWithdrawn} onClick={() => setShowWithdrawn(value => !value)}>Retiradas de programación ({withdrawn.length})</button>
      {showWithdrawn ? <><p className={styles.note}>Histórico {year}. Estos expedientes conservan sus documentos y resultados; no forman parte del programa vigente.</p>{withdrawn.map(e => <button type="button" className={styles.record} key={e.id} onClick={() => onOpen({ id: e.id, year: e.calendar_year, month: e.calendar_month })}><strong>{eventName(e, data)} · Retirada de programación</strong><small>{dateDescription(e)} · Estado original: {auditStates[e.state]}</small><small>{new Date(e.withdrawn_at!).toLocaleString("es-MX", { timeZone: "America/Mexico_City" })} · {e.withdrawal_reason}</small></button>)}{!withdrawn.length ? <p>No hay auditorías retiradas en este año.</p> : null}</> : null}
    </section>
    {tool === "import" ? <AuditHistoryImport onClose={() => setTool(null)} onChanged={directory.refresh} /> : null}
  </section>;
}

export function SupplierAuditDialog({ focus, directory, onClose }: { focus: AuditFocus; directory: SupplierAuditDirectory; onClose: () => void }) {
  const [selection,setSelection]=useState<Selection|undefined>(focus.action?{action:focus.action}:undefined);
  const [replace,setReplace]=useState<SupplierAuditFile>(), [versions,setVersions]=useState(false);
  const [withdrawBlocked, setWithdrawBlocked] = useState(false);
  const open=(action:Action,id?:string)=>{
    const dialog = document.querySelector('[role="dialog"]');
    const blocked = action === "withdraw" && Boolean(dialog?.querySelector('form[data-dirty="true"], form[aria-busy="true"]'));
    setWithdrawBlocked(blocked);
    if (!blocked) setSelection({action,id});
    dialog?.querySelector("h3")?.scrollIntoView?.({block:"start"});
  };
  const [editing, setEditing] = useState(!focus.id), [preview, setPreview] = useState<SupplierAuditFile | null>(null);
  const data = directory.data, event = data?.events.find(e => e.id === focus.id);
  if (!data) return null;
  if (focus.id && !event) return <Dialog title="Auditoría no disponible" onClose={onClose}><p>No está disponible dentro de tu alcance actual.</p></Dialog>;
  if (event && !event.withdrawn_at && data.canOperate && selection?.action === "withdraw") {
    const cancel = focus.action === "withdraw" ? onClose : ()=>setSelection(undefined);
    return <Dialog key="withdraw" title="Retirar de programación" onClose={cancel}>
      <WithdrawalConfirmation key={event.id+":"+event.revision} event={event} data={data} refresh={directory.refresh} cancel={cancel} done={onClose}/>
    </Dialog>;
  }
  const files = data.files.filter(f => f.resource_id === event?.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  return <Dialog title={event ? eventName(event, data) : "Programar auditoría a proveedor"} onClose={onClose}>
    {editing && (data.canManage||data.canOperate) && (!event || !isAuditWithdrawn(event)) ? <AuditScheduleForm data={data} event={event} focus={focus} onCancel={() => event ? setEditing(false) : onClose()} onSaved={async () => { await directory.refresh(); if (event) setEditing(false); else onClose(); }} /> : event ? <>
      <div className={styles.toolbar}><span className={styles.state}>{auditStateLabel(event) ?? auditStates[event.state]}</span>{!data.canOperate && data.canManage && !isAuditWithdrawn(event) && event.state !== "completed" && event.state!=="rejected" ? <button className="button button-secondary" type="button" onClick={() => setEditing(true)}>Gestionar agenda / conciliar proveedor</button> : null}</div>
      {withdrawBlocked && <p role="alert" className={styles.error}>Hay cambios pendientes en la ficha. Guárdalos o descártalos antes de eliminar por error.</p>}
      {data.canOperate ? <AuditManagement event={event} data={data} selection={selection} open={open} close={()=>setSelection(undefined)} refresh={directory.refresh} onClose={onClose}/>:
        <p className={styles.note}>{data.managementVersion===1?"La gestión integral requiere acceso a Calidad de proveedores y al Portal de proveedores. Se conservan tus permisos actuales.":"Gestión de revisiones pendiente de activación."}</p>}
      {isAuditWithdrawn(event) ? <div className={styles.withdrawal}><strong>Retirada de programación</strong><p>Estado original: {auditStates[event.state]} · Retiro: {new Date(event.withdrawn_at!).toLocaleString("es-MX", { timeZone: "America/Mexico_City" })}</p><p>Responsable: {data.history.find(h => h.resource_id === event.id && h.action === "audit.withdrawn" && h.created_at === event.withdrawn_at)?.user_name_snapshot ?? event.withdrawn_by}</p><p>Motivo: {event.withdrawal_reason}</p><p>Consulta histórica. Edición, nuevas cargas y calificaciones bloqueadas.</p></div> : null}
      {!data.canOperate && <SupplierAuditWithdrawal key={`${event.id}:${event.revision}`} event={event} data={data} disabled={directory.loading || Boolean(directory.error)} onChanged={directory.refresh} />}
      {data.administrator && data.canManage && data.withdrawalVersion !== 1 ? <p className={styles.note}>Retiro y restauración pendientes de activación autorizada.</p> : null}
      <dl className={styles.facts}><div><dt>Fecha P / programación</dt><dd>{dateDescription(event)}</dd></div><div><dt>Fecha R / realización</dt><dd>{dateLabel(event.actual_date)}</dd></div><div><dt>Informe</dt><dd>{files.some(f => f.is_current && f.resource_type === "supplier_audit_report") ? "Disponible" : "Informe pendiente de carga"}</dd></div><div><dt>Criterios</dt><dd>{event.criteria || "No registrados"}</dd></div><div><dt>Método</dt><dd>{event.audit_method || "No registrado"}</dd></div><div><dt>Responsables</dt><dd>{event.responsible_names || "No registrados"}</dd></div></dl>
      {event.source_sha256 ? <p className={styles.note}>Histórico F-CA-58 · {event.source_sheet}, fila {event.source_row}, columna {event.source_column}. Proveedor original: {event.historical_supplier_name}. Estado R original: {event.source_status ?? (event.actual_date ? dateLabel(event.actual_date) : "Sin registro")}. Una fecha R no acredita que exista informe.</p> : null}
      {!event.supplier_id ? <p className={styles.pending}>Proveedor pendiente de conciliación individual. La agenda y las notas siguen disponibles con ambos accesos. Para adjuntar o evaluar, vincula el proveedor del catálogo. Para publicar confirma también la revisión y sus archivos.</p> : null}
      {event.observations ? <p>{event.observations}</p> : null}
      <section className={styles.section}><h4>Informes PDF y planes de acciones</h4><button type="button" className="button button-secondary" aria-expanded={versions} onClick={()=>setVersions(!versions)}>{versions?"Ver solo vigentes":"Consultar versiones"}</button>{files.filter(f=>versions||f.is_current).map(file => <div className={styles.fileRow} key={file.id}><div><strong>{file.original_name}</strong><small>{file.resource_type === "supplier_audit_report" ? "Informe" : "Plan de acciones"} · versión de archivo {file.version} · {file.is_current ? "Vigente" : "Histórico"} · {event.portal_copy?.record.portalVisible && event.portal_copy.record.approvedFileIds.includes(file.id)?"Publicado":"Interno"} · {data.history.find(h=>h.actor_id===file.uploaded_by)?.user_name_snapshot??file.uploaded_by} · Cargado {new Date(file.created_at).toLocaleString("es-MX", { timeZone: "America/Mexico_City" })}</small></div><div className={styles.actions}><button className="button button-secondary" type="button" onClick={() => setPreview(file)}><Eye size={14} /> Ver</button><DownloadAuditFile eventId={event.id} file={file} />
        {data.canOperate && !event.withdrawn_at && event.supplier_id && !["cancelled","rejected"].includes(event.state) && <details className={styles.menu}><summary className="button button-secondary">Archivo</summary>
          <div className={styles.actions}>{file.is_current && <button type="button" className="button button-secondary" onClick={()=>setReplace(file)}>Sustituir</button>}
          <button className="button button-secondary" type="button" onClick={()=>open(file.is_current||event.portal_copy?.record.approvedFileIds.includes(file.id)?"retireFile":"restoreFile",file.id)}>{file.is_current?"Retirar":event.portal_copy?.record.approvedFileIds.includes(file.id)?"Retirar del portal":"Restaurar como interno"}</button>
          <button className="button button-secondary" type="button" onClick={()=>setVersions(true)}>Ver versiones</button></div></details>}</div></div>)}{!files.some(f=>f.is_current&&f.resource_type==="supplier_audit_report") ? <p className={styles.note}>Informe pendiente de carga. Los archivos originales no se reconstruyen desde el calendario.</p> : null}
        {(data.canManage||data.canOperate) && !isAuditWithdrawn(event) && event.supplier_id && !["cancelled","rejected"].includes(event.state) ? <AuditFileForm key={replace?.id} replace={replace} event={event} onChanged={async()=>{await directory.refresh();setReplace(undefined);}} /> : null}
      </section>
      {event.state!=="rejected" && event.supplier_id && <><SupplierAuditManual retire={id=>open("retireAction",id)} key={event.id+":"+event.revision} event={event} data={data} onChanged={directory.refresh} />
      {!event.manual_record?.record.score && <AuditEvaluation key={event.revision} event={event} data={data} onChanged={directory.refresh} onView={setPreview} />}</>}
      {!data.canOperate && <section className={styles.section}><h4>Historial del expediente</h4><ol className={styles.history}>{data.history.filter(h => h.resource_id === event.id).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(h => <li key={h.id}>{({ "audit.withdrawn": "Retiro de programación", "audit.restored": "Restauración de programación" } as Record<string, string>)[h.action] ?? h.action} · {h.user_name_snapshot ?? h.actor_id}<small>{new Date(h.created_at).toLocaleString("es-MX", { timeZone: "America/Mexico_City" })} · {h.reason ?? "Registro del sistema"}</small></li>)}</ol></section>}
    </> : null}
    {preview && event ? <Dialog title={preview.original_name} onClose={() => setPreview(null)}><AuditPdfPreview eventId={event.id} file={preview} /></Dialog> : null}
  </Dialog>;
}

function AuditPdfPreview({ eventId, file }: { eventId: string; file: SupplierAuditFile }) {
  const sourceUrl = useCallback(() => auditFileUrl(eventId, file.id), [eventId, file.id]);
  return <SupplierAuditDocument eventId={eventId} file={file} resolveUrl={sourceUrl} />;
}

function AuditScheduleForm({ data, event, focus, onSaved, onCancel }: { data: AuditWorkspace; event?: SupplierAudit; focus: AuditFocus; onSaved: () => Promise<void>; onCancel: () => void }) {
  const [precision, setPrecision] = useState(event?.date_precision ?? "date"), [state, setState] = useState(event?.state ?? "scheduled"), [supplierId, setSupplierId] = useState(event?.supplier_id ?? "");
  const [year, setYear] = useState(event?.calendar_year ?? focus.year), [month, setMonth] = useState(event?.calendar_month ?? focus.month);
  const [plannedDate, setPlannedDate] = useState(event?.planned_date ?? focus.plannedDate ?? ""), [weekStart, setWeekStart] = useState(event?.week_start ?? focus.plannedDate ?? "");
  const selectPeriod = (nextYear: number, nextMonth: number) => {
    setYear(nextYear); setMonth(nextMonth);
    const prefix = `${nextYear}-${String(nextMonth).padStart(2, "0")}-`;
    setPlannedDate(date => date.startsWith(prefix) ? date : "");
    setWeekStart(date => date.startsWith(prefix) ? date : "");
  };
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false), [search, setSearch] = useState(""); useDirtyWarning(dirty);
  const suppliers = data.suppliers.filter(s => s.active && (!search || `${s.code} ${s.name}`.toLowerCase().includes(search.toLowerCase()) || s.id === supplierId));
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const form = new FormData(e.currentTarget); setError(""); setBusy(true);
    try { await auditCommand({ command: "save", id: event?.id, revision: event?.revision ?? 0, reason: form.get("reason"), payload: { supplierId, allowDuplicate:form.get("allowDuplicate")==="on", year: Number(form.get("year")), month: Number(form.get("month")), precision, plannedDate: precision === "date" ? form.get("plannedDate") : null, weekStart: precision === "week" ? form.get("weekStart") : null, actualDate: form.get("actualDate"), state, criteria: form.get("criteria"), method: form.get("method"), responsible: form.get("responsible"), observations: form.get("observations") } }); setDirty(false); await onSaved(); }
    catch (cause) { setError(displayNotice(cause instanceof Error ? cause.message : "", "No se guardó la programación.")); } finally { setBusy(false); }
  }
  return <form onSubmit={save} data-dirty={dirty} onChange={() => setDirty(true)}><div className={styles.grid}>
    <label className={styles.wide}>Buscar proveedor<input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Código oficial o nombre" /></label><label className={styles.wide}>Proveedor verificado<select required value={supplierId} disabled={Boolean(event?.supplier_id)} onChange={e => setSupplierId(e.target.value)}><option value="">Seleccionar del catálogo real</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}</select></label>
    <label>Año<input name="year" type="number" min={2000} max={2200} value={year || ""} onChange={e => selectPeriod(Number(e.target.value), month)} required /></label><label>Mes<select name="month" value={month} onChange={e => selectPeriod(year, Number(e.target.value))}>{months.map((m, i) => <option value={i + 1} key={m}>{m}</option>)}</select></label>
    <label>Precisión<select value={precision} onChange={e => setPrecision(e.target.value as typeof precision)}><option value="date">Fecha tentativa o definitiva</option><option value="week">Semana tentativa</option><option value="month">Mes, sin fecha confirmada</option></select></label><label>Estado<select value={state} onChange={e => setState(e.target.value as typeof state)}>{Object.entries(auditStates).filter(([key]) => key !== "completed" && key !== "rejected" && (event || ["scheduled", "confirmed", "pending"].includes(key))).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label>
    {precision === "date" ? <label>Fecha programada (P)<input name="plannedDate" type="date" value={plannedDate} onChange={e => { setPlannedDate(e.target.value); if (e.target.value) { setYear(Number(e.target.value.slice(0, 4))); setMonth(Number(e.target.value.slice(5, 7))); } }} required /></label> : precision === "week" ? <label>Inicio de semana tentativa<input name="weekStart" type="date" value={weekStart} onChange={e => { setWeekStart(e.target.value); if (e.target.value) { setYear(Number(e.target.value.slice(0, 4))); setMonth(Number(e.target.value.slice(5, 7))); } }} required /></label> : <p className={styles.note}>El mes no se convertirá en una fecha ficticia.</p>}
    {event ? <label>Fecha real de realización (R)<input name="actualDate" type="date" defaultValue={event.actual_date ?? ""} readOnly={Boolean(event.source_sha256 && event.actual_date)} required={state === "performed"} /></label> : null}
    {!event && supplierId && plannedDate && data.events.some(x=>!x.withdrawn_at && x.state!=="cancelled" && x.planned_date===plannedDate && x.supplier_id===supplierId) && <label className={styles.check}><input name="allowDuplicate" type="checkbox" required/>Posible duplicado. Confirmo que es una visita distinta.</label>}
    <label className={styles.wide}>Criterios<input name="criteria" defaultValue={event?.criteria ?? ""} /></label><label>Método de auditoría<input name="method" defaultValue={event?.audit_method ?? ""} /></label><label>Responsables<input name="responsible" defaultValue={event?.responsible_names ?? ""} /></label><label className={styles.wide}>Observaciones<textarea name="observations" defaultValue={event?.observations ?? ""} /></label>
    {event ? <label className={styles.wide}>Motivo del cambio, cancelación o conciliación<textarea name="reason" minLength={5} required /></label> : null}
  </div>{!suppliers.length ? <p className={styles.pending}>No hay proveedores activos disponibles en tu organización o para esta búsqueda.</p> : null}{error ? <p className={styles.error} role="alert">{error}</p> : null}<footer className={styles.footer}><button type="button" className="button button-secondary" disabled={busy} onClick={() => { if (!dirty || window.confirm("¿Cerrar sin guardar estos cambios?")) onCancel(); }}>Cancelar</button><button className="button button-primary" type="submit" disabled={busy || !supplierId}>{busy ? "Guardando…" : "Guardar programación"}</button></footer></form>;
}

function AuditFileForm({ event, onChanged, replace }: { replace?:SupplierAuditFile; event: SupplierAudit; onChanged: () => Promise<void> }) {
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [notice, setNotice] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) { e.preventDefault(); const node = e.currentTarget, form = new FormData(node); form.set("revision", String(event.revision)); setError(""); setNotice(""); setBusy(true);
    try { const result = await auditRequest<{ duplicate: boolean }>(`/${event.id}/files`, { method: "POST", body: form }); await onChanged(); node.reset(); setNotice(result.duplicate ? "El PDF ya estaba registrado; no se duplicó." : "PDF adjuntado. La fecha de carga no modifica las fechas P o R."); }
    catch (cause) { setError(displayNotice(cause instanceof Error ? cause.message : "", "No se adjuntó el PDF.")); } finally { setBusy(false); }
  }
  return <form className={styles.section} onSubmit={submit}><div className={styles.grid}>{replace?<><p>Sustituir {replace.original_name} · v{replace.version}</p><input type="hidden" name="type" value={replace.resource_type}/><input type="hidden" name="replaceId" value={replace.id}/></>:<label>Tipo<select name="type"><option value="supplier_audit_report">Informe de auditoría</option><option value="supplier_audit_action_plan">Plan de acciones correctivas</option></select></label>}<label>Archivo PDF privado · máximo 4 MB<input name="file" type="file" accept=".pdf,application/pdf" required /></label><label className={styles.wide}>Motivo / referencia de la carga<input name="reason" required minLength={5} /></label></div><p className={styles.note}>Cada sustitución conserva el archivo anterior en el historial. No se publica en el portal.</p>{error ? <p role="alert" className={styles.error}>{error}</p> : null}{notice ? <p role="status">{notice}</p> : null}<button type="submit" className="button button-secondary" disabled={busy}><Upload size={14} />{busy ? "Adjuntando…" : "Adjuntar PDF"}</button></form>;
}

function DownloadAuditFile({ eventId, file }: { eventId: string; file: SupplierAuditFile }) {
  const [error, setError] = useState("");
  return <><button className="button button-secondary" type="button" onClick={() => { setError(""); void auditFileUrl(eventId, file.id, true).then(url => { const a = document.createElement("a"); a.href = url; a.download = file.original_name; a.rel = "noopener"; a.click(); }).catch(cause => setError(displayNotice(cause instanceof Error ? cause.message : "", "No se pudo descargar el documento."))); }}><Download size={14} /> Descargar</button>{error ? <span className={styles.error} role="alert">{error}</span> : null}</>;
}

function AuditEvaluation({ event, data, onChanged, onView }: { event: SupplierAudit; data: AuditWorkspace; onChanged: () => Promise<void>; onView: (file: SupplierAuditFile) => void }) {
  const existing = data.results.find(r => r.audit_event_id === event.id);
  const [review,setReview]=useState<Record<string,unknown>|null>(null);
  const [questionnaire, setQuestionnaire] = useState<Questionnaire>(existing?.questionnaire ?? "distributors"), [editing, setEditing] = useState(false), [error, setError] = useState(""), [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false); useDirtyWarning(dirty);
  async function submit(e: FormEvent<HTMLFormElement>) { e.preventDefault(); const form = new FormData(e.currentTarget), scores = Object.fromEntries(questionnaires[questionnaire].map((_, i) => [String(i + 1), Number(form.get(`rubric-${i + 1}`))])); setError(""); setBusy(true);
    if (form.get("score")==="" || questionnaires[questionnaire].some((_,i)=>!form.get("rubric-"+(i+1)))){setError("Completa los rubros y la calificación.");setBusy(false);return;}
    if(!review){
      setReview({actual_date:form.get("actualDate"),assessment_date:form.get("evaluationDate"),evaluator_name:form.get("auditor"),score:Number(form.get("score")),rubric_scores:scores,
        classification:form.get("classification"),observations:form.get("observations"),findings:form.get("findings"),audit_report_file_id:form.get("reportId"),action_plan_file_id:form.get("planId")});
      setBusy(false);return;
    }
    try { await auditCommand({ command: "result", id: event.id, revision: event.revision, reason: form.get("reason"), finalize: form.get("finalize") === "on", payload: { questionnaire, scores, score: Number(form.get("score")), evaluationDate: form.get("evaluationDate"), actualDate: form.get("actualDate"), auditor: form.get("auditor"), classification: form.get("classification"), observations: form.get("observations"), findings: form.get("findings"), reportId: form.get("reportId"), planId: form.get("planId") } }); await onChanged(); setDirty(false); setEditing(false); }
    catch (cause) { setError(displayNotice(cause instanceof Error ? cause.message : "", "No se guardó la evaluación.")); } finally { setBusy(false); }
  }
  return <section className={styles.section}><div className={styles.toolbar}><h4>Evaluación F-CO-05</h4>{(data.canManage||data.canOperate) && !isAuditWithdrawn(event) && event.supplier_id && event.state !== "cancelled" && !editing ? <button type="button" className="button button-secondary" onClick={() => setEditing(true)}>{existing ? "Editar evaluación F-CO-05" : "Capturar calificaciones"}</button> : null}</div>
    {existing ? data.files.filter(f => f.id === existing.audit_report_file_id).map(f => <p className={styles.note} key={f.id}>Informe de esta evaluación: <button type="button" className="evidence-link" onClick={() => onView(f)}>{f.original_name} · versión de archivo {f.version}</button>. Adjuntar otro PDF no cambia este vínculo sin guardar una corrección.</p>) : null}
    {editing && !isAuditWithdrawn(event) ? <form onSubmit={submit} data-dirty={dirty} onChange={() => {setDirty(true);setReview(null);}}><p className={styles.note}>Captura los porcentajes y la calificación final verificados. No se calcula un promedio nuevo: las fórmulas de la plantilla omiten el último rubro.</p><div className={styles.grid}>
      <label>Cuestionario<select disabled={Boolean(existing)} value={questionnaire} onChange={e => setQuestionnaire(e.target.value as Questionnaire)}><option value="manufacturers">Fabricantes · 9 rubros</option><option value="distributors">Distribuidores y servicios · 8 rubros</option></select></label><label>Fecha de realización (R)<input name="actualDate" type="date" defaultValue={event.actual_date ?? ""} readOnly={!data.canOperate && Boolean(event.source_sha256 && event.actual_date)} required /></label><label>Fecha de evaluación<input name="evaluationDate" type="date" required defaultValue={existing?.assessment_date ?? ""} /></label><label>Auditor<input name="auditor" required defaultValue={existing?.evaluator_name ?? ""} /></label>
    </div><div className={`${styles.rubrics} ${styles.section}`} key={questionnaire}>{questionnaires[questionnaire].map((label, i) => <label className={styles.rubric} key={label}><span>{i + 1}. {label} (%)</span><input name={`rubric-${i + 1}`} type="number" min={0} max={100} step="0.01" required defaultValue={existing?.questionnaire === questionnaire ? existing.rubric_scores[String(i + 1)] ?? "" : ""} /></label>)}</div><div className={`${styles.grid} ${styles.section}`}>
      <label>Calificación final reportada en Excel (%)<input name="score" type="number" min={0} max={100} step="0.01" required defaultValue={existing?.score ?? ""} /></label><label>Clasificación reportada<input name="classification" defaultValue={existing?.classification ?? ""} placeholder="Sin clasificación automática" /></label>
      <label>Informe PDF vigente obligatorio<select name="reportId" required defaultValue={existing?.audit_report_file_id ?? ""}><option value="">Seleccionar informe adjunto</option>{data.files.filter(f => f.resource_id === event.id && f.resource_type === "supplier_audit_report" && f.is_current).map(f => <option value={f.id} key={f.id}>{f.original_name} · v{f.version}</option>)}</select></label>
      <label>Plan de acciones, cuando exista<select name="planId" defaultValue={existing?.action_plan_file_id ?? ""}><option value="">Sin plan adjunto</option>{data.files.filter(f => f.resource_id === event.id && f.resource_type === "supplier_audit_action_plan" && f.is_current).map(f => <option value={f.id} key={f.id}>{f.original_name} · v{f.version}</option>)}</select></label>
      <label className={styles.wide}>Hallazgos<textarea name="findings" defaultValue={existing?.findings ?? ""} /></label><label className={styles.wide}>Observaciones<textarea name="observations" defaultValue={existing?.observations ?? ""} /></label><label className={styles.wide}>Motivo / referencia de la captura o corrección<input name="reason" required minLength={5} /></label>
    </div><label className={styles.check}><input name="finalize" type="checkbox" defaultChecked={event.state === "completed"} /> Confirmo que el informe y todas las calificaciones están completos y autorizo finalizar el registro.</label>{review && <Changes before={{...existing,actual_date:event.actual_date}} after={{...existing,...review}}/>}{error ? <p role="alert" className={styles.error}>{error}</p> : null}<footer className={styles.footer}><button type="button" className="button button-secondary" disabled={busy} onClick={() => { if (!dirty || window.confirm("¿Cerrar sin guardar la captura?")) { setDirty(false); setEditing(false); } }}>Cancelar</button><button type="submit" className="button button-primary" disabled={busy}>{busy ? "Guardando…" : review?"Confirmar y guardar evaluación":"Revisar cambios"}</button></footer></form> : existing ? <><p><strong>{existing.score}%</strong> · {existing.classification ?? "Clasificación no capturada"} · {dateLabel(existing.assessment_date)} · {existing.evaluator_name}</p><div className={styles.rubrics}>{questionnaires[existing.questionnaire].map((rubric, i) => <div className={styles.rubric} key={rubric}><span>{i + 1}. {rubric}</span><strong>{existing.rubric_scores[String(i + 1)] ?? "No capturado"}%</strong></div>)}</div>{existing.findings ? <p>Hallazgos: {existing.findings}</p> : null}{existing.observations ? <p>{existing.observations}</p> : null}</> : <p className={styles.note}>Sin evaluación capturada. La programación y la fecha R no generan calificaciones.</p>}
  </section>;
}

function AuditHistoryImport({ onClose, onChanged }: { onClose: () => void; onChanged: () => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null), [preview, setPreview] = useState<{ sha256: string; total: number; matched: number; pending: number; rows: Array<{ sourceSheet: string; sourceRow: number; supplierName: string; supplierId: string | null; plannedDate: string | null; actualDate: string | null; state: keyof typeof auditStates }> } | null>(null);
  const [confirmed, setConfirmed] = useState(false), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  async function run(mode: "preview" | "commit") { if (!file) return; const form = new FormData(); form.set("file", file); form.set("mode", mode); if (preview) form.set("confirmedSha256", preview.sha256); setBusy(true); setError("");
    try { if (mode === "preview") setPreview(await auditRequest("/import", { method: "POST", body: form })); else { await auditRequest("/import", { method: "POST", body: form }); await onChanged(); onClose(); } } catch (cause) { setError(displayNotice(cause instanceof Error ? cause.message : "", "La importación no se completó.")); } finally { setBusy(false); }
  }
  return <Dialog title="Importar histórico F-CA-58" onClose={() => { if (!busy) onClose(); }}><p>Se conservarán las tres hojas, fechas P/R, cancelaciones, pendientes y valores originales. No se inventan informes ni evaluaciones y no se generan correos.</p><label className={styles.field}>Archivo oficial<input type="file" accept=".xlsx" disabled={busy} onChange={e => { setFile(e.target.files?.[0] ?? null); setPreview(null); setConfirmed(false); }} /></label><button className="button button-secondary" type="button" disabled={busy || !file} onClick={() => void run("preview")}>Revisar sin importar</button>{preview ? <><p>{preview.total} eventos · {preview.matched} coincidencias exactas · {preview.pending} pendientes de conciliación</p><div className={styles.importRows}>{preview.rows.map(row => <p key={`${row.sourceSheet}:${row.sourceRow}`}>{row.supplierName} · {row.sourceSheet}, fila {row.sourceRow}<br />P: {dateLabel(row.plannedDate)} · R: {dateLabel(row.actualDate)} · {auditStates[row.state]} · {row.supplierId ? "Proveedor conciliado" : "Sin asociación automática"}</p>)}</div><label className={styles.check}><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />Confirmo la importación, con proveedores ambiguos pendientes y sin duplicar auditorías existentes.</label><button type="button" className="button button-primary" disabled={!confirmed || busy} onClick={() => void run("commit")}>{busy ? "Importando…" : "Importar 22 auditorías"}</button></> : null}{error ? <p className={styles.error} role="alert">{error}</p> : null}</Dialog>;
}

export function SupplierAuditProfile({ supplierId, directory, onOpen }: { supplierId: string; directory: SupplierAuditDirectory; onOpen: (focus: AuditFocus) => void }) {
  const [editing, setEditing] = useState(false), data = directory.data, supplier = data?.suppliers.find(s => s.id === supplierId);
  if (!data) return <DirectoryStatus directory={directory} />;
  const contacts = { ...emptyContacts, email: supplier?.contact_email ?? "", ...(supplier?.metadata.supplierQualityContacts as Partial<SupplierContacts> | undefined) };
  const audits = data.events.filter(e => e.supplier_id === supplierId).sort((a, b) => (b.actual_date ?? b.planned_date ?? "").localeCompare(a.actual_date ?? a.planned_date ?? ""));
  const summary = monthSummary(audits);
  const entries = visibleSupplierContacts({ ...contacts, email: contacts.email || supplier?.contact_email || "" });
  const latest = data.files.filter(f => f.is_current && f.resource_type === "supplier_audit_report" && audits.some(e => e.id === f.resource_id && !isAuditWithdrawn(e))).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return <section className={`party-detail-section ${profile.profile}`}>
    <div className={`${styles.toolbar} ${profile.toolbar}`}>
      <h4><Users size={18} aria-hidden="true" />Expediente del proveedor</h4>
      {data.contactsPending ? <span>Edición de contactos pendiente de activación.</span> : null}
      {supplier && !data.contactsPending && (data.canManage || data.administrator) ? (
        <button type="button" className="button button-secondary" onClick={() => setEditing(true)}>
          <Pencil size={15} aria-hidden="true" />Editar contactos
        </button>
      ) : null}
    </div>
    <div className={`${styles.contactCards} ${profile.contacts}`} aria-label="Contactos registrados">
      {entries.map(entry => {
        const primary = entry.id === "legacy-primary" || Boolean(entry.email && entry.email === contacts.email);
        const alternate = entry.id === "legacy-alternate" || Boolean(entry.email && entry.email === contacts.alternateEmail);
        const role = primary ? "Contacto principal" : alternate ? "Contacto alterno" : "";
        const description = [entry.position, entry.purpose === role ? "" : entry.purpose].filter(Boolean).join(" · ");
        return <article key={entry.id} className={profile.contact}>
          <div className={profile.contactTitle}>
            <strong>{entry.name && entry.name !== entry.email ? entry.name : "Nombre no registrado"}</strong>
            {role && <span className={primary ? profile.primary : profile.alternate}>{role}</span>}
          </div>
          {description && <span className={profile.purpose}>{description}</span>}
          <dl>
            <dt aria-label="Correo"><Mail size={15} aria-hidden="true" /></dt>
            <dd>{entry.email || "No registrado"}</dd>
            <dt aria-label="Teléfono"><Phone size={15} aria-hidden="true" /></dt>
            <dd>{entry.phone || "No registrado"}</dd>
          </dl>
          <div className={profile.flags}>
            {(entry.email === contacts.email || entry.id === "legacy-primary") && (
              entry.email === contacts.email && contacts.emailVerified
                ? <small className={profile.confirmed}><CheckCircle2 size={13} aria-hidden="true" />Correo confirmado</small>
                : <small>Correo sin confirmar</small>
            )}
            {entry.notifyRncp && <small>Seleccionado para RNCP</small>}
            {entry.retired && <small>Retirado</small>}
          </div>
        </article>;
      })}
    </div>
    <dl className={`${styles.contactDetails} ${profile.details}`}>
      {contacts.qualityName && <div><dt>Contacto de Calidad</dt><dd>{contacts.qualityName}</dd></div>}
      {contacts.notificationName && contacts.notificationName !== contacts.qualityName && <div><dt>Receptor de notificaciones</dt><dd>{contacts.notificationName}</dd></div>}
      {contacts.alternateName && !entries.some(entry => entry.name === contacts.alternateName) && <div><dt>Contacto alterno</dt><dd>{contacts.alternateName}</dd></div>}
      {[contacts.phone, contacts.alternatePhone].filter((phone, i, phones) => phone && phones.indexOf(phone) === i && !entries.some(entry => entry.phone === phone)).map(phone => <div key={phone}><dt>Teléfono registrado</dt><dd>{phone}</dd></div>)}
    </dl>
    {!entries.length && <p className={profile.empty}>Sin correos de contacto registrados.</p>}
    <div className={profile.audits}><div><strong>{summary.scheduled}</strong><small>Auditorías programadas</small></div><div><strong>{summary.performed}</strong><small>Auditorías realizadas</small></div></div>
    <section className={`${styles.section} ${profile.history}`}><h4>Histórico de auditorías y calificaciones</h4>{latest ? <p>Último informe cargado: <button className="evidence-link" type="button" onClick={() => { const e = audits.find(a => a.id === latest.resource_id)!; onOpen({ id: e.id, year: e.calendar_year, month: e.calendar_month }); }}>{latest.original_name}</button></p> : audits.length ? <p className={styles.note}>Informe pendiente de carga.</p> : null}{audits.map(event => { const result = auditOutcomes(data,undefined,undefined,supplierId).evaluated.find(r=>r.event.id===event.id); return <button className={styles.record} type="button" key={event.id} onClick={() => onOpen({ id: event.id, year: event.calendar_year, month: event.calendar_month })}><strong>{dateDescription(event)} · {auditStateLabel(event) ?? auditStates[event.state]}</strong><small>R: {dateLabel(event.actual_date)} · {result ? outcomeLabel(result) : "Sin calificaciones capturadas"}</small></button>; })}{!audits.length ? <p className={styles.note}>Sin auditorías asociadas a este proveedor.</p> : null}</section>
    {editing && supplier ? data.contactsV2Enabled ? <SupplierContactsForm key={supplier.id} canPublish={data.administrator && data.canManage} supplier={supplier} contacts={contacts} onClose={() => setEditing(false)} onChanged={directory.refresh} /> : <LegacySupplierContactsForm supplier={supplier} contacts={contacts} onClose={() => setEditing(false)} onChanged={directory.refresh} /> : null}
  </section>;
}
function LegacySupplierContactsForm({ supplier, contacts, onClose, onChanged }: { supplier: AuditSupplier; contacts: SupplierContacts; onClose: () => void; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [dirty, setDirty] = useState(false); useDirtyWarning(dirty);
  const close = () => { if (!busy && (!dirty || window.confirm("¿Cerrar sin guardar los contactos?"))) onClose(); };
  async function submit(e: FormEvent<HTMLFormElement>) { e.preventDefault(); const form = new FormData(e.currentTarget), payload = Object.fromEntries(["qualityName", "notificationName", "email", "phone", "alternateName", "alternateEmail", "alternatePhone", "notes"].map(key => [key, String(form.get(key) ?? "").trim()])); setBusy(true); setError("");
    try { await auditCommand({ command: "contacts", id: supplier.id, updatedAt: supplier.updated_at, reason: form.get("reason"), payload: { ...payload, emailVerified: form.get("emailVerified") === "on" } }); await onChanged(); setDirty(false); onClose(); } catch (cause) { setError(displayNotice(cause instanceof Error ? cause.message : "", "No se guardaron los contactos.")); } finally { setBusy(false); }
  }
  return <Dialog title={`Contactos · ${supplier.code}`} onClose={onClose}><form onSubmit={submit} data-dirty={dirty} onChange={e => { setDirty(true); if (e.target instanceof HTMLInputElement && ["email", "notificationName"].includes(e.target.name)) { const checkbox = e.currentTarget.elements.namedItem("emailVerified") as HTMLInputElement; if (checkbox) checkbox.checked = false; } }}><p>{supplier.name} · Código e identidad oficiales conservados.</p><div className={styles.grid}>{[["qualityName", "Contacto principal de Calidad"], ["notificationName", "Persona receptora de notificaciones"], ["email", "Correo del receptor"], ["phone", "Teléfono"], ["alternateName", "Contacto alterno"], ["alternateEmail", "Correo alterno"], ["alternatePhone", "Teléfono alterno"], ["notes", "Observaciones"]].map(([key, label]) => <label key={key}>{label}<input name={key} type={key.toLowerCase().includes("email") ? "email" : "text"} defaultValue={String(contacts[key as keyof SupplierContacts] ?? "")} maxLength={500} /></label>)}<label className={styles.wide}>Motivo de actualización<input name="reason" required minLength={5} /></label></div><label className={styles.check}><input type="checkbox" name="emailVerified" defaultChecked={contacts.emailVerified} />Confirmo manualmente que el correo y la persona receptora son correctos. No se enviarán correos en esta etapa.</label>{error ? <p className={styles.error} role="alert">{error}</p> : null}<footer className={styles.footer}><button type="button" className="button button-secondary" disabled={busy} onClick={close}>Cancelar</button><button type="submit" className="button button-primary" disabled={busy}>{busy ? "Guardando…" : "Guardar contactos"}</button></footer></form></Dialog>;
}

export function SupplierAuditResults({ directory, onOpen }: { directory: SupplierAuditDirectory; onOpen: (focus: AuditFocus) => void }) {
  if (!directory.data) return <DirectoryStatus directory={directory} />;
  const data = directory.data;
  const {evaluated}=auditOutcomes(data);
  return <section className={styles.panel}><h3>Resultados y planes de auditoría</h3><p className={styles.note}>Los resultados técnicos conservan su referencia documental. Cada negativa vigente aporta un solo cero en el periodo programado.</p>
    {evaluated.map(row => <button key={row.event.id} type="button" className={styles.record} onClick={() => onOpen({id:row.event.id,year:row.event.calendar_year,month:row.event.calendar_month})}>
      <strong>{eventName(row.event,data)} · {outcomeLabel(row)}</strong><small>{dateDescription(row.event)} · {auditStates[row.event.state]} · {row.refusal?dateLabel(row.refusal.date):"Realizada "+dateLabel(row.event.actual_date)} · {data.files.some(f=>f.is_current && f.resource_id===row.event.id && f.resource_type==="supplier_audit_report")?"Informe disponible":row.refusal?"Negativa acreditada":"Informe pendiente de carga"}</small>
    </button>)}{!evaluated.length && <p>Sin evaluaciones capturadas.</p>}</section>;

}
