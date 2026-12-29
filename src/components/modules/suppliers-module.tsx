"use client";

import { SupplierRncpDossier } from "./supplier-rncp-dossier";
import { canPerformRncp } from "@/lib/rncp/permissions";

import {
  AlertTriangle,
  Building2,
  ChartNoAxesCombined,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Download,
  Eye,
  FileImage,
  FileSpreadsheet,
  FileText,
  Link2,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import { FormEvent, useMemo, useState, useRef, useEffect, useSyncExternalStore } from "react";

import { useExternalCompanies } from "@/hooks/use-external-companies";
import { useRncpInitialPhotos } from "@/hooks/use-rncp-initial-photos";
import { RncpInitialPhotos } from "./rncp-initial-photos";
import { RncpGeneratedPreview } from "./rncp-generated-preview";
import { buildRncpPdf, photoForPdf, loadRncpLogo } from "@/lib/rncp/generated-pdf";
import styles from "./rncp-matrix.module.css";
import directory from "./supplier-directory.module.css";
import { deriveLifecycle, isOfficialRncp } from "@/lib/rncp/analytics";
import { EffectivenessValue } from "./rncp-effectiveness-value";
import { MatrixListCache } from "@/hooks/use-rncp-matrix";
import { useRncpReports } from "@/hooks/use-rncp-reports";
import { useSupplierAssessments } from "@/hooks/use-supplier-assessments";
import { useSupplierAudits } from "@/hooks/use-supplier-audits";
import { SupplierAuditCalendar, SupplierAuditDialog, SupplierAuditProfile, SupplierAuditResults, type AuditFocus } from "./supplier-audit-calendar";
import { supplierRncpEffectiveness } from "@/lib/rncp/effectiveness";
import { generateStoredRncpPdf } from "@/lib/rncp-data";
import { RNCP_CLASSIFICATIONS, isRncpClassification, reportOperationalState, reportStateLabel } from "@/lib/rncp/flow";
import { rncpIdFromSearch } from "@/lib/rncp/link";
import { RncpMatrixDashboard } from "./rncp-matrix-dashboard";
import { useAssessmentAttachment } from "./supplier-assessment-attachment";
import { mayReadSupplier } from "@/lib/rncp/read-access";
import { NewSupplierDialog } from "./new-supplier-dialog";
import { saveExternalCompany, type ExternalCompany } from "@/lib/external-company-data";
import { canPerformModuleAction } from "@/lib/module-permissions";
import {
  rncpDashboardSummary,
  supplierAuditSemesters,
  supplierQualityCatalog,
  type SupplierAuditCalendarEvent,
  type SupplierQualityRecord,
} from "@/lib/quality-parties-data";
import { isAdministrator, isDemoSession, type ActiveSession } from "@/lib/session-data";
import { saveRncpReport, type RncpDraftInput, type RncpReport } from "@/lib/rncp-data";
import { createSupplierAssessment, supplierAssessmentTypeLabel, type SupplierAssessment, type SupplierAssessmentType } from "@/lib/supplier-assessment-data";


type SupplierView = "directory" | "audits" | "dashboard" | "rncp" | "results";

export function SuppliersModule({ session, initialYear }: { session: ActiveSession; initialYear?: number }) {
  // The module owns its in-memory data for exactly one session and permission scope.
  return <SupplierWorkspace key={JSON.stringify(session)} session={session} initialYear={initialYear} />;
}
function SupplierWorkspace({ session, initialYear }: { session: ActiveSession; initialYear?: number }) {
  const [view, setView] = useState<SupplierView>(() => !initialYear && typeof window !== "undefined" && canPerformRncp(session,"rncp.consultar_dashboards") && rncpIdFromSearch(window.location.search) ? "dashboard" : "directory");
  const [calendarYear] = useState(() => String(new Date().getFullYear()));
  const [year, setYear] = useState(initialYear ? String(initialYear) : calendarYear);
  const [query, setQuery] = useState("");
  const [matrixSupplierId, setMatrixSupplierId] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [checklistName, setChecklistName] = useState("");
  const [editingRncpId, setEditingRncpId] = useState<string | undefined>();
  const [supplierNotice, setSupplierNotice] = useState("");
  const [supplierError, setSupplierError] = useState("");
  const [editingSupplier, setEditingSupplier] = useState<ExternalCompany>();
  const [createSupplierOpen, setCreateSupplierOpen] = useState(false);
  const [auditFocus, setAuditFocus] = useState<AuditFocus | null>(null);
  const demo = isDemoSession(session);
  const canCreateSupplier = !demo && session.specificPermissions?.["proveedores.crear"] !== false && canPerformModuleAction(session,"suppliers","create");
  const canEditSupplier = !demo && session.specificPermissions?.["proveedores.editar"] !== false && canPerformModuleAction(session,"suppliers","update");
  const canUpdateRncp = canPerformRncp(session, "rncp.editar_rncp");
  const canCreateRncp = canPerformRncp(session, "rncp.crear_rncp");
  const companyDirectory = useExternalCompanies("supplier");
  const globalDashboard = view === "dashboard" && !matrixSupplierId && canPerformRncp(session,"rncp.consultar_dashboards");
  const rncpDirectory = useRncpReports(!demo && !globalDashboard, "directory");
  const needsAudits = view === "audits" || view === "results" || (view === "directory" && companyDirectory.hasLoaded);
  const auditDirectory = useSupplierAudits(`${session.authUserId}:${session.organizationId}`, !demo && needsAudits);
  const activeRncp = useMemo(() => rncpDirectory.reports.filter(report => !report.deletedAt), [rncpDirectory.reports]);
  const [matrixCache] = useState(() => new MatrixListCache());
  const matrixEntry = useSyncExternalStore(matrixCache.subscribe, matrixCache.getSnapshot, () => null);
  const annualRncp = useMemo(() => !year ? activeRncp : activeRncp.filter(r => r.reportDate?.slice(0, 4) === year), [activeRncp, year]);
  const years = useMemo(() => [...new Set([calendarYear, ...(initialYear ? [String(initialYear)] : []), ...activeRncp.flatMap(r => r.reportDate ? [r.reportDate.slice(0, 4)] : []), ...(matrixEntry?.base.options.years ?? [])])].sort().reverse(), [calendarYear, initialYear, activeRncp, matrixEntry]);
  const bySupplier = useMemo(() => {
    const groups = new Map<string, RncpReport[]>();
    for (const report of annualRncp) {
      if (!report.supplierId) continue;
      const group = groups.get(report.supplierId);
      if (group) group.push(report);
      else groups.set(report.supplierId, [report]);
    }
    return groups;
  }, [annualRncp]);
  const suppliers = useMemo(
    () => demo
      ? supplierQualityCatalog
      : companyDirectory.companies.filter((company) => company.kind === "supplier" && company.active).map((company) => toSupplierQualityRecord(company, bySupplier.get(company.id) ?? [])),
    [bySupplier, companyDirectory.companies, demo],
  );
  const editingReport = rncpDirectory.reports.find(item => item.id === editingRncpId);
  const rncpMetrics = useMemo(() => {
    if (!globalDashboard) return summarizeRncp(view === "dashboard" && matrixSupplierId ? annualRncp.filter(report => report.supplierId === matrixSupplierId) : annualRncp);
    if (!matrixEntry || matrixEntry.scope) return null;
    const { reports, now } = matrixEntry.base;
    const totals = { total: 0, late: 0, inProgress: 0 };
    for (const report of reports) {
      if (!isOfficialRncp(report) || (year && report.reportDate?.slice(0, 4) !== year)) continue;
      totals.total++;
      const { state } = deriveLifecycle(report, now);
      if (state === "late") totals.late++;
      if (state === "in_process") totals.inProgress++;
    }
    return totals;
  }, [globalDashboard, annualRncp, matrixEntry, year, matrixSupplierId, view]);
  const filteredSuppliers = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("es");
    return suppliers.filter(
      (supplier) =>
        !normalized ||
        [supplier.code, supplier.name, supplier.category].some((value) =>
          value.toLocaleLowerCase("es").includes(normalized),
        ),
    );
  }, [query, suppliers]);

  const selected =
    filteredSuppliers.find((supplier) => supplier.id === selectedId) ??
    filteredSuppliers[0];

  const selectedInProcess = useMemo(() => selected ? (bySupplier.get(selected.id) ?? []).filter(report => reportOperationalState(report) === "in_process").length : 0, [bySupplier, selected]);
  const effectivenessUnavailable = !demo && (rncpDirectory.loading || Boolean(rncpDirectory.error));

  const totalsUnavailable = !canPerformRncp(session,"rncp.consultar_dashboards") || !rncpMetrics || (!globalDashboard && effectivenessUnavailable);

  const deactivateSupplier = async () => {
    if (!isAdministrator(session) || !canPerformModuleAction(session,"suppliers","manage") || demo || !selected) return;
    const company = companyDirectory.companies.find((item) => item.id === selected.id && item.kind === "supplier" && item.active);
    if (!company) { setSupplierError("El proveedor ya no está activo en el maestro de empresas."); return; }
    if (!window.confirm(`Se desactivará ${company.code} · ${company.name}. Los RNCP, auditorías, archivos y relaciones históricas se conservarán. ¿Continuar?`)) return;
    const reason = window.prompt("Motivo obligatorio para desactivar el proveedor:")?.trim() ?? "";
    if (!reason) { setSupplierError("La desactivación se canceló: debes indicar un motivo."); return; }
    setSupplierError(""); setSupplierNotice("");
    try {
      const saved = await saveExternalCompany({ id: company.id, code: company.code, name: company.name, kind: "supplier", category: company.category, active: false, reason });
      matrixCache.clear();
      companyDirectory.setCompanies(saved.companies);
      setSelectedId("");
      setSupplierNotice(`${company.code} se desactivó. Su historial y sus relaciones se conservaron.`);
    } catch (cause) {
      setSupplierError(cause instanceof Error ? cause.message : "No fue posible desactivar el proveedor.");
    }
  };

  return (
    <>
      <section className="module-heading">
        <div>
          <p className="module-kicker">Gestión interna</p>
          <h2>Gestión de calidad de proveedores</h2>
          <p>RNCP, calendario de auditorías, evaluaciones y seguimiento por proveedor.</p>
        </div>
        <div className={styles.buttons}>
          {!demo && (view === "directory" || view === "dashboard") && <label className={styles.year}>Año RNCP<select value={year} onChange={event => setYear(event.target.value)}><option value="">Todos</option>{years.map(option => <option key={option}>{option}</option>)}</select></label>}
          {canCreateSupplier ? <button className="button button-secondary" type="button" onClick={() => { setSupplierError(""); setSupplierNotice(""); setEditingSupplier(undefined); setCreateSupplierOpen(true); }}><Plus size={17} /> Nuevo proveedor</button> : null}
          {canCreateRncp ? <button className="button button-primary" type="button" onClick={() => { setEditingRncpId(undefined); setView("rncp"); }}><Plus size={17} /> Nuevo RNCP</button> : null}
        </div>
      </section>
      {!globalDashboard && rncpDirectory.error ? <div role="alert">No se pudieron consultar los reportes de los proveedores. <button type="button" className="button button-secondary" onClick={() => void rncpDirectory.refresh()}>Reintentar</button></div> : null}
      {supplierNotice ? <p role="status">{supplierNotice}</p> : null}
      {supplierError ? <p role="alert">{supplierError}</p> : null}
      {createSupplierOpen && (editingSupplier ? canEditSupplier : canCreateSupplier) ? <NewSupplierDialog company={editingSupplier} onClose={() => setCreateSupplierOpen(false)} onSaved={(company, companies) => {
        matrixCache.clear();
        companyDirectory.setCompanies(companies);
        setSelectedId(company.id); setQuery(""); setView("directory"); setCreateSupplierOpen(false);
        setSupplierNotice(`${company.code} · ${company.name} · ${editingSupplier ? "Cambios guardados" : "Proveedor registrado"}.`);
        void auditDirectory.refresh();
      }} /> : null}

      {(demo || canPerformRncp(session,"rncp.consultar_dashboards")) && <section className="metric-grid" aria-label="Resumen de proveedores">
        <SupplierMetric icon={<ShieldCheck size={18} />} label="Proveedores identificados" value={!demo && (companyDirectory.loading || companyDirectory.error) ? "—" : suppliers.length} tone="neutral" />
        <SupplierMetric icon={<FileText size={18} />} label="RNCP vigentes" value={demo ? rncpDashboardSummary.total : totalsUnavailable ? "—" : rncpMetrics.total} tone="success" />
        <SupplierMetric icon={<CalendarClock size={18} />} label="Acciones tardías" value={demo ? rncpDashboardSummary.late : totalsUnavailable ? "—" : rncpMetrics.late} tone="warning" />
        <SupplierMetric icon={<AlertTriangle size={18} />} label="En proceso" value={demo ? rncpDashboardSummary.inProcess : totalsUnavailable ? "—" : rncpMetrics.inProgress} tone="danger" />
      </section>}

      <div className="quality-view-tabs supplier-tabs" aria-label="Vistas de calidad de proveedores">
        <button className={view === "directory" ? "active" : ""} type="button" onClick={() => setView("directory")}>Proveedores</button>
        <button className={view === "audits" ? "active" : ""} type="button" onClick={() => setView("audits")}>Calendario de auditorías</button>
        <button disabled={!canPerformRncp(session,"rncp.consultar_dashboards")} className={view === "dashboard" ? "active" : ""} type="button" onClick={() => { setMatrixSupplierId(""); setView("dashboard"); }}>Dashboard RNCP</button>
        <button className={view === "rncp" ? "active" : ""} type="button" onClick={() => setView("rncp")}>Formulario RNCP</button>
        <button className={view === "results" ? "active" : ""} type="button" onClick={() => setView("results")}>Resultados y planes</button>
      </div>

      {!demo && view !== "dashboard" && (companyDirectory.loading || companyDirectory.error) ?
        <div className="access-empty">{companyDirectory.error ? <><h3>No fue posible consultar proveedores</h3><button type="button" className="button button-secondary" onClick={() => void companyDirectory.refresh()}>Reintentar</button></> : <span role="status" aria-label="Cargando proveedores">…</span>}</div> : null}
      {view === "directory" && (demo || companyDirectory.hasLoaded) ? (
        <section className={`party-directory-layout ${directory.layout}`}>
          <div className={`party-list-panel ${directory.directory}`}>
            <div className={directory.searchBar}>
              <div className={directory.count}><Building2 size={17} aria-hidden="true" />Proveedores <span>{filteredSuppliers.length}</span></div>
              <label className={`panel-search ${directory.search}`}>
                <Search size={16} aria-hidden="true" />
                <input aria-label="Buscar proveedor" placeholder="Proveedor, código o categoría" value={query} onChange={(event) => setQuery(event.target.value)} />
              </label>
            </div>
            <div className={`party-list supplier-party-list ${directory.list}`}>
              {filteredSuppliers.map((supplier) => (
                <button className={supplier.id === selected?.id ? "selected" : ""} aria-pressed={supplier.id === selected?.id} key={supplier.id} type="button" onClick={() => setSelectedId(supplier.id)}>
                  <span><strong>{supplier.name}</strong><small>{supplier.code} · {supplier.category}</small></span>
                  <span className={supplier.rncpOpen > 0 || supplier.rncpLate > 0 ? "quality-state warning" : "quality-state success"}>{effectivenessUnavailable ? "—" : supplier.rncpTotal} RNCP</span>
                </button>
              ))}
            </div>
          </div>
          {selected ? <div className={`party-detail-panel ${directory.detail}`}>
            <header className={directory.header}>
              <div className={directory.identity}>
                <div className={directory.title}>
                  <h3>{selected.name}</h3>
                  <span className="detail-eyebrow"><ShieldCheck size={14} aria-hidden="true" /> {selected.code}</span>
                </div>
                <p>{selected.category} · {effectivenessUnavailable ? "En proceso: —" : "En proceso: " + (demo ? selected.rncpOpen : selectedInProcess)}</p>
              </div>
              <div className={`${styles.profileActions} ${directory.actions}`}>
                {!demo && canPerformRncp(session,"rncp.consultar_expedientes") && canPerformRncp(session,"rncp.consultar_dashboards") ? (
                  <button className="button button-secondary" type="button" onClick={() => { setMatrixSupplierId(selected.id); setView("dashboard"); }}>
                    <FileText size={16} aria-hidden="true" /> Consultar expediente RNCP
                  </button>
                ) : null}
                {canEditSupplier && companyDirectory.companies.find(c => c.id === selected.id)?.ownershipVerified !== false ? (
                  <details className={styles.moreActions}>
                    <summary>Más acciones</summary>
                    <div>
                      <button className="button button-secondary" type="button" onClick={() => {
                        const company = companyDirectory.companies.find(item => item.id === selected.id && item.kind === "supplier");
                        if (company) { setEditingSupplier(company); setCreateSupplierOpen(true); }
                      }}><Pencil size={14} /> Editar proveedor</button>
                      {isAdministrator(session) && canPerformModuleAction(session,"suppliers","manage") && (
                        <button className={"button button-secondary " + styles.danger} type="button" onClick={() => void deactivateSupplier()}>Desactivar proveedor</button>
                      )}
                    </div>
                  </details>
                ) : null}
              </div>
            </header>
            {!demo && canPerformRncp(session,"rncp.consultar_expedientes") && !canPerformRncp(session,"rncp.consultar_dashboards") && !rncpDirectory.error && !rncpDirectory.loading && <SupplierRncpDossier key={selected.id} session={session} reports={bySupplier.get(selected.id) ?? []} onChanged={rncpDirectory.refresh}/>}
            {(demo || canPerformRncp(session,"rncp.consultar_dashboards")) && <div className={"party-detail-facts supplier-facts " + styles.supplierFacts + " " + directory.facts}>
              <div><small><FileText size={15} aria-hidden="true" />RNCP</small><strong>{effectivenessUnavailable ? "—" : selected.rncpTotal}</strong></div>
              <div><small><CheckCircle2 size={15} aria-hidden="true" />Cerrados</small><strong>{effectivenessUnavailable ? "—" : selected.rncpClosed}</strong></div>
              <div><small><CalendarClock size={15} aria-hidden="true" />Tardíos</small><strong>{effectivenessUnavailable ? "—" : selected.rncpLate}</strong></div>
              <div><small><ChartNoAxesCombined size={15} aria-hidden="true" />Efectividad RNCP</small><strong>{effectivenessUnavailable ? (rncpDirectory.loading ? <span role="status" aria-label="Cargando efectividad">…</span> : "No disponible") : <EffectivenessValue percent={selected.effectiveness} />}</strong></div>
            </div>}
            {!demo ? <>
              <SupplierAuditProfile supplierId={selected.id} directory={auditDirectory} onOpen={setAuditFocus} />
              {mayReadSupplier(session, "consultar_expedientes", "consultar_historicos") &&
                <SupplierAssessmentHistory key={selected.id} supplierId={selected.id} canOpen={mayReadSupplier(session, "consultar_documentos", "descargar_documentos")} />}
            </> : <section className="party-detail-section">
              <div className="section-title-row"><h4>Clasificación de auditoría</h4><span className={selected.auditRequired ? "quality-state warning" : "quality-state success"}>{selected.auditRequired ? "Auditable" : "Alto desempeño"}</span></div>
              <div className="supplier-audit-decision">
                <CalendarDays size={20} />
                <div><strong>{selected.auditRequired ? "Auditoría semestral requerida" : "Exento de auditoría por desempeño"}</strong><p>{selected.auditRequired ? `Próxima fecha: ${formatDate(selected.nextAudit ?? "Sin programar")}` : `Efectividad vigente: ${selected.effectiveness}%`}</p></div>
              </div>
              <div className="account-scope-list compact">
                <div><Link2 size={17} /><span><strong>Portal vinculado</strong><small>Solo este proveedor recibe sus RNCP, auditorías, plazos y solicitudes de evidencia.</small></span></div>
                <div><FileSpreadsheet size={17} /><span><strong>Compras capturadas manualmente</strong><small>La efectividad se actualizará contra RNCP y compras del periodo.</small></span></div>
              </div>
            </section>}
          </div> : <div className="party-detail-panel"><div className="access-empty"><ShieldCheck size={24} /><h3>Sin proveedores activos</h3><p>{canCreateSupplier ? "Usa Nuevo proveedor para registrar el primero." : "Solicita el alta del proveedor a un administrador."}</p></div></div>}
        </section>
      ) : null}

      {view === "audits" ? demo ? <SemesterAuditCalendar demo={demo} /> : <SupplierAuditCalendar directory={auditDirectory} onOpen={setAuditFocus} /> : null}

      {view === "dashboard" ? demo
        ? <RncpDashboard />
        : <RncpMatrixDashboard year={year} cache={matrixCache} key={JSON.stringify([session.authUserId, session.organizationId, matrixSupplierId])} initialReportId={initialYear || typeof window === "undefined" ? "" : rncpIdFromSearch(window.location.search)} initialSupplierId={matrixSupplierId} session={session} onChanged={rncpDirectory.refresh} onEdit={(id) => { setEditingRncpId(id); setView("rncp"); }} /> : null}
      {view === "rncp" && editingRncpId && !editingReport ? <p role="status">El expediente seleccionado aún no está disponible. <button className="button button-secondary" type="button" onClick={() => void rncpDirectory.refresh()}>Reintentar</button></p> : view === "rncp" && (demo || companyDirectory.hasLoaded) ? <RncpForm flowReady={rncpDirectory.flowReady} administrator={isAdministrator(session)} companies={companyDirectory.companies} demo={demo} key={editingRncpId ?? "new"} onSaved={async (submitted) => { matrixCache.clear(); await rncpDirectory.refresh(); if (submitted) setView("dashboard"); }} onReopen={(id)=>setEditingRncpId(id)} report={editingReport} /> : null}
      {view === "results" ? demo
        ? <AuditResults administrator={isAdministrator(session)} checklistName={checklistName} onChecklist={(name) => setChecklistName(name)} />
        : <><SupplierAuditResults directory={auditDirectory} onOpen={setAuditFocus} /><SupplierAssessmentResults canUpdate={canUpdateRncp} companies={companyDirectory.companies} /></> : null}
      {auditFocus && !demo ? <SupplierAuditDialog key={auditFocus.id ?? "new-audit"} focus={auditFocus} directory={auditDirectory} onClose={() => setAuditFocus(null)} /> : null}
    </>
  );
}

