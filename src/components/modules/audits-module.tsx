"use client";

import "./audit-program.css";

import {
  AlertTriangle,
  ArrowLeft,
  CalendarRange,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Download,
  Printer,
  FileText,
  History,
  Paperclip,
  Pencil,
  Trash2,
  Plus,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { useIntake } from "@/lib/module-intake";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  auditDateLabel,
  auditPerson,
  auditsForYear,
  auditProgramBook,
  auditTeam,
  validateTeam,
  withAuditTeam,
  type AuditAccount,
  type AuditPerson,
  type AuditProgram,
  auditOccupiesDate,
  auditOriginLabels,
  auditPeriodOptions,
  auditPeriodicLabel,
  auditOccursInPeriod,
  auditScheduleBounds,
  auditStandardOptions,
  auditStatusLabels,
  auditTypeForEntry,
  auditTypeLabels,
  auditTypeOptions,
  createAuditOccurrence,
  emptyAuditDraft,
  findPossibleDuplicates,
  isCurrentAuditType,
  normalizeAuditRules,
  validateAuditDraft,
  type AuditDraft,
  type AuditOccurrence,
  type AuditStatus,
} from "@/lib/audit-data";
import { useLiveDirectory } from "@/lib/organization-position-client";
import { processCatalog } from "@/lib/configuration-data";
import { canPerformModuleAction } from "@/lib/module-permissions";
import { isAdministrator, isDemoSession, type ActiveSession } from "@/lib/session-data";
import { useExternalCompanies } from "@/hooks/use-external-companies";

type AuditView = "calendar" | "registry" | "create" | "success";
type CalendarMonth = { year: number; month: number };

const demoCustomers = [
  { id: "walmart", name: "Walmart" },
  { id: "target", name: "Target" },
  { id: "costco", name: "Costco" },
  { id: "amazon", name: "Amazon" },
  { id: "liverpool", name: "Liverpool" },
];

export function AuditsModule({
  initialYear,
  occurrences: local,
  onOccurrencesChange,
  session,
}: {
  initialYear?: number;
  occurrences: AuditOccurrence[];
  onOccurrencesChange: (occurrences: AuditOccurrence[]) => void;
  session: ActiveSession;
}) {
  const canCreate = canPerformModuleAction(session, "audits", "manage") || canPerformModuleAction(session, "audits", "create");
  const remote = canCreate && !isDemoSession(session);
  const admin = isAdministrator(session);
  const intake = useIntake<AuditDraft>("audits", remote);
  const [editing, setEditing] = useState<{ audit: AuditOccurrence; revision?: number; from: "registry" | "calendar" }>();
  const [notice, setNotice] = useState("");
  const [removing, setRemoving] = useState<AuditOccurrence | null>(null);
  const [captureId,setCaptureId]=useState(()=>crypto.randomUUID() as string);
  const occurrences = useMemo(()=>[
    ...intake.items.map(row=>({
      ...createAuditOccurrence(row.payload,[],"",!!row.code,new Date(row.updated_at),row.code??""),
      id:row.id, createdAt: row.registered_at ?? row.updated_at,
    })),
    ...local.filter(item=>!item.deletedAt && !intake.items.some(row=>row.id===item.id)).map(item=>item.status==="draft"?{...item,code:""}:item)
  ],[local,intake.items]);
  const [view, setView] = useState<AuditView>("calendar");
  const [yearDirty,setYearDirty] = useState(false);
  const [afterDiscard, setAfterDiscard] = useState<(() => void) | null>(null);
  function leaveYear(action: () => void) {
    if (yearDirty) setAfterDiscard(() => action);
    else action();
  }
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<AuditStatus | "all">("all");
  const [created, setCreated] = useState<AuditOccurrence | null>(null);
  const [calendarMonth, setCalendarMonth] = useState<CalendarMonth>(() => initialAuditMonth(occurrences, initialYear));
  const [selectedAudit, setSelectedAudit] = useState<AuditOccurrence | null>(null);
  const companyDirectory = useExternalCompanies();
  const customerOptions = isDemoSession(session)
    ? demoCustomers
    : companyDirectory.companies.filter((company) => company.kind === "customer" && company.active).map(({ id, name }) => ({ id, name }));
  const filtered = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("es");
    return occurrences.filter((audit) => {
      const matchesStatus = statusFilter === "all" || audit.status === statusFilter;
      const matchesText = !normalized || [audit.code, audit.title, audit.customerName, audit.organizationName, audit.responsibleName]
        .some((value) => value.toLocaleLowerCase("es").includes(normalized));
      return matchesStatus && matchesText;
    });
  }, [occurrences, query, statusFilter]);

  const beginCreate = () => leaveYear(() => {
    setNotice("");
    setEditing(undefined);
    setCaptureId(crypto.randomUUID());
    setCreated(null);
    setView("create");
  });

  function edit(audit: AuditOccurrence) {
    if (!canCreate || (audit.status !== "draft" && !admin)) return;
    leaveYear(() => {
      setEditing({ audit, revision: intake.items.find(row => row.id === audit.id)?.revision,
        from: view === "calendar" ? "calendar" : "registry" });
      setNotice("");
      setCaptureId(audit.id);
      setView("create");
    });
  }

  async function remove(audit: AuditOccurrence) {
    if (!admin || intake.busy) return;
    const registered = audit.status !== "draft";
    setRemoving(null);
    setNotice("");
    const saved = intake.items.find(row => row.id === audit.id);
    if (saved && !await intake.send(saved.id, saved.revision, registered ? "retire" : "delete", saved.payload)) return;
    onOccurrencesChange(registered && !saved
      ? local.map(row => row.id === audit.id ? {...row, deletedAt: new Date().toISOString()} : row)
      : local.filter(row => row.id !== audit.id));
    if (selectedAudit?.id === audit.id) setSelectedAudit(null);
    setNotice(registered ? `Auditoría ${audit.code} eliminada.` : "Borrador eliminado.");
  }

  const save = async (draft: AuditDraft, confirmed: boolean) => {
    const original = editing && editing.audit.status !== "draft" ? editing.audit : undefined;
    if (intake.busy || (original && (!admin || !confirmed))) return;
    // Las auditorías antiguas que solo existen en este navegador conservan su folio local.
    const persist = remote && (!original || editing?.revision !== undefined);
    const command = original ? "update" : confirmed ? "register" : "save";
    const saved = persist ? await intake.send(captureId, editing?.revision ?? 0, command, draft) : null;
    if (persist && !saved) return;
    const occurrence = {
      ...createAuditOccurrence(saved?.payload ?? draft, local, session.name, confirmed, new Date(), original?.code ?? saved?.code ?? undefined),
      id: captureId,
      ...(original && {createdAt: original.createdAt, createdBy: original.createdBy, seriesId: original.seriesId}),
    };
    const remaining = local.filter(row => row.id !== captureId);
    onOccurrencesChange(persist ? remaining : [occurrence, ...remaining]);
    if (original && editing) {
      setNotice(`Cambios guardados en ${original.code}.`);
      setStatusFilter("all");
      setQuery("");
      focusAuditInCalendar(occurrence, setCalendarMonth, setSelectedAudit);
      setView(editing.from);
      setEditing(undefined);
      return;
    }
    if (selectedAudit?.id === captureId) setSelectedAudit(occurrence);
    setCreated(occurrence);
    setView(confirmed ? "success" : "registry");
  };

  if (view === "create" && canCreate) {
    return <AuditCreateForm initial={editing?.audit} busy={intake.busy} error={intake.error} customers={customerOptions} existing={occurrences.filter(a=>a.id!==captureId)} onCancel={() => setView(editing?.from ?? "calendar")} onSave={save} session={session} />;
  }

  if (view === "success" && created) {
    return (
      <AuditSuccess
        audit={created}
        onCreateAnother={beginCreate}
        onCalendar={() => { focusAuditInCalendar(created, setCalendarMonth, setSelectedAudit); setStatusFilter("all"); setView("calendar"); }}
        onView={() => { setQuery(created.code); setStatusFilter("all"); setView("registry"); }}
      />
    );
  }

  const scheduled = occurrences.filter((audit) => audit.status === "scheduled" || audit.status === "window_open").length;
  const pending = occurrences.filter((audit) => audit.status === "pending_schedule").length;
  const drafts = occurrences.filter((audit) => audit.status === "draft").length;
  const actions = (audit: AuditOccurrence) => canCreate && (admin || audit.status === "draft") && (!remote || intake.loaded) ? (
    <div className="audit-record-actions">
      <button type="button" className="button button-secondary" disabled={intake.busy} onClick={() => edit(audit)}><Pencil size={14} />Editar</button>
      {admin && <button type="button" className="button button-danger" disabled={intake.busy} onClick={() => setRemoving(audit)}><Trash2 size={14} />Eliminar</button>}
    </div>
  ) : null;

  return (
    <div className="audit-module">
      <section className="module-heading audit-heading">
        <div>
          <p className="module-kicker">Operación · programación y control</p>
          <h2>Auditorías</h2>
          <p>Visualiza fechas confirmadas, rangos y ventanas de auditoría en el calendario.</p>
        </div>
        {canCreate ? <button className="button button-primary" type="button" onClick={beginCreate}><Plus size={17} /> Nueva auditoría</button> : null}
      </section>

      {notice && <p className="audit-rule-note" role="status">{notice}</p>}
      {intake.error && <p className="form-error" role="alert">{intake.error}</p>}
      <section className="audit-metrics" aria-label="Resumen de auditorías">
        <AuditMetric icon={<ShieldCheck size={19} />} label="Ocurrencias" value={occurrences.length-drafts} tone="blue" />
        <AuditMetric icon={<CalendarDays size={19} />} label="Programadas" value={scheduled} tone="green" />
        <AuditMetric icon={<Clock3 size={19} />} label="Por programar" value={pending} tone="amber" />
        <AuditMetric icon={<FileText size={19} />} label="Borradores" value={drafts} tone="neutral" />
      </section>

      <section className="audit-register-panel audit-workspace-panel">
        <header className="audit-register-toolbar">
          <div>
            <div className="audit-view-switch" aria-label="Vista de auditorías">
              <button aria-pressed={view === "calendar"} className={view === "calendar" ? "active" : ""} type="button" onClick={() => setView("calendar")}><CalendarDays size={15} /> Calendario</button>
              <button aria-pressed={view === "registry"} className={view === "registry" ? "active" : ""} type="button" onClick={() => leaveYear(() => setView("registry"))}><FileText size={15} /> Registro</button>
            </div>
            <p>{view === "calendar" ? "Las franjas muestran la duración real de cada ventana." : "El folio se asigna al confirmar la auditoría y se conserva al editarla."}</p>
          </div>
          <div className="audit-register-filters">
            <label className="panel-search"><Search size={16} /><input aria-label="Buscar auditoría" placeholder="Folio, nombre o entidad" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
            <select aria-label="Filtrar por estado" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as AuditStatus | "all")}>
              <option value="all">Todos los estados</option>
              {Object.entries(auditStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
        </header>
        {view === "calendar" ? (
          <AuditCalendar
            audits={filtered}
            month={calendarMonth}
            onMonthChange={month => month.year === calendarMonth.year ? setCalendarMonth(month) : leaveYear(() => setCalendarMonth(month))}
            onSelect={setSelectedAudit}
            selected={filtered.find(audit => audit.id === selectedAudit?.id) ?? null}
            actions={actions}
          />
        ) : <AuditRegistry audits={filtered} actions={actions} />}
      </section>
      {view === "calendar" && !isDemoSession(session) && calendarMonth.year >= 2020 && calendarMonth.year <= 2200 &&
        <AuditYearPanel key={calendarMonth.year} year={calendarMonth.year} audits={occurrences} session={session} onDirty={setYearDirty} />}
      {afterDiscard && <AuditConfirmation onCancel={() => setAfterDiscard(null)} onConfirm={() => {
        setAfterDiscard(null);
        setYearDirty(false);
        afterDiscard();
      }} />}
      {admin && removing && <AuditConfirmation audit={removing} onCancel={() => setRemoving(null)} onConfirm={() => remove(removing)} />}
    </div>
  );
}

function AuditConfirmation({audit, onCancel, onConfirm}: {
  audit?: AuditOccurrence; onCancel: () => void; onConfirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const registered = audit && audit.status !== "draft";
  useEffect(() => {
    const node = dialog.current;
    node?.showModal?.();
    return () => node?.close?.();
  }, []);
  return (
    <dialog ref={dialog} className="modal modal-compact audit-removal" aria-labelledby="audit-removal-title"
      aria-describedby="audit-removal-info" onCancel={onCancel}>
      <header className="modal-header">
        <h3 id="audit-removal-title">{!audit ? "¿Descartar los cambios?" : registered ? "¿Eliminar la auditoría?" : "¿Eliminar el borrador?"}</h3>
      </header>
      <div id="audit-removal-info">
        {registered && <code>{audit.code}</code>}
        {audit && <strong>{audit.title || "Borrador sin nombre"}</strong>}
        <p>{!audit ? "Los cambios sin guardar en el programa anual se perderán al salir." : registered
          ? "Se retirará del registro, el calendario y el programa anual. Se conservará el historial y el folio no se reutilizará."
          : "Se retirará este borrador del listado y del calendario."}</p>
      </div>
      <footer className="modal-footer">
        <button type="button" className="button button-secondary" onClick={onCancel}>Cancelar</button>
        <button type="button" className="button button-danger" onClick={onConfirm}>{!audit ? "Descartar cambios" : registered ? "Eliminar auditoría" : "Eliminar borrador"}</button>
      </footer>
    </dialog>
  );
}

function AuditYearPanel({ year, audits, session, onDirty }: {
  year: number; audits: AuditOccurrence[]; session: ActiveSession; onDirty: (flag:boolean) => void;
}) {
  const [program,setProgram] = useState<AuditProgram>();
  const [notice,setNotice] = useState("");
  const [busy,setBusy] = useState(false);
  const [dirty,setDirty] = useState(false);
  const canEdit = canPerformModuleAction(session,"audits","manage");
  const canExport = canPerformModuleAction(session,"audits","export") || canEdit;
  const url = "/api/audits/program?year=" + year;
  const rows = auditsForYear(audits,year);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const res = await fetch(url,{cache:"no-store",signal:controller.signal});
        const data = await res.json();
        if (!res.ok || data.year !== year) throw Error();
        if (!controller.signal.aborted) setProgram(data);
      } catch {
        if (!controller.signal.aborted) setNotice("No se pudo consultar el programa anual.");
      }
    }
    void load();
    return () => controller.abort();
  }, [url,year]);

  function change(value: AuditProgram) {
    setProgram(value);
    setDirty(true);
    onDirty(true);
    setNotice("Cambios pendientes de guardar");
  }

  async function save() {
    if (!program || busy) return;
    setBusy(true);
    setNotice("Guardando…");
    try {
      const response = await fetch(url,{method:"PUT",headers:{"Content-Type":"application/json"},
        body:JSON.stringify(program), signal:AbortSignal.timeout(30000)});
      const saved = await response.json();
      if (!response.ok || saved.year !== year || saved.revision !== program.revision + 1) {
        setNotice(saved.error || "No se pudo confirmar el guardado.");
        return;
      }
      setProgram(saved);
      setDirty(false);
      onDirty(false);
      setNotice("Programa guardado.");
    } catch {
      setNotice("No se pudo confirmar el guardado. Tus cambios siguen aquí.");
    } finally { setBusy(false); }
  }

  async function exportProgram() {
    if (!program || !canExport) return;
    try {
      const { utils, writeFile } = await import("xlsx");
      const book = auditProgramBook(utils,program,audits);
      writeFile(book,"Programa-auditorias-" + year + ".xlsx");
    } catch { setNotice("No se pudo exportar el programa."); }
  }

  const editable = canEdit && !busy;
  return <section className="audit-form-section audit-annual">
    <header>
      <div><h3>Programa de auditorías {year}</h3><p>Riesgos, oportunidades y recursos del año seleccionado.</p></div>
      {canExport && program && <div className="module-heading-actions">
        <button className="button button-secondary" type="button" disabled={dirty || busy} onClick={() => window.print()}><Printer size={15} /> Imprimir</button>
        <button className="button button-secondary" type="button" disabled={dirty || busy} onClick={() => void exportProgram()}><Download size={15} /> Exportar Excel</button>
      </div>}
    </header>
    <div className="audit-form-grid">
      {program && <>
        <div className="audit-annual-print" aria-label="Auditorías del programa">
          {rows.map(a => <p key={a.id}><strong>{a.code} · {a.title}</strong> · {auditDateLabel(a)} · {a.processIds.join(", ")} · {a.standards.join(", ")} · {a.responsibleName} {a.participantNames.join(", ")}</p>)}
        </div>
        <div className="wide audit-table-wrap"><table className="audit-table">
          <thead><tr><th>Riesgos / oportunidades</th><th>Acciones para mitigar el riesgo o aprovechar la oportunidad</th>
            {canEdit && <th aria-label="Quitar fila" />}</tr></thead>
          <tbody>{program.risks.map((row,index) => <tr key={index}>
            {(["risk","action"] as const).map(key => <td key={key}>
              {canEdit && <div className="audit-field"><textarea rows={2} disabled={busy} maxLength={10000}
                aria-label={(key === "risk" ? "Riesgo u oportunidad " : "Acción ") + (index+1)}
                value={row[key]} onChange={event => change({...program, risks:program.risks.map((r,i) =>
                  i === index ? {...r,[key]:event.target.value} : r)})} /></div>}
              <span className={canEdit ? "audit-annual-print" : ""}>{row[key]}</span>
            </td>)}
            {canEdit && <td><button className="icon-button" type="button" disabled={busy} aria-label={"Quitar fila " + (index+1)}
              onClick={() => change({...program,risks:program.risks.filter((_,i) => i !== index)})}><X size={15} /></button></td>}
          </tr>)}</tbody>
        </table></div>
        {canEdit && <div className="wide"><button type="button" className="button button-secondary"
          disabled={!editable || program.risks.length >= 200}
          onClick={() => change({...program,risks:[...program.risks,{risk:"",action:""}]})}><Plus size={15} /> Agregar fila</button></div>}
        <Field label="Recursos para lograr el cumplimiento del programa" wide>
          {canEdit && <textarea disabled={busy} rows={3} maxLength={20000} value={program.resources}
            onChange={e => change({...program,resources:e.target.value})} />}
          <span className={canEdit ? "audit-annual-print" : ""}>{program.resources}</span>
        </Field>
        {canEdit && <div><button type="button" className="button button-primary" disabled={!dirty || busy}
          onClick={() => void save()}>Guardar programa</button></div>}
      </>}
      {(notice || !program) && <small role="status">{notice || "Consultando programa…"}</small>}
    </div>
  </section>;
}