function SemesterAuditCalendar({ demo }: { demo: boolean }) {
  const defaultSemester = getCurrentSemesterId();
  const [semesterId, setSemesterId] = useState(defaultSemester);
  const [eventsBySemester, setEventsBySemester] = useState<Record<string, SupplierAuditCalendarEvent[]>>(
    () => Object.fromEntries(supplierAuditSemesters.map((semester) => [semester.id, semester.events])),
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const semester = supplierAuditSemesters.find((item) => item.id === semesterId) ?? supplierAuditSemesters[1];
  const events = eventsBySemester[semester.id] ?? [];
  const editingEvent = events.find((event) => event.id === editingId) ?? null;
  const averageQuality = events.reduce((sum, event) => sum + event.qualityLevel, 0) / Math.max(events.length, 1);

  const saveAudit = (formEvent: FormEvent<HTMLFormElement>) => {
    formEvent.preventDefault();
    if (!editingEvent) return;
    const form = new FormData(formEvent.currentTarget);
    const date = String(form.get("date"));
    const status = String(form.get("status")) as SupplierAuditCalendarEvent["status"];
    setEventsBySemester((current) => ({
      ...current,
      [semester.id]: current[semester.id].map((event) =>
        event.id === editingEvent.id ? { ...event, date, status } : event,
      ),
    }));
    setEditingId(null);
  };

  if (!demo) return <section className="semester-calendar-panel"><p>Sin auditorías de proveedor registradas en una fuente persistente.</p></section>;

  return (
    <section className="semester-calendar-panel">
      <header className="semester-calendar-header">
        <div>
          <p className="module-kicker">Programa F-CA-58</p>
          <h3>Calendario semestral de auditorías</h3>
          <p>{semester.period} · Solo proveedores programados</p>
        </div>
        <div className="semester-switch" aria-label="Seleccionar semestre">
          {supplierAuditSemesters.map((item) => (
            <button
              className={item.id === semester.id ? "active" : ""}
              key={item.id}
              type="button"
              onClick={() => setSemesterId(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <div className="semester-calendar-summary">
        <div><CalendarDays size={18} /><span><strong>{events.length}</strong><small>auditorías en el programa</small></span></div>
        <div><ShieldCheck size={18} /><span><strong>{formatPercent(averageQuality)}</strong><small>nivel de calidad promedio</small></span></div>
        <p>Selecciona una auditoría para cambiar su fecha o estado.</p>
      </div>

      <div className="semester-month-grid">
        {semester.months.map(({ year, month }) => (
          <MonthCalendar
            events={events}
            key={`${year}-${month}`}
            month={month}
            onEdit={setEditingId}
            year={year}
          />
        ))}
      </div>

      {editingEvent ? (
        <div className="quality-modal-backdrop" role="presentation" onMouseDown={() => setEditingId(null)}>
          <section className="quality-modal audit-edit-modal" role="dialog" aria-modal="true" aria-labelledby="audit-edit-title" onMouseDown={(event) => event.stopPropagation()}>
            <header>
              <div><span>{editingEvent.supplierCode}</span><h3 id="audit-edit-title">Editar auditoría</h3></div>
              <button className="icon-button" type="button" aria-label="Cerrar" title="Cerrar" onClick={() => setEditingId(null)}><X size={17} /></button>
            </header>
            <form onSubmit={saveAudit}>
              <div className="audit-edit-supplier"><ShieldCheck size={19} /><span><strong>{editingEvent.supplierName}</strong><small>Nivel de calidad: {formatPercent(editingEvent.qualityLevel)}</small></span></div>
              <label><span>Fecha programada</span><input name="date" type="date" defaultValue={editingEvent.date} required /></label>
              <label><span>Estado</span><select name="status" defaultValue={editingEvent.status}><option>Programada</option><option>Realizada</option><option>Pendiente</option><option>Cancelada</option></select></label>
              <footer><button className="button button-secondary" type="button" onClick={() => setEditingId(null)}>Cancelar</button><button className="button button-primary" type="submit">Guardar cambios</button></footer>
            </form>
          </section>
        </div>
      ) : null}
    </section>
  );
}

function MonthCalendar({ year, month, events, onEdit }: { year: number; month: number; events: SupplierAuditCalendarEvent[]; onEdit: (id: string) => void }) {
  const cells = getMonthCells(year, month);
  const monthLabel = new Intl.DateTimeFormat("es-MX", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month, 1)));
  return (
    <section className="semester-month">
      <h4>{monthLabel}</h4>
      <div className="month-weekdays" aria-hidden="true">{["L", "M", "M", "J", "V", "S", "D"].map((day, index) => <span key={`${day}-${index}`}>{day}</span>)}</div>
      <div className="month-days">
        {cells.map((date, index) => {
          if (!date) return <div className="month-day empty" key={`empty-${index}`} />;
          const dayEvents = events.filter((event) => event.date === date.iso);
          return (
            <div className={dayEvents.length ? "month-day has-audit" : "month-day"} key={date.iso}>
              <span>{date.day}</span>
              {dayEvents.map((event) => (
                <button className={`calendar-audit-event status-${event.status.toLowerCase()}`} key={event.id} type="button" title={`Editar ${event.supplierName}`} onClick={() => onEdit(event.id)}>
                  <span>{event.supplierName}</span>
                  <strong>{formatPercent(event.qualityLevel)}</strong>
                  <Pencil size={10} />
                </button>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function getMonthCells(year: number, month: number) {
  const firstWeekday = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
  const totalDays = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Array.from({ length: 42 }, (_, index) => {
    const day = index - firstWeekday + 1;
    if (day < 1 || day > totalDays) return null;
    return { day, iso: `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}` };
  });
}

function getCurrentSemesterId() {
  const month = new Date().getMonth();
  return month >= 1 && month <= 6 ? "semester-1-2026" : "semester-2-2026";
}

function formatPercent(value: number) {
  return `${value.toLocaleString("es-MX", { minimumFractionDigits: 1, maximumFractionDigits: 2 })}%`;
}

function RncpDashboard() {
  const summary = rncpDashboardSummary;
  return (
    <section className="rncp-dashboard matrix-dashboard">
      <header><div><p className="module-kicker">Fuente F-CA-24</p><h3>Dashboard de reportes de no calidad</h3></div><span className="quality-state success">{summary.total} RNCP</span></header>
      <div className="matrix-summary-strip">
        <div><small>Total RNCP</small><strong>{summary.total}</strong></div>
        <div><small>Acciones cerradas</small><strong>{summary.closed}</strong><span>{Math.round((summary.closed / summary.total) * 100)}%</span></div>
        <div><small>Acciones tardías</small><strong>{summary.late}</strong><span>{Math.round((summary.late / summary.total) * 100)}%</span></div>
        <div><small>En proceso</small><strong>{summary.inProcess}</strong><span>{Math.round((summary.inProcess / summary.total) * 100)}%</span></div>
      </div>
      <div className="matrix-chart-grid">
        <MatrixPie
          title="RNCP por tipo de materia prima"
          segments={summary.byMaterial.map((item, index) => ({ ...item, color: ["#2f7f89", "#df8d36", "#608d4e"][index] }))}
        />
        <MatrixPie
          title="Estatus de acciones"
          segments={[
            { label: "Cerradas", value: summary.closed, color: "#347a69" },
            { label: "Tardías", value: summary.late, color: "#df8d36" },
            { label: "En proceso", value: summary.inProcess, color: "#b84d55" },
          ]}
        />
        <SupplierStatusChart />
        <TrendLineChart />
        <SupplierParetoChart />
      </div>
      <div className="dashboard-source-footer"><FileSpreadsheet size={16} /><span><strong>F-CA-24_Matriz de RNCP.xlsx</strong><small>Las compras del periodo se incorporarán mediante captura manual para calcular efectividad.</small></span></div>
    </section>
  );
}

function MatrixPie({ title, segments }: { title: string; segments: { label: string; value: number; color: string }[] }) {
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  const gradient = segments.map((segment, index) => {
    const completed = segments.slice(0, index).reduce((sum, item) => sum + item.value, 0);
    const start = (completed / total) * 100;
    const end = ((completed + segment.value) / total) * 100;
    return `${segment.color} ${start}% ${end}%`;
  }).join(", ");
  return (
    <section className="matrix-chart-card matrix-pie-card">
      <h4>{title}</h4>
      <div className="matrix-pie-layout">
        <div className="matrix-pie" style={{ backgroundImage: `conic-gradient(${gradient})` }} aria-label={`${title}: ${total} registros`}><span><strong>{total}</strong><small>RNCP</small></span></div>
        <div className="matrix-legend">
          {segments.map((segment) => <div key={segment.label}><i style={{ background: segment.color }} /><span>{segment.label}</span><strong>{Math.round((segment.value / total) * 100)}%</strong></div>)}
        </div>
      </div>
    </section>
  );
}

function SupplierStatusChart() {
  const rows = rncpDashboardSummary.bySupplierStatus;
  const max = Math.max(...rows.map((row) => row.closed + row.late + row.inProcess));
  return (
    <section className="matrix-chart-card supplier-status-chart">
      <h4>Estatus de acciones por proveedor</h4>
      <div className="matrix-status-legend"><span><i className="closed" />Cerradas</span><span><i className="late" />Tardías</span><span><i className="process" />En proceso</span></div>
      <div className="supplier-status-rows">
        {rows.map((row) => {
          const total = row.closed + row.late + row.inProcess;
          return <div key={row.label}><span>{row.label}</span><div className="supplier-status-track" style={{ width: `${Math.max((total / max) * 100, 5)}%` }}><i className="closed" style={{ flex: row.closed }} /><i className="late" style={{ flex: row.late }} />{row.inProcess ? <i className="process" style={{ flex: row.inProcess }} /> : null}</div><strong>{total}</strong></div>;
        })}
      </div>
    </section>
  );
}

function TrendLineChart() {
  const data = rncpDashboardSummary.byDate;
  const max = Math.max(...data.map((item) => item.value));
  const points = data.map((item, index) => `${42 + index * 58},${142 - (item.value / max) * 105}`).join(" ");
  return (
    <section className="matrix-chart-card matrix-wide-chart">
      <h4>RNCP por fecha</h4>
      <svg className="matrix-line-chart" viewBox="0 0 480 180" role="img" aria-label="Tendencia de RNCP por fecha">
        {[37, 72, 107, 142].map((y) => <line className="chart-grid-line" x1="36" x2="462" y1={y} y2={y} key={y} />)}
        <polyline className="chart-trend-line" fill="none" points={points} />
        {data.map((item, index) => {
          const x = 42 + index * 58;
          const y = 142 - (item.value / max) * 105;
          return <g key={item.label}><circle className="chart-trend-point" cx={x} cy={y} r="4" /><text className="chart-value" x={x} y={y - 9}>{item.value}</text><text className="chart-label" x={x} y="166">{item.label}</text></g>;
        })}
      </svg>
    </section>
  );
}

function SupplierParetoChart() {
  const data = rncpDashboardSummary.topSuppliers;
  const max = Math.max(...data.map((item) => item.value));
  const total = data.reduce((sum, item) => sum + item.value, 0);
  const cumulativePoints = data.map((item, index) => {
    const cumulative = data.slice(0, index + 1).reduce((sum, current) => sum + current.value, 0);
    return `${66 + index * 80},${152 - (cumulative / total) * 112}`;
  }).join(" ");
  return (
    <section className="matrix-chart-card matrix-wide-chart">
      <h4>RNCP total por proveedor</h4>
      <svg className="matrix-pareto-chart" viewBox="0 0 540 200" role="img" aria-label="RNCP total por proveedor y porcentaje acumulado">
        {[40, 77, 114, 152].map((y) => <line className="chart-grid-line" x1="34" x2="516" y1={y} y2={y} key={y} />)}
        {data.map((item, index) => {
          const height = (item.value / max) * 112;
          const x = 48 + index * 80;
          return <g key={item.label}><rect className="pareto-bar" x={x} y={152 - height} width="36" height={height} rx="2" /><text className="chart-value" x={x + 18} y={145 - height}>{item.value}</text><text className="chart-label" x={x + 18} y="176">{item.label}</text></g>;
        })}
        <polyline className="pareto-line" fill="none" points={cumulativePoints} />
        {cumulativePoints.split(" ").map((point, index) => {
          const [x, y] = point.split(",");
          return <circle className="pareto-point" key={data[index].label} cx={x} cy={y} r="3.5" />;
        })}
        <text className="chart-axis-label" x="513" y="42">100%</text><text className="chart-axis-label" x="513" y="98">50%</text><text className="chart-axis-label" x="513" y="155">0%</text>
      </svg>
      <div className="pareto-legend"><span><i />RNCP</span><span><i />% acumulado</span></div>
    </section>
  );
}

export function RncpForm({ flowReady, administrator, companies, demo, onSaved, onReopen, report }: { flowReady: boolean; administrator: boolean; companies: ExternalCompany[]; demo: boolean; onSaved: (submitted: boolean) => Promise<void>; onReopen?:(id:string)=>void; report?: RncpReport }) {
  const [values, setValues] = useState<RncpDraftInput>(() => valuesFromReport(report));
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [persistedId, setPersistedId] = useState(report?.id);
  const [persistedFolio, setPersistedFolio] = useState(report?.status==="draft"?undefined:report?.folio);
  const native = !report || report.origin === "native";
  const flowRequested = process.env.NEXT_PUBLIC_RNCP_FLOW_ENABLED === "true";
  const flowEnabled = flowRequested && flowReady;
  const activationPending = !demo && !flowEnabled && (!report || flowRequested);
  const photos = useRncpInitialPhotos(report?.id, flowEnabled && native && !demo);
  const pendingSubmission = useRef<string | null>(null);
  const draftRequest = useRef<{key:string;values:RncpDraftInput} | null>(null);
  const [requiresReopen,setRequiresReopen]=useState(false);
  const [pdf,setPdf] = useState<{url:string;name:string} | null>(null);
  useEffect(()=>()=>{if(pdf)URL.revokeObjectURL(pdf.url);},[pdf]);
  const supplier = companies.find((company) => company.id === values.supplierId);
  const sites = supplier?.sites.filter((site) => site.active) ?? [];
  const correction = Boolean(report && report.status !== "draft");
  const editable = !report || report.status === "draft" || administrator;

  function update<K extends keyof RncpDraftInput>(key: K, value: RncpDraftInput[K]) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function previewPdf() {
    setSaving(true);setError("");
    try {const pictures=await photos.blobs();const images:Awaited<ReturnType<typeof photoForPdf>>[]=[];for(const p of pictures)images.push(await photoForPdf(p.name,p.blob));
      const result=await buildRncpPdf({values,folio:persistedFolio,supplierName:supplier?.name,supplierCode:supplier?.code,siteName:sites.find(s=>s.id===values.siteId)?.name,status:report?.status??"draft",photos:images},await loadRncpLogo());
      setPdf({url:URL.createObjectURL(new Blob([new Uint8Array(result.bytes).buffer],{type:"application/pdf"})),name:(persistedFolio??"BORRADOR")+"-F-CA-25.pdf"});
    }catch(cause){setError(cause instanceof Error?cause.message:"No se pudo generar el PDF.");}finally{setSaving(false);}
  }

  async function reopenSaved(){
    if(!persistedId||!onReopen)return;
    setSaving(true);setError("");
    try{await onSaved(false);onReopen(persistedId);}catch(cause){setError(cause instanceof Error?cause.message:"No se pudo consultar el borrador guardado.");}finally{setSaving(false);}
  }

  async function persist(action: "draft" | "submit" | "correct") {
    if (activationPending) return;
    setSaving(true); setError(""); setNotice("");
    try {
      if (flowEnabled && native && action !== "draft" && !isRncpClassification(values.classification)) throw new Error("Selecciona la clasificación QAC, Hilo o Avíos.");
      if (demo) {
        setNotice(action === "submit" ? "RNCP validada en modo demo; no se enviaron datos a producción." : "Borrador guardado únicamente en la sesión demo.");
      } else {
        if (!flowEnabled) {
          const result = await saveRncpReport(action, values, persistedId, action === "correct" ? reason : undefined);
          setPersistedId(result.report.id);
          setPersistedFolio(result.report.folio||undefined);
          await onSaved(action === "submit");
          setNotice(action === "submit" ? result.report.folio + " registrada para seguimiento. La comunicación real se registra por separado." : action === "correct" ? "Corrección administrativa registrada en el historial." : "Borrador guardado en IntegraQ.");
          return;
        }
        if (native && action !== "correct") await photos.prepare();
        if(requiresReopen && persistedId){
          await photos.save(persistedId);await onSaved(false);
          setNotice("Fotografías conservadas. Abre el borrador guardado para revisar sus datos actuales antes de editar o registrar.");return;
        }
        const requestBody=JSON.stringify(values);
        const retry=action==="submit" && persistedId && !photos.dirty && pendingSubmission.current===requestBody;
        if (!persistedId) draftRequest.current ??= {key:crypto.randomUUID(),values:structuredClone(values)};
        let result = retry ? await saveRncpReport("submit",values,persistedId) : await saveRncpReport(action === "submit" ? "draft" : action, !persistedId && draftRequest.current ? draftRequest.current.values : values, persistedId, action === "correct" ? reason : undefined, !persistedId ? draftRequest.current?.key : undefined);
        setPersistedId(result.report.id);
        setPersistedFolio(result.report.folio||undefined);
        if(result.requiresReload)setRequiresReopen(true);
        if(result.requiresReload && result.report.status!=="draft"){
          await onSaved(false);setNotice("El expediente recuperado ya fue registrado. Ábrelo para consultar su versión actual; no se modificó.");return;
        }
        if (!retry && native && action !== "correct") await photos.save(result.report.id);
        if(result.requiresReload){await onSaved(false);setNotice("Borrador con fotografías guardado. Ábrelo para revisar sus datos actuales y registrar; no se reaplicaron datos antiguos.");return;}
        if (action === "submit") {
          pendingSubmission.current=requestBody;
          if(!retry)result = await saveRncpReport("submit",values,result.report.id);
          setPersistedFolio(result.report.folio);
        }
        if(action==="submit" || action==="correct") {
          try{await generateStoredRncpPdf(result.report.id);}catch(cause){
            await onSaved(true);setRequiresReopen(true);
            setError("RNCP guardado. PDF pendiente: "+(cause instanceof Error?cause.message:"Consulta el expediente y reintenta generar el PDF."));return;
          }
        }
        await onSaved(action === "submit");
        pendingSubmission.current=null;
        setNotice(action === "submit" ? result.report.folio + " registrada para seguimiento. La comunicación real se registra por separado." : action === "correct" ? "Corrección administrativa registrada en el historial." : "Borrador guardado en IntegraQ.");
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No fue posible guardar la RNCP."); }
    finally { setSaving(false); }
  }

  return <section className="rncp-form-panel">
    <header><div><p className="module-kicker">Formato F-CA-25</p><h3>{report ? correction ? `${report.folio} · Corrección administrativa` : "Editar borrador" : "Nuevo Reporte de No Calidad"}</h3><p>Un borrador puede guardarse incompleto y no reserva número. Al registrarlo recibe el siguiente folio disponible, sin importar cuándo se creó. El plazo empieza con la comunicación verificada.</p></div><span>{report ? reportStateLabel(report) : persistedId ? "Borrador" : "Nuevo"}</span></header>
    {requiresReopen&&persistedId&&onReopen?<button type="button" disabled={saving||photos.busy||photos.dirty} onClick={()=>void reopenSaved()}>Abrir borrador guardado</button>:null}
    <form onSubmit={(event) => event.preventDefault()}>
      <fieldset disabled={!editable || saving || requiresReopen}>
        <legend className={styles.formLegend}>Identificación del reporte</legend>
        <div className="rncp-form-grid">
          <label><span>Folio</span><input disabled value={persistedFolio ?? "Borrador · sin folio oficial"} /></label>
          <label><span>Fecha de reporte *</span><input type="date" value={values.reportDate ?? ""} onChange={(event) => update("reportDate", event.target.value)} /></label>
          <label><span>Proveedor *</span><select value={values.supplierId ?? ""} onChange={(event) => { update("supplierId", event.target.value); update("siteId", ""); }}><option value="">Seleccionar proveedor</option>{companies.filter((company) => company.kind === "supplier" && company.active).map((company) => <option key={company.id} value={company.id}>{company.code} · {company.name}</option>)}</select></label>
          <label><span>Sucursal {sites.length ? "*" : "(opcional)"}</span><select disabled={!values.supplierId || !sites.length} value={values.siteId ?? ""} onChange={(event) => update("siteId", event.target.value)}><option value="">{sites.length ? "Seleccionar sucursal" : "Toda la empresa"}</option>{sites.map((site) => <option key={site.id} value={site.id}>{site.code} · {site.name}</option>)}</select></label>
          <label><span>Problema o defecto *</span><input value={values.findingType ?? ""} onChange={(event) => update("findingType", event.target.value)} /></label>
          {flowEnabled ? <label><span>Clasificación {native ? "*" : "(sin inferir históricos)"}</span><select value={values.classification ?? ""} onChange={event => update("classification", isRncpClassification(event.target.value) ? event.target.value : undefined)}><option value="">Seleccionar clasificación</option>{RNCP_CLASSIFICATIONS.map(value => <option key={value}>{value}</option>)}</select></label> : null}
          <label><span>Producto, material o servicio *</span><input value={values.materialOrService ?? ""} onChange={(event) => update("materialOrService", event.target.value)} /></label>
          <label><span>Cantidad rechazada</span><input min="0" step="any" type="number" value={values.rejectedQuantity ?? ""} onChange={(event) => update("rejectedQuantity", event.target.value)} /></label>
          <label><span>Responsable *</span><input value={values.responsibleName ?? ""} onChange={(event) => update("responsibleName", event.target.value)} /></label>
          <label><span>Vencimiento de respuesta</span><input readOnly value={values.responseDueDate ?? "Se calcula desde la notificación real"} /></label>
          </div>
        <h4 className={styles.formLegend}>No calidad y contención</h4>
        <div className="rncp-form-grid">
          <label className="wide"><span>Descripción y evidencia del problema *</span><textarea rows={5} value={values.description ?? ""} onChange={(event) => update("description", event.target.value)} /></label>
          <label className="wide"><span>Acciones inmediatas de contención</span><textarea rows={3} value={values.immediateDisposition ?? ""} onChange={(event) => update("immediateDisposition", event.target.value)} /></label>
          <label className="checkbox-field"><input checked={values.portalVisible !== false} type="checkbox" onChange={(event) => update("portalVisible", event.target.checked)} /> Visible para el proveedor autorizado; guardar no envía correos</label>
          {correction ? <label className="wide"><span>Motivo de corrección administrativa *</span><textarea rows={3} value={reason} onChange={(event) => setReason(event.target.value)} /></label> : null}
        </div>
      </fieldset>
      {flowEnabled && native ? <RncpInitialPhotos administrator={administrator} photos={photos} editable={!correction && !demo} disabled={saving || !editable} /> : !native ? <p>Los RNCP históricos conservan sus originales; consulta su PDF desde el Dashboard RNCP.</p> : null}
      {notice ? <div className="form-success"><CheckCircle2 size={17} /> {notice}</div> : null}
      {error ? <div className="form-error" role="alert">{error}</div> : null}
      {activationPending ? <p role="status">El registro RNCP está pendiente de activación. Los reportes existentes siguen disponibles para consulta.</p> : null}
      <div className="configuration-actions">{flowEnabled ? <button className="button button-secondary" type="button" disabled={saving || photos.busy || photos.loading || !native || demo || requiresReopen} onClick={()=>void previewPdf()}><Eye size={16} /> Vista PDF</button> : null}{!correction ? <button className="button button-secondary" disabled={activationPending || saving || photos.busy || photos.loading} onClick={() => void persist("draft")} type="button">{requiresReopen?"Reintentar fotografías pendientes":"Guardar borrador"}</button> : null}{!report || report.status === "draft" ? <button className="button button-primary" disabled={activationPending || saving || photos.busy || photos.loading || requiresReopen} onClick={() => void persist("submit")} type="button">Registrar para seguimiento</button> : null}{correction && administrator ? <button className="button button-primary" disabled={activationPending || saving || !reason.trim()} onClick={() => void persist("correct")} type="button">Guardar corrección</button> : null}</div>
    </form>
    {flowEnabled ? <p>Vista PDF muestra una previsualización. Al registrar o corregir se guarda la versión oficial; si falla, puede reintentarse desde el expediente.</p> : null}
    {pdf ? <RncpGeneratedPreview url={pdf.url} name={pdf.name} folio={persistedFolio} onClose={()=>setPdf(null)} /> : null}
  </section>;
}

const auditFindings = [
  {
    id: "F-01",
    finding: "Control de lote incompleto",
    action: "Actualizar identificación y capacitar al personal.",
    dueDate: "21 ago 2026",
    deadline: "En tiempo",
    tone: "success",
    evidence: [
      { name: "EVID-01_Etiqueta-lote.jpg", kind: "image", uploaded: "09 ago 2026 · Portal del proveedor" },
      { name: "EVID-02_Registro-capacitacion.pdf", kind: "document", uploaded: "09 ago 2026 · Portal del proveedor" },
    ],
  },
  {
    id: "F-02",
    finding: "Certificado sin trazabilidad",
    action: "Vincular certificado, lote y orden de compra.",
    dueDate: "14 ago 2026",
    deadline: "4 días",
    tone: "warning",
    evidence: [
      { name: "EVID-03_Certificado-trazado.pdf", kind: "document", uploaded: "10 ago 2026 · Portal del proveedor" },
    ],
  },
  {
    id: "F-03",
    finding: "Inspección de salida",
    action: "Pendiente de captura en portal.",
    dueDate: "10 ago 2026",
    deadline: "Vencido",
    tone: "danger",
    evidence: [],
  },
];

function AuditResults({ administrator, checklistName, onChecklist }: { administrator: boolean; checklistName: string; onChecklist: (name: string) => void }) {
  const [evidenceFindingId, setEvidenceFindingId] = useState<string | null>(null);
  const selectedFinding = auditFindings.find((finding) => finding.id === evidenceFindingId) ?? null;
  const evidenceCount = auditFindings.reduce((total, finding) => total + finding.evidence.length, 0);
  return (
    <section className="audit-results-panel">
      <header><div><p className="module-kicker">Auditoría a proveedores</p><h3>Resultados, planes y evidencias</h3></div>{administrator ? <label className="button button-secondary file-button"><Upload size={16} /> Cargar checklist XLSX<input type="file" accept=".xlsx,.xlsm" onChange={(event) => onChecklist(event.target.files?.[0]?.name ?? "")} /></label> : <span className="module-documents-access readonly">Solo lectura</span>}</header>
      <div className="checklist-status">
        <FileSpreadsheet size={24} />
        <div><strong>{checklistName || "F-CO-05 · Resultado de auditoría"}</strong><p>{checklistName ? "Checklist recibido y listo para transformar en resultados." : "Resultado vinculado al proveedor y replicado en su portal."}</p></div>
        <span className="quality-state success">Procesado</span>
      </div>
      <div className="audit-result-summary">
        <div><small>Resultado de auditoría</small><strong>87%</strong></div>
        <div><small>Hallazgos</small><strong>{auditFindings.length}</strong></div>
        <div><small>Acciones abiertas</small><strong>2</strong></div>
        <div><small>Evidencias recibidas</small><strong>{evidenceCount}</strong></div>
      </div>
      <div className="quality-table-wrap"><table className="quality-table"><thead><tr><th>Hallazgo</th><th>Acción del proveedor</th><th>Fecha compromiso</th><th>Evidencias</th><th>Estado del plazo</th></tr></thead><tbody>
        {auditFindings.map((finding) => (
          <tr key={finding.id}>
            <td><strong>{finding.finding}</strong><small>{finding.id}</small></td>
            <td>{finding.action}</td>
            <td>{finding.dueDate}</td>
            <td>{finding.evidence.length ? <button className="evidence-link" type="button" onClick={() => setEvidenceFindingId(finding.id)}><Eye size={14} /> Ver evidencias ({finding.evidence.length})</button> : <span className="evidence-pending">Pendiente</span>}</td>
            <td><span className={`quality-state ${finding.tone}`}>{finding.deadline}</span></td>
          </tr>
        ))}
      </tbody></table></div>

      {selectedFinding ? (
        <div className="quality-modal-backdrop" role="presentation" onMouseDown={() => setEvidenceFindingId(null)}>
          <section className="quality-modal evidence-modal" role="dialog" aria-modal="true" aria-labelledby="evidence-modal-title" onMouseDown={(event) => event.stopPropagation()}>
            <header><div><span>{selectedFinding.id}</span><h3 id="evidence-modal-title">Evidencias del hallazgo</h3></div><button className="icon-button" type="button" aria-label="Cerrar" title="Cerrar" onClick={() => setEvidenceFindingId(null)}><X size={17} /></button></header>
            <div className="evidence-modal-finding"><strong>{selectedFinding.finding}</strong><p>{selectedFinding.action}</p></div>
            <div className="evidence-file-list">
              {selectedFinding.evidence.map((evidence) => (
                <article key={evidence.name}>
                  <span className="evidence-file-icon">{evidence.kind === "image" ? <FileImage size={20} /> : <FileText size={20} />}</span>
                  <span><strong>{evidence.name}</strong><small>{evidence.uploaded}</small></span>
                  <span className="evidence-file-kind">{evidence.kind === "image" ? "Imagen" : "Documento"}</span>
                </article>
              ))}
            </div>
            <footer><span><Link2 size={14} /> Evidencias recibidas desde el portal de este proveedor.</span><button className="button button-secondary" type="button" onClick={() => setEvidenceFindingId(null)}>Cerrar</button></footer>
          </section>
        </div>
      ) : null}
    </section>
  );
}

function SupplierMetric({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: number | string; tone: "neutral" | "success" | "warning" | "danger" }) {
  return <div className={`metric metric-${tone}`}><span className="metric-icon">{icon}</span><div><strong>{value}</strong><span>{label}</span></div></div>;
}

function SupplierAssessmentResults({ canUpdate, companies }: { canUpdate: boolean; companies: ExternalCompany[] }) {
  const directory = useSupplierAssessments();
  const [creating, setCreating] = useState(false);
  const [supplierId, setSupplierId] = useState("");
  const [file, setFile] = useState<File | undefined>();
  const sourceInput = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<SupplierAssessment | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const { openFile, downloadFile, viewer } = useAssessmentAttachment(setError);
  const [saving, setSaving] = useState(false);
  const supplier = companies.find((company) => company.id === supplierId);
  const suppliers = companies.filter((company) => company.kind === "supplier" && company.active);

  function clearSourceFile() {
    if (sourceInput.current) sourceInput.current.value = "";
    setFile(undefined);
  }

  function closeCapture() {
    clearSourceFile();
    setCreating(false);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    const element = event.currentTarget;
    const form = new FormData(element);
    try {
      await createSupplierAssessment({ supplierId, siteId: String(form.get("siteId") ?? "") || undefined, assessmentType: String(form.get("assessmentType")) as SupplierAssessmentType, assessmentDate: String(form.get("assessmentDate")), evaluatorName: String(form.get("evaluatorName") ?? "") || undefined, score: String(form.get("score") ?? "") || undefined, classification: String(form.get("classification") ?? "") || undefined, observations: String(form.get("observations") ?? "") || undefined, portalVisible: form.get("portalVisible") === "on", file });
      await directory.refresh(); element.reset(); setSupplierId(""); closeCapture(); setNotice("Resultado registrado y añadido al histórico del proveedor.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No fue posible registrar el resultado."); }
    finally { setSaving(false); }
  }

  return <section className="audit-results-panel supplier-assessments-panel">
    <header><div><p className="module-kicker">Información estructurada</p><h3>Evaluaciones y auditorías</h3><p>El resultado capturado es la fuente maestra; el archivo Excel, CSV o PDF se conserva como documento fuente.</p></div>{canUpdate ? <button className="button button-primary" onClick={creating ? closeCapture : () => setCreating(true)} type="button"><Plus size={15} /> Cargar evaluación</button> : <span className="module-documents-access readonly">Solo lectura</span>}</header>
    {creating ? <form className="supplier-assessment-form" onSubmit={(event) => void save(event)}>
      <div className="rncp-form-grid">
        <label><span>Proveedor *</span><select required value={supplierId} onChange={(event) => setSupplierId(event.target.value)}><option value="">Seleccionar proveedor</option>{suppliers.map((company) => <option key={company.id} value={company.id}>{company.code} · {company.name}</option>)}</select></label>
        <label><span>Sucursal</span><select disabled={!supplier?.sites.length} name="siteId"><option value="">Toda la empresa</option>{supplier?.sites.filter((site) => site.active).map((site) => <option key={site.id} value={site.id}>{site.code} · {site.name}</option>)}</select></label>
        <label><span>Tipo *</span><select name="assessmentType" required defaultValue="semiannual_evaluation"><option value="semiannual_evaluation">Evaluación semestral</option><option value="annual_evaluation">Evaluación anual</option><option value="quality_evaluation">Evaluación de calidad</option><option value="other">Otro</option></select></label>
        <label><span>Fecha *</span><input name="assessmentDate" required type="date" /></label>
        <label><span>Evaluador</span><input name="evaluatorName" /></label>
        <label><span>Resultado / puntuación</span><input max="100" min="0" name="score" step="0.01" type="number" /></label>
        <label><span>Clasificación</span><input name="classification" placeholder="Aprobado, condicionado…" /></label>
        <div className="assessment-file-actions" style={{ alignItems: "flex-end" }}>
          <label style={{ flex: "1 1 200px" }}><span>Archivo fuente</span><input ref={sourceInput} disabled={saving} accept=".xlsx,.xls,.csv,.pdf,application/pdf" type="file" onChange={(event) => {
            const selected = event.target.files?.[0];
            // Signed transfers use the browser MIME type. Keep the same File for retries.
            setFile(selected && /\.pdf$/i.test(selected.name) && (!selected.type || selected.type === "application/octet-stream")
              ? new File([selected], selected.name, { type: "application/pdf", lastModified: selected.lastModified })
              : selected);
          }} /></label>
          {file ? <button className="button button-secondary" type="button" disabled={saving} onClick={clearSourceFile}>Quitar</button> : null}
        </div>
        <label className="wide"><span>Observaciones</span><textarea name="observations" rows={4} /></label>
        <label className="checkbox-field"><input name="portalVisible" type="checkbox" /> Visible para el proveedor según su empresa y sucursal</label>
      </div>
      <div className="configuration-actions"><button className="button button-secondary" onClick={closeCapture} type="button">Cancelar</button><button className="button button-primary" disabled={saving} type="submit">{saving ? "Guardando…" : "Guardar resultado"}</button></div>
    </form> : null}
    {notice ? <div className="form-success"><CheckCircle2 size={16} /> {notice}</div> : null}
    {!preview && (error || directory.error) ? <div className="form-error" role="alert">{error || directory.error}</div> : null}
    {directory.loading ? <div className="access-empty"><CalendarClock size={22} /><p>Consultando evaluaciones y auditorías…</p></div> : <div className="quality-table-wrap"><table className="quality-table"><thead><tr><th>Fecha / tipo</th><th>Proveedor</th><th>Resultado</th><th>Evaluador</th><th>Archivo fuente</th><th>Portal</th></tr></thead><tbody>{directory.assessments.map((assessment) => <tr key={assessment.id}><td><strong>{formatDate(assessment.assessmentDate)}</strong><small>{supplierAssessmentTypeLabel(assessment.assessmentType)}</small></td><td>{assessment.supplierName}<small>{assessment.siteName ?? assessment.supplierCode}</small></td><td><strong>{assessment.score === undefined ? "Sin puntuación" : `${assessment.score}%`}</strong><small>{assessment.classification ?? "Sin clasificación"}</small></td><td>{assessment.evaluatorName ?? "No especificado"}</td><td><div className="assessment-file-actions"><button className="evidence-link" onClick={() => { setError(""); setPreview(assessment); }} type="button"><FileText size={14} /> Vista previa</button>{assessment.sourceFile ? <><button className="evidence-link" onClick={() => openFile(assessment)} type="button"><Eye size={14} /> Ver</button><button className="evidence-link" onClick={() => void downloadFile(assessment)} type="button"><Download size={14} /> Descargar</button></> : null}</div><small>{assessment.sourceFile?.name ?? "Sin archivo"}</small></td><td><span className={`quality-state ${assessment.portalVisible ? "success" : "neutral"}`}>{assessment.portalVisible ? "Visible" : "Interno"}</span></td></tr>)}{!directory.assessments.length ? <tr><td colSpan={6}><div className="access-empty"><FileSpreadsheet size={22} /><p>No hay resultados registrados.</p></div></td></tr> : null}</tbody></table></div>}
    {preview && !viewer ? <div className="quality-modal-backdrop" role="presentation" onMouseDown={() => setPreview(null)}><section className="quality-modal assessment-preview-modal" role="dialog" aria-modal="true" aria-labelledby="assessment-preview-title" onMouseDown={(event) => event.stopPropagation()}><header><div><span>{preview.supplierCode}</span><h3 id="assessment-preview-title">{supplierAssessmentTypeLabel(preview.assessmentType)}</h3></div><button className="icon-button" onClick={() => setPreview(null)} title="Cerrar" type="button"><X size={16} /></button></header><div className="assessment-preview-content"><dl><div><dt>Proveedor</dt><dd>{preview.supplierName}{preview.siteName ? ` · ${preview.siteName}` : ""}</dd></div><div><dt>Fecha</dt><dd>{formatDate(preview.assessmentDate)}</dd></div><div><dt>Resultado</dt><dd>{preview.score === undefined ? "Sin puntuación" : `${preview.score}%`}</dd></div><div><dt>Clasificación</dt><dd>{preview.classification ?? "Sin clasificación"}</dd></div><div><dt>Evaluador</dt><dd>{preview.evaluatorName ?? "No especificado"}</dd></div><div><dt>Archivo</dt><dd>{preview.sourceFile?.name ?? "Sin archivo"}</dd></div></dl>{preview.observations ? <p>{preview.observations}</p> : null}</div>{error ? <div className="form-error" role="alert">{error}</div> : null}<footer>{preview.sourceFile ? <><button className="button button-secondary" onClick={() => openFile(preview)} type="button"><Eye size={14} /> Ver</button><button className="button button-secondary" onClick={() => void downloadFile(preview)} type="button"><Download size={14} /> Descargar</button></> : null}<button className="button button-primary" onClick={() => setPreview(null)} type="button">Cerrar</button></footer></section></div> : null}
    {viewer}
  </section>;
}

function SupplierAssessmentHistory({ supplierId, canOpen }: { supplierId: string; canOpen: boolean }) {
  const directory = useSupplierAssessments(true, supplierId);
  const [error, setError] = useState("");
  const { openFile, downloadFile, viewer } = useAssessmentAttachment(setError);
  const records = directory.assessments.filter(record => record.supplierId === supplierId);

  return <section className="party-detail-section">
    <h4>Evaluaciones registradas</h4>
    {error && <p className="form-error" role="alert">{error}</p>}
    {directory.error ? <p role="alert">{directory.error}</p>
      : directory.loading ? <p>Consultando evaluaciones…</p>
      : !records.length ? <p>Sin evaluaciones registradas.</p>
      : <div className="quality-table-wrap">
        <table className="quality-table">
          <thead><tr><th>Fecha / tipo</th><th>Proveedor</th><th>Resultado</th><th>Informe</th></tr></thead>
          <tbody>{records.map(record => <tr key={record.id}>
            <td><strong>{formatDate(record.assessmentDate)}</strong><small>{supplierAssessmentTypeLabel(record.assessmentType)}</small></td>
            <td>{record.supplierName}{record.siteName && <small>{record.siteName}</small>}</td>
            <td><strong>{record.score == null ? "Sin puntuación" : `${record.score}%`}</strong><small>{record.classification ?? "Sin clasificación"}</small></td>
            <td>{!canOpen ? "—" : record.sourceFile ? <>
              <div className="assessment-file-actions">
                <button className="evidence-link" type="button" onClick={() => openFile(record)}><Eye size={14} /> Ver</button>
                <button className="evidence-link" type="button" onClick={() => void downloadFile(record)}><Download size={14} /> Descargar</button>
              </div>
              <small>{record.sourceFile.name}</small>
            </> : "Sin archivo"}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    {viewer}
  </section>;
}

function officialReport(report: RncpReport) {
  return report.origin === "historical" || report.status !== "draft";
}

function toSupplierQualityRecord(company: ExternalCompany, reports: RncpReport[]): SupplierQualityRecord {
  const companyReports=reports.filter(officialReport);
  return {
    id: company.id,
    code: company.code,
    name: company.name,
    category: company.category ?? "Sin categoría",
    rncpTotal: companyReports.length,
    rncpClosed: companyReports.filter((report) => reportOperationalState(report) === "closed").length,
    rncpLate: companyReports.filter((report) => reportOperationalState(report) === "late").length,
    rncpOpen: companyReports.filter((report) => ["open","in_process","unattended","validation"].includes(reportOperationalState(report))).length,
    effectiveness: supplierRncpEffectiveness(companyReports, company.id).percent,
    auditRequired: true,
    nextAudit: null,
  };
}

function summarizeRncp(reports: RncpReport[]) {
  return {
    total: reports.filter(officialReport).length,
    draft: reports.filter((report) => reportOperationalState(report) === "draft").length,
    submitted: reports.filter((report) => ["open","unattended","validation"].includes(reportOperationalState(report))).length,
    inProgress: reports.filter((report) => reportOperationalState(report) === "in_process").length,
    late: reports.filter((report) => reportOperationalState(report) === "late").length,
    closed: reports.filter((report) => reportOperationalState(report) === "closed").length,
  };
}

function valuesFromReport(report?: RncpReport): RncpDraftInput {
  return report ? {
    supplierId: report.supplierId, siteId: report.siteId, reportDate: report.reportDate,
    materialOrService: report.materialOrService, classification: report.classification,
    findingType: report.findingType, rejectedQuantity: report.rejectedQuantity?.toString(),
    description: report.description, immediateDisposition: report.immediateDisposition,
    responseDueDate: report.responseDueDate, responsibleName: report.responsibleName,
    portalVisible: report.portalVisible,
  } : { portalVisible: true };
}

function formatDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));
}