type AuditActions = (audit: AuditOccurrence) => React.ReactNode;

function AuditRegistry({ audits, actions }: { audits: AuditOccurrence[]; actions: AuditActions }) {
  return (
    <div className="audit-table-wrap">
      <table className="audit-table">
        <thead><tr><th>Auditoría</th><th>Tipo y origen</th><th>Entidad</th><th>Programación</th><th>Responsable</th><th>Estado</th></tr></thead>
        <tbody>
          {audits.map((audit) => (
            <tr key={audit.id}>
              <td><code>{audit.code}</code><strong>{audit.title || "Borrador sin nombre"}</strong><small>{audit.processIds.length} {audit.processIds.length === 1 ? "proceso" : "procesos"} · {audit.standards.join(", ") || "Sin norma"}</small></td>
              <td><strong>{audit.auditType ? auditTypeLabels[audit.auditType] : "Por definir"}</strong><small>{audit.origin ? auditOriginLabels[audit.origin] : "Origen pendiente"}</small></td>
              <td><strong>{audit.customerName || audit.organizationName || (audit.entityKind === "internal" ? "Interna" : "Por definir")}</strong><small>{audit.contactName || "Sin contacto externo"}</small></td>
              <td><strong>{auditDateLabel(audit)}</strong><small>{audit.scheduleType === "window" ? "Ventana de auditoría" : audit.scheduleType === "periodic" ? "Auditoría periódica" : audit.scheduleType === "pending" ? "Fecha pendiente" : "Fecha confirmada"}</small></td>
              <td><strong>{audit.responsibleName || "Por asignar"}</strong><small>{audit.participantNames.join(" · ") || "Sin participantes"}</small></td>
              <td><span className={`audit-status audit-status-${audit.status}`}>{auditStatusLabels[audit.status]}</span>{actions(audit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!audits.length ? <div className="audit-empty"><Search size={22} /><strong>No encontramos auditorías</strong><span>Prueba con otro término o estado.</span></div> : null}
    </div>
  );
}

function AuditCalendar({
  audits,
  month,
  onMonthChange,
  onSelect,
  selected,
  actions,
}: {
  audits: AuditOccurrence[];
  month: CalendarMonth;
  onMonthChange: (month: CalendarMonth) => void;
  onSelect: (audit: AuditOccurrence | null) => void;
  selected: AuditOccurrence | null;
  actions: AuditActions;
}) {
  const cells = getCalendarCells(month.year, month.month);
  const windows = audits.filter((audit) => audit.scheduleType === "window" && audit.windowStart && audit.windowEnd);
  const pending = audits.filter((audit) => audit.scheduleType === "pending");
  const rawMonthTitle = new Intl.DateTimeFormat("es-MX", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(month.year, month.month, 1)));
  const monthTitle = rawMonthTitle.charAt(0).toLocaleUpperCase("es") + rawMonthTitle.slice(1);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="audit-calendar-layout">
      <div className="audit-calendar-main">
        <header className="audit-calendar-header">
          <div><span><CalendarRange size={19} /></span><div><small>Programación general</small><h3>{monthTitle}</h3></div></div>
          <div className="audit-calendar-navigation">
            <button aria-label="Mes anterior" className="icon-button" title="Mes anterior" type="button" onClick={() => onMonthChange(shiftCalendarMonth(month, -1))}><ChevronLeft size={18} /></button>
            <button type="button" onClick={() => onMonthChange(todayCalendarMonth())}>Hoy</button>
            <button aria-label="Mes siguiente" className="icon-button" title="Mes siguiente" type="button" onClick={() => onMonthChange(shiftCalendarMonth(month, 1))}><ChevronRight size={18} /></button>
          </div>
        </header>
        <div className="audit-calendar-legend" aria-label="Leyenda del calendario">
          <span><i className="window" /> Ventana de auditoría</span>
          <span><i className="periodic" /> Auditoría periódica</span>
          <span><i className="exact" /> Fecha exacta</span>
        </div>
        <div className="audit-calendar-weekdays" aria-hidden="true">{["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].map((day) => <span key={day}>{day}</span>)}</div>
        <div className="audit-calendar-grid">
          {cells.map((cell, index) => {
            if (!cell) return <div className="audit-calendar-day is-empty" key={`empty-${index}`} />;
            const dayAudits = audits.filter((audit) => {
              if (audit.scheduleType === "window" || audit.scheduleType === "pending") return false;
              if (audit.scheduleType === "periodic") return cell.day === 1 && auditOccursInPeriod(audit, cell.iso.slice(0, 7));
              return auditOccupiesDate(audit, cell.iso);
            });
            const dayWindows = windows.filter((audit) => auditOccupiesDate(audit, cell.iso));
            return (
              <div className={`audit-calendar-day${cell.iso === today ? " is-today" : ""}${dayWindows.length ? " has-window" : ""}`} key={cell.iso}>
                <time dateTime={cell.iso}>{cell.day}</time>
                <div className="audit-calendar-day-content">
                  {dayWindows.slice(0, 2).map((audit) => {
                    const [start, end] = auditScheduleBounds(audit);
                    const showLabel = cell.iso === start || cell.day === 1;
                    return (
                      <button
                        aria-label={`${audit.code}, ventana ${auditDateLabel(audit)}`}
                        className={`audit-calendar-window${cell.iso === start ? " starts" : ""}${cell.iso === end ? " ends" : ""}${selected?.id === audit.id ? " selected" : ""}`}
                        key={audit.id}
                        title={`${audit.code} · ${audit.title}`}
                        type="button"
                        onClick={() => onSelect(audit)}
                      >
                        {showLabel ? <span>{audit.code} · {audit.title}</span> : <span aria-hidden="true">&nbsp;</span>}
                      </button>
                    );
                  })}
                  {dayAudits.slice(0, 2).map((audit) => (
                    <button className={`audit-calendar-event event-${audit.scheduleType}${selected?.id === audit.id ? " selected" : ""}`} key={audit.id} title={`${audit.code} · ${audit.title}`} type="button" onClick={() => onSelect(audit)}>
                      <strong>{audit.code}</strong><span>{audit.title}</span>
                    </button>
                  ))}
                  {dayWindows.length + dayAudits.length > 2 ? <small className="audit-calendar-more">+{dayWindows.length + dayAudits.length - 2}</small> : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <aside className="audit-calendar-sidebar">
        <section className="audit-window-list">
          <header><span><CalendarRange size={17} /></span><div><small>Periodos flexibles</small><h3>Ventanas de auditoría</h3></div><strong>{windows.length}</strong></header>
          <div>
            {windows.map((audit) => (
              <button className={selected?.id === audit.id ? "selected" : ""} key={audit.id} type="button" onClick={() => focusAuditInCalendar(audit, onMonthChange, onSelect)}>
                <span className="audit-window-color" />
                <span><code>{audit.code}</code><strong>{audit.title}</strong><small>{auditDateLabel(audit)}</small></span>
                <ChevronRight size={15} />
              </button>
            ))}
            {!windows.length ? <p className="audit-calendar-sidebar-empty">No hay ventanas con estos filtros.</p> : null}
          </div>
        </section>

        {selected ? <AuditCalendarDetail audit={selected} actions={actions} onClose={() => onSelect(null)} /> : null}

        {pending.length ? <section className="audit-calendar-pending"><header><Clock3 size={16} /><strong>Por programar</strong><span>{pending.length}</span></header>{pending.slice(0, 4).map((audit) => <button key={audit.id} type="button" onClick={() => onSelect(audit)}><code>{audit.code}</code><span>{audit.title || "Borrador sin nombre"}</span></button>)}</section> : null}
      </aside>
    </div>
  );
}

function AuditCalendarDetail({ audit, actions, onClose }: { audit: AuditOccurrence; actions: AuditActions; onClose: () => void }) {
  return (
    <section className="audit-calendar-detail">
      <header><span>Detalle seleccionado</span><button aria-label="Cerrar detalle" title="Cerrar" type="button" onClick={onClose}><X size={15} /></button></header>
      <code>{audit.code}</code>
      <h4>{audit.title || "Borrador sin nombre"}</h4>
      <p>{auditDateLabel(audit)}</p>
      <dl>
        <div><dt>Entidad</dt><dd>{audit.customerName || audit.organizationName || (audit.entityKind === "internal" ? "Interna" : "Por definir")}</dd></div>
        <div><dt>Responsable</dt><dd>{audit.responsibleName || "Por asignar"}</dd></div>
        {!!audit.participantNames.length && <div><dt>Participantes</dt><dd>{audit.participantNames.join(" · ")}</dd></div>}
        <div><dt>Procesos</dt><dd>{audit.processIds.join(", ")}</dd></div>
      </dl>
      <span className={`audit-status audit-status-${audit.status}`}>{auditStatusLabels[audit.status]}</span>
      {actions(audit)}
    </section>
  );
}

function initialAuditMonth(audits: AuditOccurrence[], year?: number): CalendarMonth {
  const today = new Date().toISOString().slice(0, 10);
  const starts = audits.map((audit) => auditScheduleBounds(audit)[0]).filter(date => date && (!year || date.slice(0, 4) === String(year))).sort();
  if (year && !starts.length) return { year, month: year === new Date().getFullYear() ? new Date().getMonth() : 0 };
  const start = starts.find((date) => date >= today.slice(0, 8) + "01") ?? starts.at(-1);
  return start ? calendarMonthFromIso(start) : todayCalendarMonth();
}

function focusAuditInCalendar(audit: AuditOccurrence, setMonth: (month: CalendarMonth) => void, select: (audit: AuditOccurrence | null) => void) {
  const [start] = auditScheduleBounds(audit);
  if (start) setMonth(calendarMonthFromIso(start));
  select(audit);
}

function calendarMonthFromIso(date: string): CalendarMonth {
  const [year, month] = date.split("-").map(Number);
  return { year, month: month - 1 };
}

function todayCalendarMonth(): CalendarMonth {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() };
}

function shiftCalendarMonth(value: CalendarMonth, offset: number): CalendarMonth {
  const date = new Date(Date.UTC(value.year, value.month + offset, 1));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() };
}

function getCalendarCells(year: number, month: number) {
  const firstWeekday = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
  const totalDays = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Array.from({ length: 42 }, (_, index) => {
    const day = index - firstWeekday + 1;
    if (day < 1 || day > totalDays) return null;
    return { day, iso: `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}` };
  });
}

type AuditDirectory = {
  users: AuditAccount[];
  processes: Array<{ id: string; name: string; level: string; parentId?: string }>;
};

function AuditPersonFields({ label, person, accounts, error, onChange, onRemove }: {
  label: string;
  person: AuditPerson;
  accounts: AuditAccount[];
  error?: string;
  onChange: (person: AuditPerson) => void;
  onRemove?: () => void;
}) {
  const manual = person.mode === "manual";
  const account = accounts.find(a => a.id === person.userId);
  const stale = !manual && !!person.userId && (!account || account.position !== person.position ||
    account.name !== person.name || account.organization !== person.organization);
  return <fieldset className="wide audit-person">
    <legend className="audit-label">{label}</legend>
    <div className="audit-pill-options">
      <button type="button" aria-pressed={!manual} className={!manual ? "selected" : ""}
        onClick={() => { if (manual) onChange({...auditPerson(), role:person.role}); }}>Usuario existente</button>
      <button type="button" aria-pressed={manual} className={manual ? "selected" : ""}
        onClick={() => { if (!manual) onChange({...auditPerson(),mode:"manual",role:person.role}); }}>Captura libre</button>
      {onRemove && <button type="button" aria-label={"Quitar " + label} onClick={onRemove}><X size={14} /> Quitar</button>}
    </div>
    <div className="audit-form-grid">
      {manual ? <Field label="Nombre completo *"><input maxLength={500} value={person.name}
        onChange={e => onChange({...person,name:e.target.value})} /></Field>
        : <Field label="Usuario *"><select value={stale ? "" : person.userId} onChange={e => {
          const chosen = accounts.find(a => a.id === e.target.value);
          onChange({...auditPerson(chosen),role:person.role});
        }}>
          <option value="">{stale ? person.name + " · revisar selección" : "Seleccionar usuario"}</option>
          {accounts.map(user => <option key={user.id} value={user.id}>{user.name}{user.position && " · " + user.position}</option>)}
        </select>{person.name && <small>{person.name}</small>}</Field>}
      <Field label="Puesto o cargo"><input maxLength={500} value={person.position} readOnly={!manual}
        onChange={e => onChange({...person,position:e.target.value})} /></Field>
      <Field label="Responsabilidad o función"><input maxLength={500} value={person.role}
        onChange={e => onChange({...person,role:e.target.value})} /></Field>
      <Field label="Organización"><input maxLength={500} value={person.organization} readOnly={!manual}
        onChange={e => onChange({...person,organization:e.target.value})} /></Field>
      <Field label="Correo electrónico (opcional)"><input type="email" maxLength={254} value={person.email}
        onChange={e => onChange({...person,email:e.target.value})} /></Field>
    </div>
    {error && <FieldError text={error} />}
  </fieldset>;
}

function AuditCreateForm({
  initial,busy,error,
  customers,
  existing,
  onCancel,
  onSave,
  session,
}: {
  customers: Array<{ id: string; name: string }>;
  initial?:AuditOccurrence;busy:boolean;error:string;
  existing: AuditOccurrence[];
  onCancel: () => void;
  onSave: (draft: AuditDraft, confirmed: boolean) => void;
  session: ActiveSession;
}) {
  const registered = initial && initial.status !== "draft" ? initial : undefined;
  const [draft, setDraft] = useState<AuditDraft>(() => initial
    ? { ...initial, auditType: registered ? initial.auditType : auditTypeForEntry(initial.auditType) }
    : emptyAuditDraft());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [duplicates, setDuplicates] = useState<AuditOccurrence[]>([]);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [activeSection, setActiveSection] = useState("identity");
  const demo = isDemoSession(session);
  const directory = useLiveDirectory<AuditDirectory>(demo ? "" : "/api/audits/program?directory=1", {
    users: demo ? [{ id:session.userId, name:session.name, position:session.position, organization:session.company }] : [],
    processes: demo ? processCatalog : [],
  });
  const { users, processes } = directory.data;
  const { responsible, participants } = auditTeam(draft);
  const changeTeam = (person: AuditPerson, team: AuditPerson[]) => {
    setDraft(withAuditTeam(draft,person,team));
    setErrors(current => Object.fromEntries(Object.entries(current).filter(([key]) =>
      key !== "responsibleUserId" && !key.startsWith("participant"))));
  };

  const update = <K extends keyof AuditDraft>(key: K, value: AuditDraft[K]) => {
    const next = normalizeAuditRules({ ...draft, [key]: value });
    setDraft(next);
    if (errors[key]) setErrors((current) => { const copy = { ...current }; delete copy[key]; return copy; });
  };

  const toggle = (key: "processIds" | "standards", value: string) => {
    const current = draft[key];
    update(key, current.includes(value) ? current.filter(item => item !== value) : [...current, value]);
  };

  const saveDraft = () => {
    const validation = validateTeam(draft, false, users);
    setErrors(validation);
    if (!Object.keys(validation).length) onSave(draft,false);
  };
  const confirm = (ignoreDuplicates = false) => {
    const normalized = normalizeAuditRules(draft);
    const validation = {...validateAuditDraft(normalized,true,!!registered), ...validateTeam(normalized,true,users)};
    setDraft(normalized);
    setErrors(validation);
    if (Object.keys(validation).length) {
      document.querySelector(".audit-form-error")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const matches = findPossibleDuplicates(normalized, existing);
    if (matches.length && !ignoreDuplicates) {
      setDuplicates(matches);
      setShowDuplicates(true);
      return;
    }
    setShowDuplicates(false);
    onSave(normalized, true);
  };

  const addFiles = (files: FileList | null) => {
    if (!files) return;
    const attachments = [...draft.attachments, ...Array.from(files).map((file) => ({
      id: crypto.randomUUID(),
      name: file.name,
      type: file.type || "application/octet-stream",
      size: file.size,
      uploadedAt: new Date().toISOString(),
      uploadedBy: session.name,
      version: "1",
    }))];
    update("attachments", attachments);
  };

  const steps = [
    ["identity", "01", "Tipo y origen"],
    ["entity", "02", "Entidad relacionada"],
    ["scope", "03", "Alcance y normas"],
    ["schedule", "04", "Programación"],
    ["team", "05", "Responsables"],
    ["documents", "06", "Documentación"],
  ];

  return (
    <div className="audit-create-page">
      <section className="audit-create-heading">
        <button className="icon-button" type="button" title="Volver" disabled={busy} onClick={onCancel}><ArrowLeft size={19} /></button>
        <div><p className="module-kicker">{registered?.code ?? (initial ? "Borrador" : "Programación y control")}</p>
          <h2>{registered ? "Editar auditoría" : initial ? "Editar borrador" : "Nueva auditoría"}</h2>
          <p>{registered ? "Los cambios conservarán el folio y la fecha de registro." : "Los campos con * son obligatorios al confirmar."}</p>
        </div>
        {registered ? <span className={`audit-status audit-status-${registered.status}`}>{auditStatusLabels[registered.status]}</span>
          : <span className="audit-draft-indicator"><span /> {initial ? "Borrador" : "Borrador sin guardar"}</span>}
      </section>

      <div className="audit-create-layout">
        <aside className="audit-stepper" aria-label="Secciones del formulario">
          {steps.map(([id, number, label]) => (
            <a className={activeSection === id ? "active" : ""} href={`#audit-${id}`} key={id} onClick={() => setActiveSection(id)}><span>{number}</span><strong>{label}</strong><ChevronRight size={15} /></a>
          ))}
          <div className="audit-stepper-note"><History size={17} /><span><strong>Histórico protegido</strong><small>{registered ? "Solo se actualizará esta auditoría." : "Esta alta nunca sobrescribe ocurrencias anteriores."}</small></span></div>
        </aside>

        <div className="audit-form-stack">
          {Object.keys(errors).length ? <div className="audit-form-error"><AlertTriangle size={18} /><div><strong>Falta información para guardar la auditoría</strong><span>Revisa los campos marcados en rojo.{!registered && " Puedes guardarla como borrador si aún no tienes los datos."}</span></div></div> : null}

          <AuditSection id="identity" number="01" title="Tipo, origen e información general" subtitle="Define qué auditoría es y cómo nace la ocurrencia.">
            <div className="audit-field wide"><span className="audit-label">Tipo de auditoría *</span><div className="audit-card-options audit-type-options three">
              {auditTypeOptions.map(([value, label]) => <ChoiceCard key={value} checked={auditTypeForEntry(draft.auditType) === value} label={label} onClick={() => update("auditType", value)} />)}
            </div>
              {draft.auditType && !isCurrentAuditType(auditTypeForEntry(draft.auditType)) && (
                <p className="audit-rule-note">{registered
                  ? `Se conservará «${auditTypeLabels[draft.auditType]}» si no eliges otro tipo.`
                  : `El tipo «${auditTypeLabels[draft.auditType]}» ya no está disponible. Elige otro antes de confirmar.`}</p>
              )}
              {errors.auditType ? <FieldError text={errors.auditType} /> : null}
            </div>
            <div className="audit-field wide"><span className="audit-label">¿Cómo se genera esta auditoría? *</span><div className="audit-card-options three">
              <ChoiceCard checked={draft.origin === "annual_plan"} label="Plan anual" description="Auditorías internas y de proceso" onClick={() => update("origin", "annual_plan")} />
              <ChoiceCard checked={draft.origin === "recurrence"} label="Programación / recurrencia" description="Seguimiento o revisión conocida" onClick={() => update("origin", "recurrence")} />
              <ChoiceCard checked={draft.origin === "notice"} disabled={draft.auditType === "customer"} label="Por aviso" description="Solo existe cuando un tercero avisa" onClick={() => update("origin", "notice")} />
            </div>{draft.auditType === "customer" ? <p className="audit-rule-note"><ShieldCheck size={15} /> Las auditorías de cliente siempre son por aviso y no generan recurrencia automática.</p> : null}{errors.origin ? <FieldError text={errors.origin} /> : null}</div>
            <Field label="Nombre de auditoría *" error={errors.title} wide><input value={draft.title} onChange={(event) => update("title", event.target.value)} placeholder="Ej. Auditoría Walmart FCCA 2026" /></Field>
            <Field label="Descripción" wide><textarea rows={3} value={draft.description} onChange={(event) => update("description", event.target.value)} placeholder="Contexto y propósito de la auditoría" /></Field>
          </AuditSection>

          <AuditSection id="entity" number="02" title="Entidad relacionada" subtitle="Identifica quién realiza o solicita la auditoría.">
            <div className="audit-field wide"><span className="audit-label">¿Quién realiza o solicita la auditoría? *</span><div className="audit-pill-options">
              {(["customer", "certifier", "auditor", "internal", "authority", "other"] as const).map((value) => {
                const labels = { customer: "Cliente", certifier: "Organismo certificador", auditor: "Organismo auditor", internal: "Interna", authority: "Autoridad", other: "Otro" };
                return <button className={draft.entityKind === value ? "selected" : ""} disabled={draft.auditType === "customer" && value !== "customer"} key={value} type="button" onClick={() => update("entityKind", value)}><span>{draft.entityKind === value ? <Check size={13} /> : null}</span>{labels[value]}</button>;
              })}
            </div>{errors.entityKind ? <FieldError text={errors.entityKind} /> : null}</div>
            {draft.entityKind === "customer" ? <>
              <Field label="Cliente *" error={errors.customerId}><select value={draft.customerId} onChange={(event) => { const customer = customers.find((item) => item.id === event.target.value); setDraft({ ...draft, customerId: event.target.value, customerName: customer?.name ?? "" }); }}><option value="">Seleccionar cliente</option>{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></Field>
              <Field label="Fecha de aviso *" error={errors.noticeDate}><input type="date" value={draft.noticeDate} onChange={(event) => update("noticeDate", event.target.value)} /></Field>
              <Field label="Medio de aviso"><select value={draft.noticeMedium} onChange={(event) => update("noticeMedium", event.target.value)}><option value="">Seleccionar</option>{["Correo electrónico", "Portal del cliente", "Carta", "Llamada", "Reunión", "Otro"].map((option) => <option key={option}>{option}</option>)}</select></Field>
            </> : draft.entityKind && draft.entityKind !== "internal" ? <>
              <Field label="Nombre del organismo"><input value={draft.organizationName} onChange={(event) => update("organizationName", event.target.value)} placeholder="Ej. SGS, Intertek" /></Field>
              <Field label="Auditor asignado"><input value={draft.externalAuditor} onChange={(event) => update("externalAuditor", event.target.value)} placeholder="Opcional al crear" /></Field>
            </> : null}
            {draft.entityKind && draft.entityKind !== "internal" ? <>
              <Field label="Nombre del contacto"><input value={draft.contactName} onChange={(event) => update("contactName", event.target.value)} /></Field>
              <Field label="Cargo"><input value={draft.contactRole} onChange={(event) => update("contactRole", event.target.value)} /></Field>
              <Field label="Correo"><input type="email" value={draft.contactEmail} onChange={(event) => update("contactEmail", event.target.value)} /></Field>
              <Field label="Teléfono"><input value={draft.contactPhone} onChange={(event) => update("contactPhone", event.target.value)} /></Field>
            </> : null}
          </AuditSection>

          <AuditSection id="scope" number="03" title="Alcance, procesos y requisitos" subtitle="Relaciona la ocurrencia con el mapa de procesos y el marco aplicable.">
            <Field label="Alcance de auditoría *" error={errors.scope} wide><textarea rows={4} value={draft.scope} onChange={(event) => update("scope", event.target.value)} placeholder="Describe sedes, procesos, productos y límites de la revisión" /></Field>
            <div className="audit-field wide"><span className="audit-label">Procesos involucrados *</span><div className="audit-check-grid">
              {processes.map(process => <CheckboxChip key={process.id} checked={draft.processIds.includes(process.id)}
                label={process.id + " · " + process.name + (process.parentId ? " (" + process.parentId + ")" : "")}
                onClick={() => toggle("processIds",process.id)} />)}
              {!directory.pending && draft.processIds.filter(id => !processes.some(p => p.id === id)).map(id =>
                <CheckboxChip key={id} checked label={id + " · asociado previamente"} onClick={() => toggle("processIds",id)} />)}
              {directory.pending && <span>Consultando procesos…</span>}
              {directory.error && <p className="form-error" role="alert">{directory.error}</p>}
            </div>{errors.processIds ? <FieldError text={errors.processIds} /> : null}</div>
            <div className="audit-field wide"><span className="audit-label">Norma, estándar o requisito *</span><div className="audit-check-grid standards">
              {auditStandardOptions.map((standard) => <CheckboxChip key={standard} checked={draft.standards.includes(standard)} label={standard} onClick={() => toggle("standards", standard)} />)}
            </div>{errors.standards ? <FieldError text={errors.standards} /> : null}</div>
          </AuditSection>

          <AuditSection id="schedule" number="04" title="Programación y recurrencia" subtitle="Selecciona una fecha exacta, define una periodicidad, abre una ventana o deja la fecha pendiente.">
            <div className="audit-field wide"><span className="audit-label">Tipo de programación *</span><div className="audit-card-options four">
              <ChoiceCard checked={draft.scheduleType === "exact"} label="Fecha exacta" description="Un día confirmado" onClick={() => update("scheduleType", "exact")} />
              <ChoiceCard checked={draft.scheduleType === "periodic"} disabled={draft.origin === "notice"} label="Auditoría periódica" description="Repetición por periodos" onClick={() => update("scheduleType", "periodic")} />
              <ChoiceCard checked={draft.scheduleType === "window"} label="Ventana de auditoría" description="Intervalo flexible" onClick={() => update("scheduleType", "window")} />
              <ChoiceCard checked={draft.scheduleType === "pending"} label="Fecha por confirmar" description="Programación posterior" onClick={() => update("scheduleType", "pending")} />
            </div></div>
            {draft.scheduleType === "exact" ? <>
              <Field label="Fecha *" error={errors.startDate}><input type="date" value={draft.startDate} onChange={(event) => update("startDate", event.target.value)} /></Field>
              <Field label="Hora de inicio"><input type="time" value={draft.startTime} onChange={(event) => update("startTime", event.target.value)} /></Field>
              <Field label="Hora de término"><input type="time" value={draft.endTime} onChange={(event) => update("endTime", event.target.value)} /></Field>
            </> : null}
            {draft.scheduleType === "periodic" ? <div className="audit-periodic-builder wide">
              <header><CalendarRange size={19} /><div><strong>Patrón de periodicidad</strong><span>Configura la serie por meses y años, sin depender de días de la semana.</span></div></header>
              <div className="audit-period-options" aria-label="Frecuencia de la auditoría">
                {auditPeriodOptions.map(([value, label, months]) => <button className={draft.periodicFrequency === value ? "selected" : ""} key={value} type="button" onClick={() => setDraft(normalizeAuditRules({ ...draft, periodicFrequency: value, periodicIntervalMonths: months || draft.periodicIntervalMonths, recurrence: "yes" }))}><span>{draft.periodicFrequency === value ? <Check size={12} /> : null}</span><strong>{label}</strong>{months ? <small>Cada {months} {months === 1 ? "mes" : "meses"}</small> : <small>Define el intervalo</small>}</button>)}
              </div>
              <div className="audit-periodic-fields">
                <Field label="Periodo inicial (mes y año) *" error={errors.periodicStart}><input type="month" value={draft.periodicStart} onChange={(event) => update("periodicStart", event.target.value)} /></Field>
                {draft.periodicFrequency === "custom" ? <Field label="Repetir cada (meses) *" error={errors.periodicIntervalMonths}><input max="60" min="1" type="number" value={draft.periodicIntervalMonths} onChange={(event) => update("periodicIntervalMonths", Number(event.target.value))} /></Field> : <div className="audit-periodic-readonly"><span>Intervalo</span><strong>{auditPeriodOptions.find(([value]) => value === draft.periodicFrequency)?.[1]}</strong></div>}
              </div>
              <div className="audit-period-end">
                <span className="audit-label">Finalización de la serie</span>
                <div className="audit-pill-options">
                  {([['none', 'Sin fecha de finalización'], ['until', 'Finalizar en un periodo'], ['count', 'Finalizar después de']] as const).map(([value, label]) => <button className={draft.periodicEndMode === value ? "selected" : ""} key={value} type="button" onClick={() => update("periodicEndMode", value)}><span>{draft.periodicEndMode === value ? <Check size={13} /> : null}</span>{label}</button>)}
                </div>
              </div>
              {draft.periodicEndMode === "until" ? <Field label="Periodo final (mes y año) *" error={errors.periodicUntil}><input type="month" value={draft.periodicUntil} onChange={(event) => update("periodicUntil", event.target.value)} /></Field> : null}
              {draft.periodicEndMode === "count" ? <Field label="Número de periodos *" error={errors.periodicCount}><input max="120" min="2" type="number" value={draft.periodicCount} onChange={(event) => update("periodicCount", Number(event.target.value))} /></Field> : null}
              <p className="audit-periodic-summary"><CalendarDays size={16} /><span><strong>Vista previa</strong>{auditPeriodicLabel(draft)}</span></p>
            </div> : null}
            {draft.scheduleType === "window" ? <>
              <Field label="Inicio de ventana *" error={errors.windowStart}><input type="date" value={draft.windowStart} onChange={(event) => update("windowStart", event.target.value)} /></Field>
              <Field label="Fin de ventana *" error={errors.windowEnd}><input type="date" value={draft.windowEnd} onChange={(event) => update("windowEnd", event.target.value)} /></Field>
            </> : null}
            {draft.scheduleType === "pending" ? <div className="audit-pending-banner wide"><Clock3 size={19} /><div><strong>La auditoría quedará pendiente de programación</strong><span>Podrás asignar la fecha posteriormente sin perder el registro.</span></div></div> : null}
            {draft.scheduleType !== "periodic" ? <div className="audit-field wide"><span className="audit-label">¿Tendrá una próxima revisión programable?</span><div className="audit-pill-options">
              {[['yes', 'Sí'], ['no', 'No'], ['after_result', 'Se definirá después del resultado']].map(([value, label]) => <button className={draft.recurrence === value ? "selected" : ""} disabled={draft.origin === "notice"} key={value} type="button" onClick={() => update("recurrence", value as AuditDraft["recurrence"])}><span>{draft.recurrence === value ? <Check size={13} /> : null}</span>{label}</button>)}
            </div>{draft.origin === "notice" ? <p className="audit-rule-note"><ShieldCheck size={15} /> La recurrencia automática está desactivada para auditorías por aviso.</p> : null}</div> : null}
          </AuditSection>

          <AuditSection id="team" number="05" title="Responsable y participantes" subtitle="La captura libre no crea cuentas ni envía notificaciones.">
            <AuditPersonFields label="Responsable de auditoría *" person={responsible} accounts={users}
              error={errors.responsibleUserId} onChange={person => changeTeam(person,participants)} />
            {participants.map((person,index) => <AuditPersonFields key={index} label={"Participante " + (index + 1)}
              person={person} accounts={users} error={errors["participant"+index]}
              onChange={value => changeTeam(responsible,participants.map((p,i) => i === index ? value : p))}
              onRemove={() => changeTeam(responsible,participants.filter((_,i) => i !== index))} />)}
            <div className="wide">
              <button className="button button-secondary" type="button" disabled={participants.length >= 200}
                onClick={() => changeTeam(responsible,[...participants,auditPerson()])}>
                <Plus size={15} /> Agregar participante
              </button>
            </div>
          </AuditSection>

          <AuditSection id="documents" number="06" title="Documentación inicial" subtitle="Adjunta cartas, correos, agendas, protocolos o requisitos disponibles.">
            {isAdministrator(session) ? <label className="audit-dropzone wide"><Paperclip size={25} /><strong>Seleccionar documentos</strong><span>PDF, imágenes y archivos de oficina. Los documentos no son obligatorios para confirmar.</span><input multiple type="file" onChange={(event) => addFiles(event.target.files)} /></label> : <div className="audit-pending-banner wide"><ShieldCheck size={19} /><div><strong>Documentación en modo consulta</strong><span>Solo el administrador puede cargar, editar o eliminar archivos.</span></div></div>}
            {draft.attachments.length ? <div className="audit-attachment-list wide">{draft.attachments.map((attachment) => <div key={attachment.id}><FileText size={17} /><span><strong>{attachment.name}</strong><small>{formatFileSize(attachment.size)} · Versión {attachment.version}</small></span><button className="icon-button" type="button" title="Quitar archivo" onClick={() => update("attachments", draft.attachments.filter((item) => item.id !== attachment.id))}><X size={15} /></button></div>)}</div> : null}
          </AuditSection>

          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="audit-form-footer">
            <button className="button button-secondary" type="button" disabled={busy} onClick={onCancel}>Cancelar</button>
            <div>
              {!registered && <button className="button button-secondary" type="button" disabled={busy} onClick={saveDraft}>Guardar borrador</button>}
              <button className="button button-primary" type="button" disabled={busy || directory.pending || !!directory.error} onClick={() => confirm()}><ShieldCheck size={17} /> {registered ? "Guardar cambios" : "Crear auditoría"}</button>
            </div>
          </div>
        </div>
      </div>

      {showDuplicates ? <DuplicateDialog editing={!!registered} duplicates={duplicates} onCancel={() => setShowDuplicates(false)} onCreate={() => confirm(true)} onView={() => { setShowDuplicates(false); onCancel(); }} /> : null}
    </div>
  );
}

function AuditSuccess({ audit, onCalendar, onCreateAnother, onView }: { audit: AuditOccurrence; onCalendar: () => void; onCreateAnother: () => void; onView: () => void }) {
  return (
    <section className="audit-success-page">
      <div className="audit-success-mark"><Check size={34} /></div>
      <p className="module-kicker">Ocurrencia creada</p>
      <h2>Auditoría creada correctamente</h2>
      <code>{audit.code}</code>
      <div className="audit-success-summary">
        <div><small>Nombre</small><strong>{audit.title}</strong></div>
        <div><small>Entidad</small><strong>{audit.customerName || audit.organizationName || "Interna"}</strong></div>
        <div><small>Tipo</small><strong>{auditTypeLabels[audit.auditType as keyof typeof auditTypeLabels]}</strong></div>
        <div><small>Fecha</small><strong>{auditDateLabel(audit)}</strong></div>
        <div><small>Responsable</small><strong>{audit.responsibleName}</strong></div>
        <div><small>Estatus</small><span className={`audit-status audit-status-${audit.status}`}>{auditStatusLabels[audit.status]}</span></div>
      </div>
      <p className="audit-success-note"><History size={16} /> La ocurrencia quedó vinculada a la serie <strong>{audit.seriesId}</strong> y su trazabilidad inició con el usuario creador.</p>
      <div className="audit-success-actions"><button className="button button-primary" type="button" onClick={onView}>Ver auditoría</button><button className="button button-secondary" type="button" onClick={onCalendar}><CalendarDays size={16} /> Ir al calendario</button><button className="button button-secondary" type="button" onClick={onCreateAnother}>Crear otra</button></div>
    </section>
  );
}

function DuplicateDialog({ editing, duplicates, onCancel, onCreate, onView }: { editing: boolean; duplicates: AuditOccurrence[]; onCancel: () => void; onCreate: () => void; onView: () => void }) {
  return <div className="modal-backdrop" role="presentation"><div className="modal audit-duplicate-modal" role="dialog" aria-modal="true" aria-labelledby="duplicate-title"><div className="audit-duplicate-icon"><AlertTriangle size={25} /></div><h3 id="duplicate-title">Existe una auditoría similar registrada</h3><p>Coincide la entidad, tipo, norma y periodo. Revisa el registro antes de crear una nueva ocurrencia.</p><div className="audit-duplicate-list">{duplicates.map((audit) => <div key={audit.id}><span><code>{audit.code}</code><strong>{audit.title}</strong></span><small>{auditDateLabel(audit)}</small></div>)}</div><div className="modal-footer"><button className="button button-secondary" type="button" onClick={onCancel}>Cancelar</button><button className="button button-secondary" type="button" onClick={onView}>Ver auditoría</button><button className="button button-primary" type="button" onClick={onCreate}>{editing ? "Guardar de todos modos" : "Crear de todos modos"}</button></div></div></div>;
}

function AuditSection({ id, number, title, subtitle, children }: { id: string; number: string; title: string; subtitle: string; children: React.ReactNode }) {
  return <section className="audit-form-section" id={`audit-${id}`}><header><span>{number}</span><div><h3>{title}</h3><p>{subtitle}</p></div></header><div className="audit-form-grid">{children}</div></section>;
}

function Field({ label, error, wide, children }: { label: string; error?: string; wide?: boolean; children: React.ReactNode }) {
  return <label className={`audit-field${wide ? " wide" : ""}${error ? " invalid" : ""}`}><span className="audit-label">{label}</span>{children}{error ? <FieldError text={error} /> : null}</label>;
}

function FieldError({ text }: { text: string }) { return <small className="field-error">{text}</small>; }

function ChoiceCard({ checked, disabled, label, description, onClick }: { checked: boolean; disabled?: boolean; label: string; description?: string; onClick: () => void }) {
  return <button aria-pressed={checked} className={checked ? "selected" : ""} disabled={disabled} type="button" onClick={onClick}><span className="choice-radio">{checked ? <span /> : null}</span><span><strong>{label}</strong>{description ? <small>{description}</small> : null}</span></button>;
}

function CheckboxChip({ checked, label, onClick }: { checked: boolean; label: string; onClick: () => void }) {
  return <button className={checked ? "selected" : ""} type="button" onClick={onClick}><span>{checked ? <Check size={12} /> : null}</span>{label}</button>;
}

function AuditMetric({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: number; tone: string }) {
  return <div className={`audit-metric audit-metric-${tone}`}><span>{icon}</span><div><strong>{value}</strong><small>{label}</small></div></div>;
}

function formatFileSize(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
