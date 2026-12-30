"use client";

import { businessPeriod, liveValue, readingAt, type LiveReading } from "@/lib/indicators/live-quality";
import { LiveReadingDetail } from "./live-reading";
import "./indicator-objective.css";

import {
  ArrowLeft,
  BarChart3,
  CalendarClock,
  CalendarRange,
  CheckCircle2,
  CircleAlert,
  Download,
  Eye,
  FileCheck2,
  Gauge,
  LockKeyhole,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings2,
  Sheet,
  Trash2,
  X,
} from "lucide-react";
import { FormEvent, type ReactNode, useEffect, useMemo, useState } from "react";

import {
  buildDefaultEvaluationRules,
  buildQuarterSchedule,
  evaluateConfiguredIndicator,
  formatIndicatorValue,
  getIndicatorScheduleDate,
  getIndicatorScore,
  getIndicatorProcessIds,
  parseIndicatorMetric,
  quarters,
  statusLabels,
  type ConfiguredIndicator,
  type IndicatorResultRecord,
  type IndicatorResults,
  type IndicatorStatus,
  type Quarter,
} from "@/lib/indicator-data";
import {
  ALL_INDICATOR_AREAS,
  canManageIndicatorCatalog,
  canUpdateIndicatorResult,
  getIndicatorCaptureDenialMessage,
  getIndicatorCaptureDenialReason,
  getDefaultIndicatorArea,
  getAccessibleIndicators,
  matchesIndicatorArea,
} from "@/lib/indicator-access";
import { isAdministrator, isDemoSession, type ActiveSession } from "@/lib/session-data";
import { QUALITY_OBJECTIVES } from "@/lib/indicators/quality-objectives";
import { persistIndicatorObjective } from "@/lib/indicators/indicator-repository";
import { EvidenceManager } from "@/components/evidence/evidence-manager";
import type { AttachmentRecord } from "@/lib/attachment-storage";
import type { IndicatorResultInput } from "@/lib/indicators/indicator-types";
import {
  buildDefaultCaptureWindows,
  businessDateBoundary,
  formatBusinessDate,
  formatBusinessDateInput,
  formatBusinessWindow,
  getIndicatorWindowState,
  type IndicatorWindowState,
} from "@/lib/indicators/indicator-windows";

type IndicatorView = "dashboard" | "sheet" | "pending" | "catalog" | "submission";

interface SubmissionSelection {
  from: "sheet" | "pending";
  indicatorId: string;
  quarter: Quarter;
  year: number;
}

const quarterLabels: Record<Quarter, string> = {
  Q1: "T1 · Ene–Mar",
  Q2: "T2 · Abr–Jun",
  Q3: "T3 · Jul–Sep",
  Q4: "T4 · Oct–Dic",
};

const windowStateLabels: Record<IndicatorWindowState, string> = {
  scheduled: "Programado",
  open: "Abierto",
  closed: "Cerrado",
};

interface IndicatorsModuleProps {
  initialYear?: number;
  captureDaysAfterClose: number;
  definitions: ConfiguredIndicator[];
  error: string;
  focusId?: string;
  loading: boolean;
  results: IndicatorResults;
  onDefinitionDelete: (indicatorId: string) => Promise<void>;
  onDefinitionSave: (indicator: ConfiguredIndicator) => Promise<void>;
  onRefresh: () => Promise<void>;
  onResultSave: (input: IndicatorResultInput) => Promise<void>;
  onSettingsSave: (captureDaysAfterClose: number) => Promise<void>;
  saving: boolean;
  session: ActiveSession;
}

export function IndicatorsModule({
  initialYear = businessPeriod().year,
  captureDaysAfterClose,
  definitions,
  error,
  focusId,
  loading,
  results,
  onDefinitionDelete,
  onDefinitionSave,
  onRefresh,
  onResultSave,
  onSettingsSave,
  saving,
  session,
}: IndicatorsModuleProps) {
  const canManageCatalog = canManageIndicatorCatalog(session);
  const [view, setView] = useState<IndicatorView>(focusId ? "sheet" : "dashboard");
  const [year, setYear] = useState(initialYear);
  const [selectedArea, setArea] = useState<string>();
  const [query, setQuery] = useState(focusId ?? "");
  const [dashboardQuarter, setDashboardQuarter] = useState<Quarter>(() => businessPeriod().quarter);
  const [pendingQuarter, setPendingQuarter] = useState<Quarter>(() => businessPeriod().quarter);
  const [submission, setSubmission] = useState<SubmissionSelection | null>(null);
  const [editingObjective, setEditingObjective] = useState<ConfiguredIndicator | null>(null);
  const [objectiveChoice, setObjectiveChoice] = useState("");
  const [objectiveError, setObjectiveError] = useState("");
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [objectiveSaving, setObjectiveSaving] = useState(false);

  async function saveObjective() {
    if (!editingObjective?.updatedAt) { setObjectiveError("Recarga el indicador antes de guardar."); return; }
    if (!objectiveChoice && !confirmUnlink) { setConfirmUnlink(true); return; }
    setObjectiveSaving(true); setObjectiveError("");
    try { await persistIndicatorObjective(editingObjective.id, editingObjective.updatedAt, objectiveChoice); await onRefresh(); setEditingObjective(null); }
    catch (cause) { setObjectiveError(cause instanceof Error ? cause.message : "No se guardó el objetivo."); }
    finally { setObjectiveSaving(false); }
  }

  useEffect(() => {
    void onRefresh();
  }, [onRefresh]);

  const accessibleDefinitions = useMemo(
    () => getAccessibleIndicators(session, definitions),
    [definitions, session],
  );
  const areas = useMemo(() => {
    const assignedAreas = Array.from(new Set(accessibleDefinitions.map((indicator) => indicator.area)));
    return canManageCatalog ? [ALL_INDICATOR_AREAS, ...assignedAreas] : assignedAreas;
  }, [accessibleDefinitions, canManageCatalog]);
  // El departamento puede no coincidir con las áreas de los procesos autorizados.
  // Resolver el filtro al recibir los indicadores evita mantener una selección inexistente.
  const focusedArea = focusId
    ? accessibleDefinitions.find((indicator) => indicator.id === focusId)?.area
    : undefined;
  const preferredArea = getDefaultIndicatorArea(session, focusedArea);
  const area = [selectedArea, preferredArea].find(
    (value) => value !== undefined && areas.includes(value),
  ) ?? areas[0] ?? "";

  const visibleIndicators = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("es");
    return accessibleDefinitions.filter(
      (indicator) =>
        matchesIndicatorArea(session, indicator, area) &&
        (!normalized || [indicator.id, indicator.name, indicator.leader, indicator.description].some((value) => value.toLocaleLowerCase("es").includes(normalized))),
    );
  }, [accessibleDefinitions, area, query, session]);

  function openSubmission(indicatorId: string, selectedYear: number, quarter: Quarter) {
    if (!accessibleDefinitions.some((indicator) => indicator.id === indicatorId)) return;
    setSubmission({ indicatorId, year: selectedYear, quarter, from: view === "sheet" ? "sheet" : "pending" });
    setView("submission");
  }

  function changeYear(nextYear: number) {
    setYear(nextYear);
  }

  return (
    <>
      <section className="module-heading indicator-module-heading">
        <div>
          <p className="module-kicker">Planeación y desempeño</p>
          <h2>Objetivos e indicadores</h2>
          <p>Seguimiento trimestral basado en la sábana F-SGC-29.</p>
        </div>
        <div className="indicator-heading-actions">
          <span><Settings2 size={16} /> {loading ? "…" : accessibleDefinitions.length} indicadores</span>
          <button className="button button-secondary" disabled={loading || saving} type="button" onClick={() => void onRefresh()}>
            <RefreshCw className={loading ? "spin" : ""} size={16} /> Actualizar
          </button>
          {canManageCatalog ? (
            <button className="button button-primary" type="button" onClick={() => setView("catalog")}>
              <Settings2 size={17} /> Administrar indicadores
            </button>
          ) : null}
        </div>
      </section>

      {error ? <div className="form-error" role="alert">No fue posible actualizar los indicadores. <button type="button" onClick={() => void onRefresh()}>Reintentar</button></div> : null}
      {loading ? <div className="indicator-workspace-panel"><LoaderCircle className="spin" size={20} /> Actualizando indicadores y permisos…</div> : null}

      {view !== "catalog" && view !== "submission" ? (
        <div className="indicator-view-tabs" aria-label="Vistas de objetivos e indicadores">
          <button className={view === "dashboard" ? "active" : ""} type="button" onClick={() => setView("dashboard")}><Gauge size={16} /> Dashboard</button>
          <button className={view === "sheet" ? "active" : ""} type="button" onClick={() => setView("sheet")}><Sheet size={16} /> Sábana anual</button>
          <button className={view === "pending" ? "active" : ""} type="button" onClick={() => setView("pending")}><CalendarClock size={16} /> Pendientes de captura</button>
        </div>
      ) : null}

      {!loading && !error && view === "dashboard" ? <IndicatorDashboard area={area} areas={areas} indicators={visibleIndicators} onAreaChange={setArea} onQueryChange={setQuery} onQuarterChange={setDashboardQuarter} onYearChange={changeYear} query={query} quarter={dashboardQuarter} results={results} year={year} /> : null}
      {!loading && !error && view === "sheet" ? <IndicatorSheet area={area} areas={areas} indicators={visibleIndicators} onAreaChange={setArea} onEditObjective={(indicator) => { setEditingObjective(indicator); setConfirmUnlink(false); setObjectiveChoice(indicator.qualityObjective); setObjectiveError(""); }} onOpenSubmission={openSubmission} onQueryChange={setQuery} onYearChange={changeYear} query={query} results={results} session={session} year={year} /> : null}
      {editingObjective && <div className="quality-modal-backdrop" role="presentation">
        <section className="quality-modal indicator-objective-editor" role="dialog" aria-modal="true" aria-label="Editar objetivo vinculado"
          onKeyDown={e => { if (e.key === "Escape" && !objectiveSaving) setEditingObjective(null); }}>
          <header><div><span>{editingObjective.id}</span><h3>Editar objetivo vinculado</h3></div>
            <button className="icon-button" aria-label="Cerrar" type="button" disabled={objectiveSaving} onClick={() => setEditingObjective(null)}><X size={17} /></button></header>
          <div>
            <strong>{editingObjective.name}</strong>
            <label><span>Objetivo de calidad</span>
              <select autoFocus value={objectiveChoice} disabled={objectiveSaving} onChange={event => {
                setObjectiveChoice(event.target.value); setConfirmUnlink(false); setObjectiveError("");
              }}>
                <option value="">Sin objetivo vinculado</option>
                {QUALITY_OBJECTIVES.map(objective => <option key={objective} value={objective}>{objective}</option>)}
              </select>
            </label>
            <p>{objectiveChoice || (confirmUnlink ? "¿Quitar el objetivo vinculado a este indicador? Los resultados se conservarán." : "Este indicador quedará sin objetivo vinculado.")}</p>
            {objectiveError && <p role="alert" className="form-error">{objectiveError}</p>}
          </div>
          <footer>
            <button className="button button-secondary" type="button" disabled={objectiveSaving} onClick={() => setEditingObjective(null)}>Cancelar</button>
            <button className={confirmUnlink ? "button button-danger" : "button button-primary"} type="button" disabled={objectiveSaving || objectiveChoice === editingObjective.qualityObjective} onClick={() => void saveObjective()}>{confirmUnlink ? "Quitar vínculo" : "Guardar vínculo"}</button>
          </footer>
        </section>
      </div>}
      {!loading && !error && view === "pending" ? <PendingIndicators area={area} areas={areas} indicators={visibleIndicators.filter(item => !readingAt(item.live, year, pendingQuarter))} onAreaChange={setArea} onOpenSubmission={openSubmission} onQueryChange={setQuery} onQuarterChange={setPendingQuarter} onYearChange={changeYear} query={query} quarter={pendingQuarter} results={results} session={session} year={year} /> : null}
      {view === "catalog" && canManageCatalog ? <IndicatorCatalogManager captureDaysAfterClose={captureDaysAfterClose} definitions={definitions} key={`catalog-${captureDaysAfterClose}`} onBack={() => setView("dashboard")} onDefinitionDelete={onDefinitionDelete} onDefinitionSave={onDefinitionSave} onSettingsSave={onSettingsSave} saving={saving} year={year} /> : null}
      {!loading && !error && view === "submission" && submission && accessibleDefinitions.some((indicator) => indicator.id === submission.indicatorId) ? (
        <IndicatorSubmission
          indicator={accessibleDefinitions.find((item) => item.id === submission.indicatorId) ?? accessibleDefinitions[0]}
          onBack={() => setView(submission.from)}
          onResult={(record) => onResultSave({ indicatorId: submission.indicatorId, year: submission.year, quarter: submission.quarter, value: record.value, comments: record.comments, evidenceFileId: record.evidenceFileId, adminOverrideReason: record.adminOverrideReason })}
          quarter={submission.quarter}
          record={getIndicatorRecord(results, submission.indicatorId, submission.year, submission.quarter)}
          session={session}
          year={submission.year}
        />
      ) : null}
    </>
  );
}

interface SharedViewProps {
  area: string;
  areas: string[];
  indicators: ConfiguredIndicator[];
  onAreaChange: (area: string) => void;
  onQueryChange: (query: string) => void;
  onYearChange: (year: number) => void;
  query: string;
  results: IndicatorResults;
  year: number;
}

function IndicatorDashboard({ area, areas, indicators, onAreaChange, onQueryChange, onQuarterChange, onYearChange, query, quarter, results, year }: SharedViewProps & { quarter: Quarter; onQuarterChange: (quarter: Quarter) => void }) {
  const statusCounts = countStatuses(indicators, results, year, quarter);
  const uploaded = indicators.length - statusCounts.not_uploaded - statusCounts.pending;
  const compliance = uploaded === 0 ? "Sin captura" : Math.round((statusCounts.compliant / uploaded) * 100) + "%";
  const groups = groupIndicators(indicators);

  return (
    <section className="indicator-workspace-panel">
      <IndicatorToolbar area={area} areas={areas} onAreaChange={onAreaChange} onQueryChange={onQueryChange} onYearChange={onYearChange} query={query} year={year}>
        <select aria-label="Trimestre del dashboard" value={quarter} onChange={(event) => onQuarterChange(event.target.value as Quarter)}>{quarters.map((item) => <option key={item} value={item}>{quarterLabels[item]}</option>)}</select>
      </IndicatorToolbar>
      <div className="indicator-summary-strip" aria-label="Resumen del trimestre">
        <div className="indicator-summary-main"><BarChart3 size={20} /><span><strong>{compliance}</strong><small>cumplimiento · {quarterLabels[quarter]}</small></span></div>
        <StatusSummary status="compliant" value={statusCounts.compliant} />
        <StatusSummary status="marginal" value={statusCounts.marginal} />
        <StatusSummary status="noncompliant" value={statusCounts.noncompliant} />
        <StatusSummary status="not_uploaded" value={statusCounts.not_uploaded} />
      </div>
      <header className="indicator-section-header"><div><p className="module-kicker">Lectura por métrica</p><h3>{formatIndicatorArea(area)}</h3></div><IndicatorLegend compact /></header>
      {groups.map((group) => (
        <section className="indicator-process-group" key={group.area}>
          <header><div><strong>{group.area}</strong><small>{group.items[0]?.processId}</small></div><span>{group.items.length} indicadores</span></header>
          <div className="gauge-grid">
            {group.items.map((indicator) => {
              const record = getIndicatorRecord(results, indicator.id, year, quarter);
              const rule = parseIndicatorMetric(indicator.metric);
              const status = record?.evaluationStatus ?? evaluateConfiguredIndicator(indicator, record?.value, year, quarter);
              return <IndicatorGauge live={readingAt(indicator.live, year, quarter)} indicator={indicator} key={indicator.id} rule={rule} status={status} value={record?.value} />;
            })}
          </div>
        </section>
      ))}
      {indicators.length === 0 ? <EmptyIndicators /> : null}
    </section>
  );
}

function IndicatorSheet({ area, areas, indicators, onAreaChange, onEditObjective, onOpenSubmission, onQueryChange, onYearChange, query, results, session, year }: SharedViewProps & { onEditObjective: (indicator: ConfiguredIndicator) => void; onOpenSubmission: (id: string, year: number, quarter: Quarter) => void; session: ActiveSession }) {
  function exportCsv() {
    const header = ["Código", "Área", "Objetivo de calidad", "KPI", "Líder", "Métrica", ...quarters];
    const rows = indicators.map((indicator) => {
      const rule = parseIndicatorMetric(indicator.metric);
      return [indicator.id, indicator.area, indicator.qualityObjective, indicator.name, indicator.leader, indicator.metric, ...quarters.map((quarter) => {
        const live = readingAt(indicator.live, year, quarter);
        return live ? liveValue(live) : formatIndicatorValue(getIndicatorRecord(results, indicator.id, year, quarter)?.value, rule);
      })];
    });
    const csv = [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `sabana-indicadores-${year}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="indicator-workspace-panel">
      <IndicatorToolbar area={area} areas={areas} onAreaChange={onAreaChange} onQueryChange={onQueryChange} onYearChange={onYearChange} query={query} year={year}><button className="button button-secondary indicator-export" type="button" onClick={exportCsv}><Download size={16} /> Exportar CSV</button></IndicatorToolbar>
      <div className="indicator-sheet-title"><div><p className="module-kicker">Calendario trimestral</p><h3>Sábana de indicadores {year}</h3><p>Cada celda abre únicamente el expediente de ese indicador y trimestre.</p></div><IndicatorLegend /></div>
      <div className="indicator-table-wrap">
        <table className="indicator-table">
          <thead><tr><th>Código</th><th>Área</th><th>Objetivo de calidad</th><th>KPI</th><th>Líder</th><th>Métrica</th><th>Periodo</th>{quarters.map((quarter) => <th key={quarter}>{quarterLabels[quarter]}</th>)}<th>Descripción</th></tr></thead>
          <tbody>
            {groupIndicators(indicators).flatMap((group) => [
              <tr className="indicator-table-process-row" key={`group-${group.area}`}><td colSpan={12}><strong>{group.area}</strong><span>{group.items[0]?.processId} · {group.items.length} indicadores</span></td></tr>,
              ...group.items.map((indicator) => {
                const rule = parseIndicatorMetric(indicator.metric);
                return (
                  <tr key={indicator.id}>
                    <td><code>{indicator.id}</code></td><td><strong>{indicator.area}</strong><small>{indicator.processId}</small></td><td>{indicator.qualityObjective || "Sin vínculo definido"}{!isDemoSession(session) && canUpdateIndicatorResult(session, indicator) ? <button className="button button-secondary" type="button" onClick={() => onEditObjective(indicator)}>Editar objetivo vinculado</button> : null}</td><td><strong>{indicator.name}</strong></td><td>{indicator.leader}</td><td><span className="indicator-metric-cell">{indicator.metric}</span></td><td>{indicator.period}</td>
                    {quarters.map((quarter) => {
                      const record = getIndicatorRecord(results, indicator.id, year, quarter);
                      const status = record?.evaluationStatus ?? evaluateConfiguredIndicator(indicator, record?.value, year, quarter);
                      const live = readingAt(indicator.live, year, quarter);
                      return <td className={`quarter-result-cell quarter-result-${status}`} key={quarter}><button type="button" title={`Abrir ${indicator.name}, ${quarterLabels[quarter]}`} onClick={() => onOpenSubmission(indicator.id, year, quarter)}><strong>{live ? liveValue(live) : formatIndicatorValue(record?.value, rule)}</strong><small>{live?.value === null ? "Automático" : (live ? "En vivo · " : "") + statusLabels[status]}</small></button></td>;
                    })}
                    <td>{indicator.description}</td>
                  </tr>
                );
              }),
            ])}
          </tbody>
        </table>
      </div>
      {indicators.length === 0 ? <EmptyIndicators /> : null}
    </section>
  );
}

function PendingIndicators({ area, areas, indicators, onAreaChange, onOpenSubmission, onQueryChange, onQuarterChange, onYearChange, query, quarter, results, session, year }: SharedViewProps & { quarter: Quarter; onQuarterChange: (quarter: Quarter) => void; onOpenSubmission: (id: string, year: number, quarter: Quarter) => void; session: ActiveSession }) {
  return (
    <section className="indicator-workspace-panel">
      <IndicatorToolbar area={area} areas={areas} onAreaChange={onAreaChange} onQueryChange={onQueryChange} onYearChange={onYearChange} query={query} year={year}><select aria-label="Trimestre pendiente" value={quarter} onChange={(event) => onQuarterChange(event.target.value as Quarter)}>{quarters.map((item) => <option key={item} value={item}>{quarterLabels[item]}</option>)}</select></IndicatorToolbar>
      <div className="capture-title-band"><div><p className="module-kicker">Captura manual</p><h3>Pendientes · {quarterLabels[quarter]} de {year}</h3><p>Abre un indicador para consultar su fecha y registrar únicamente ese resultado.</p></div><span>{indicators.filter((indicator) => !getIndicatorRecord(results, indicator.id, year, quarter)).length} pendientes</span></div>
      <div className="indicator-pending-groups">
        {groupIndicators(indicators).map((group) => (
          <section className="indicator-pending-group" key={group.area}>
            <header><div><strong>{group.area}</strong><small>{group.items[0]?.processId}</small></div><span>{group.items.length}</span></header>
            {group.items.map((indicator) => {
              const record = getIndicatorRecord(results, indicator.id, year, quarter);
              const status = record?.evaluationStatus ?? evaluateConfiguredIndicator(indicator, record?.value, year, quarter);
              const captureWindow = indicator.captureWindows?.[String(year)]?.[quarter];
              const windowState = getIndicatorWindowState(captureWindow);
              const denialReason = getIndicatorCaptureDenialReason(session, indicator, year, quarter);
              const availabilityLabel = denialReason === "permission"
                ? "Sin permiso"
                : denialReason === "process"
                  ? "Fuera de alcance"
                  : denialReason === "window"
                    ? "Periodo cerrado"
                    : isAdministrator(session) ? "Captura admin" : "Disponible hoy";
              return (
                <button className="indicator-pending-row" key={indicator.id} type="button" onClick={() => onOpenSubmission(indicator.id, year, quarter)}>
                  <span><strong>{indicator.name}</strong><small>{indicator.id} · {indicator.leader}</small></span>
                  <span><CalendarClock size={15} /><small>{windowState === "open" ? "Captura disponible hasta" : windowState === "closed" ? "Periodo cerrado el" : "Disponible"}</small><strong>{windowState === "open" || windowState === "closed" ? formatBusinessDate(captureWindow?.closesAt ?? "") : formatBusinessWindow(captureWindow)}</strong></span>
                  <span className={`indicator-status indicator-status-${status}`}>{record ? statusLabels[status] : availabilityLabel}</span>
                  <Eye size={17} />
                </button>
              );
            })}
          </section>
        ))}
      </div>
      {indicators.length === 0 ? <EmptyIndicators /> : null}
    </section>
  );
}

function IndicatorSubmission({ indicator, onBack, onResult, quarter, record, session, year }: { indicator: ConfiguredIndicator; onBack: () => void; onResult: (record: IndicatorResultRecord) => Promise<void>; quarter: Quarter; record?: IndicatorResultRecord; session: ActiveSession; year: number }) {
  const [evidence, setEvidence] = useState<AttachmentRecord[]>([]);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const rule = parseIndicatorMetric(indicator.metric);
  const status = record?.evaluationStatus ?? evaluateConfiguredIndicator(indicator, record?.value, year, quarter);
  const administrativeOverride = isAdministrator(session);
  const denialReason = getIndicatorCaptureDenialReason(session, indicator, year, quarter);
  const editable = denialReason === null;
  const denialMessage = getIndicatorCaptureDenialMessage(denialReason);
  const captureWindow = indicator.captureWindows?.[String(year)]?.[quarter];
  const windowState = getIndicatorWindowState(captureWindow);
  const administrativeOutsideWindow = administrativeOverride && windowState !== "open";
  const evidenceProcessId = administrativeOverride
    ? indicator.processId
    : getIndicatorProcessIds(indicator).find((processId) => session.assignedProcessIds.includes(processId)) ?? indicator.processId;

  const live = readingAt(indicator.live, year, quarter);
  if (live) return (
    <section className="indicator-workspace-panel indicator-submission-panel">
      <header className="indicator-submission-header">
        <button className="icon-button" type="button" aria-label="Volver" onClick={onBack}><ArrowLeft size={18} /></button>
        <div><p className="module-kicker">{indicator.id} · {quarterLabels[quarter]} de {year}</p>
          <h3>{indicator.name}</h3><p>Meta {indicator.metric} · {indicator.leader}</p></div>
        {live.value !== null && <span className={`indicator-status indicator-status-${status}`}>{statusLabels[status]}</span>}
      </header>
      <LiveReadingDetail reading={live} />
      <div className="indicator-capture-window available"><RefreshCw size={18} />
        <div><strong>Actualización automática</strong>
          <p>{live.source === "metrology"
            ? "Se divide el número de equipos con último resultado aceptado y vigente entre todos los equipos activos, incluidos los patrones."
            : "Se incluyen reclamos abiertos y cerrados por fecha de recepción. Se excluyen cancelados. Los A3 de reclamo sin vínculo cuentan por su fecha de registro. Los vinculados se cuentan solo en el listado."}</p>
        </div>
      </div>
    </section>
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable) return;
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setSaveError("");
    try {
      await onResult({
        value: Number(form.get("value")),
        comments: String(form.get("comments") ?? "").trim(),
        adminOverrideReason: administrativeOutsideWindow
          ? String(form.get("adminOverrideReason") ?? "").trim()
          : undefined,
        evidenceFileId: evidence[0]?.id ?? record?.evidenceFileId,
        evidenceName: evidence[0]?.originalName ?? record?.evidenceName,
        evidenceSize: evidence[0]?.sizeBytes ?? record?.evidenceSize,
        submittedAt: new Date().toISOString(),
        submittedBy: session.name,
      });
      setSaved(true);
    } catch (error) {
      setSaved(false);
      setSaveError(error instanceof Error ? error.message : "No fue posible guardar el resultado.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="indicator-workspace-panel indicator-submission-panel">
      <header className="indicator-submission-header">
        <button className="icon-button" type="button" title="Volver" onClick={onBack}><ArrowLeft size={18} /></button>
        <div><p className="module-kicker">Expediente individual</p><h3>{indicator.name}</h3><p>{indicator.id} · {indicator.area} · {quarterLabels[quarter]} de {year}</p></div>
        <span className={`indicator-status indicator-status-${status}`}>{statusLabels[status]}</span>
      </header>
      <div className="indicator-submission-facts">
        <div><small>Métrica</small><strong>{indicator.metric}</strong></div><div><small>Responsable</small><strong>{indicator.leader}</strong></div><div><small>Apertura</small><strong>{formatBusinessDate(captureWindow?.opensAt ?? "")}</strong></div><div><small>Cierre</small><strong>{formatBusinessDate(captureWindow?.closesAt ?? "")}</strong></div>
      </div>
      <section className={`indicator-capture-window ${editable ? "available" : "locked"}`}>
        {editable ? <CheckCircle2 size={19} /> : <LockKeyhole size={19} />}
        <div><strong>{administrativeOutsideWindow ? "El periodo está cerrado. Estás realizando una modificación administrativa." : editable ? "Captura habilitada" : "Captura no disponible"}</strong><p>{administrativeOutsideWindow ? "La corrección quedará auditada y requiere un motivo obligatorio." : editable ? `Captura disponible hasta ${formatBusinessDate(captureWindow?.closesAt ?? "")}.` : denialMessage}</p></div>
      </section>
      <form className="indicator-single-form" onSubmit={submit}>
        <label><span>Resultado trimestral</span><div className="indicator-value-input"><input defaultValue={record?.value ?? ""} disabled={!editable} min="0" name="value" required step="any" type="number" /><span>{rule.unit === "percent" ? "%" : rule.unit === "weeks" ? "sem" : "valor"}</span></div><small>Se evaluará contra {indicator.metric}.</small></label>
        <label><span>Comentarios</span><textarea defaultValue={record?.comments ?? ""} disabled={!editable} name="comments" placeholder="Contexto del resultado, desviaciones o acciones relacionadas" rows={5} /></label>
        {administrativeOutsideWindow ? <label><span>Motivo de modificación administrativa</span><textarea name="adminOverrideReason" placeholder="Ej. Corrección autorizada de captura T3." required rows={3} /></label> : null}
        <EvidenceManager
          moduleId="indicators"
          onChange={setEvidence}
          permissions={{ read: true, add: editable, replace: editable, delete: administrativeOverride, history: true }}
          processId={evidenceProcessId}
          resourceKey={`${indicator.id}:${year}:${quarter}`}
          resourceType="indicator_result"
        />
        {record?.evidenceName && !record.evidenceFileId && !evidence.length ? <div className="indicator-existing-record"><FileCheck2 size={17} /><span><strong>Referencia previa: {record.evidenceName}</strong><small>El histórico conserva el nombre del archivo.</small></span></div> : null}
        {record ? <div className="indicator-existing-record"><FileCheck2 size={17} /><span><strong>Último registro manual</strong><small>{record.submittedBy} · {formatTimestamp(record.submittedAt)}</small></span></div> : null}
        {saveError ? <div className="form-error" role="alert">{saveError}</div> : null}
        <footer><p>{saved ? <><CheckCircle2 size={15} /> Resultado guardado y confirmado</> : <><CircleAlert size={15} /> No se cargará información automáticamente.</>}</p><button className="button button-primary" disabled={!editable || saving} type="submit">{saving ? <LoaderCircle className="spin" size={17} /> : <Save size={17} />} Guardar resultado</button></footer>
      </form>
    </section>
  );
}

function IndicatorCatalogManager({ captureDaysAfterClose, definitions, onBack, onDefinitionDelete, onDefinitionSave, onSettingsSave, saving, year }: { captureDaysAfterClose: number; definitions: ConfiguredIndicator[]; onBack: () => void; onDefinitionDelete: (indicatorId: string) => Promise<void>; onDefinitionSave: (indicator: ConfiguredIndicator) => Promise<void>; onSettingsSave: (days: number) => Promise<void>; saving: boolean; year: number }) {
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<ConfiguredIndicator | "new" | null>(null);
  const [deleting, setDeleting] = useState<ConfiguredIndicator | null>(null);
  const [saveError, setSaveError] = useState("");
  const [defaultDays, setDefaultDays] = useState(captureDaysAfterClose);
  const filtered = definitions.filter((indicator) => !query.trim() || [indicator.id, indicator.area, indicator.name, indicator.leader].some((value) => value.toLocaleLowerCase("es").includes(query.trim().toLocaleLowerCase("es"))));

  async function saveIndicator(indicator: ConfiguredIndicator) {
    setSaveError("");
    try {
      await onDefinitionSave(indicator);
      setEditing(null);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "No fue posible guardar el indicador.");
    }
  }

  async function deleteIndicator() {
    if (!deleting) return;
    setSaveError("");
    try {
      await onDefinitionDelete(deleting.id);
      setDeleting(null);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "No fue posible desactivar el indicador.");
    }
  }

  async function saveDefaultDays() {
    setSaveError("");
    try {
      await onSettingsSave(defaultDays);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "No fue posible guardar la configuración general.");
    }
  }

  return (
    <section className="indicator-workspace-panel indicator-catalog-panel">
      <header className="indicator-catalog-header"><button className="icon-button" type="button" title="Volver al dashboard" onClick={onBack}><ArrowLeft size={18} /></button><div><p className="module-kicker">Configuración administrativa</p><h3>Catálogo de indicadores</h3><p>Altas, responsables, métricas y fechas trimestrales de captura.</p></div><button className="button button-primary" type="button" onClick={() => setEditing("new")}><Plus size={17} /> Nuevo indicador</button></header>
      {saveError ? <div className="form-error" role="alert">{saveError}</div> : null}
      <div className="indicator-catalog-search indicator-default-window"><label><span>Días disponibles después del cierre</span><input max="90" min="1" onChange={(event) => setDefaultDays(Number(event.target.value))} type="number" value={defaultDays} /></label><span>Regla general para periodos nuevos · America/Mexico_City</span><button className="button button-secondary" disabled={saving || defaultDays < 1 || defaultDays > 90} onClick={() => void saveDefaultDays()} type="button"><Save size={16} /> Guardar regla general</button></div>
      <div className="indicator-catalog-search"><label className="panel-search indicator-search"><Search size={16} /><input aria-label="Buscar en catálogo" onChange={(event) => setQuery(event.target.value)} placeholder="Buscar indicador, proceso o responsable" value={query} /></label><span>{filtered.length} indicadores</span></div>
      <div className="indicator-catalog-groups">
        {groupIndicators(filtered).map((group) => <section className="indicator-catalog-group" key={group.area}><header><div><strong>{group.area}</strong><small>{group.items[0]?.processId}</small></div><span>{group.items.length}</span></header>{group.items.map((indicator) => <div className="indicator-catalog-row" key={indicator.id}><code>{indicator.id}</code><span><strong>{indicator.name}</strong><small>{indicator.leader} · {indicator.metric}</small><span className="indicator-rule-summary"><i className="rule-compliant">Cumple {indicator.evaluationRules.compliant}</i><i className="rule-marginal">Marginal {indicator.evaluationRules.marginal}</i><i className="rule-noncompliant">No cumple {indicator.evaluationRules.noncompliant}</i></span></span><span><small>{quarterLabels.Q3} {year}</small><strong>{formatScheduleDate(getIndicatorScheduleDate(indicator, year, "Q3"))}</strong></span><button className="icon-button" type="button" title={`Editar ${indicator.name}`} onClick={() => setEditing(indicator)}><Pencil size={16} /></button><button className="icon-button danger" type="button" title={`Eliminar ${indicator.name}`} onClick={() => setDeleting(indicator)}><Trash2 size={16} /></button></div>)}</section>)}
      </div>
      {editing ? <IndicatorEditor captureDaysAfterClose={captureDaysAfterClose} definitions={definitions} indicator={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSave={saveIndicator} saving={saving} year={year} /> : null}
      {deleting ? <div className="quality-modal-backdrop" role="presentation" onMouseDown={() => setDeleting(null)}><section className="quality-modal indicator-delete-modal" role="dialog" aria-modal="true" aria-labelledby="delete-indicator-title" onMouseDown={(event) => event.stopPropagation()}><header><div><span>{deleting.id}</span><h3 id="delete-indicator-title">Desactivar indicador</h3></div><button className="icon-button" type="button" title="Cerrar" onClick={() => setDeleting(null)}><X size={17} /></button></header><div className="indicator-delete-copy"><CircleAlert size={23} /><p>Se desactivará <strong>{deleting.name}</strong>. Sus periodos y resultados permanecerán almacenados.</p></div><footer><button className="button button-secondary" type="button" onClick={() => setDeleting(null)}>Cancelar</button><button className="button indicator-delete-button" disabled={saving} type="button" onClick={() => void deleteIndicator()}><Trash2 size={16} /> Desactivar</button></footer></section></div> : null}
    </section>
  );
}

function IndicatorEditor({ captureDaysAfterClose, definitions, indicator, onClose, onSave, saving, year }: { captureDaysAfterClose: number; definitions: ConfiguredIndicator[]; indicator: ConfiguredIndicator | null; onClose: () => void; onSave: (indicator: ConfiguredIndicator) => Promise<void>; saving: boolean; year: number }) {
  const nextId = `IND-${String(Math.max(0, ...definitions.map((item) => Number(item.id.replace(/\D/g, "")) || 0)) + 1).padStart(3, "0")}`;
  const defaults = indicator?.schedule[String(year)] ?? buildQuarterSchedule(year);
  const defaultWindows = indicator?.captureWindows?.[String(year)] ?? buildDefaultCaptureWindows(year, captureDaysAfterClose);
  const defaultRules = indicator?.evaluationRules ?? buildDefaultEvaluationRules(">=90%");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const processId = String(form.get("processId")).trim();
    const schedule = structuredClone(indicator?.schedule ?? { "2025": buildQuarterSchedule(2025), "2026": buildQuarterSchedule(2026) });
    schedule[String(year)] = Object.fromEntries(quarters.map((quarter) => [quarter, String(form.get(`schedule-${quarter}`))])) as Record<Quarter, string>;
    const captureWindows = structuredClone(indicator?.captureWindows ?? {});
    captureWindows[String(year)] = Object.fromEntries(quarters.map((quarter) => [quarter, {
      opensAt: businessDateBoundary(String(form.get(`opens-${quarter}`)), "start"),
      closesAt: businessDateBoundary(String(form.get(`closes-${quarter}`)), "end"),
    }])) as Record<Quarter, { opensAt: string; closesAt: string }>;
    void onSave({
      id: indicator?.id ?? nextId,
      sourceRow: indicator?.sourceRow ?? 0,
      processId,
      processIds: [...new Set([
        processId,
        ...String(form.get("processIds"))
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean),
      ])],
      area: String(form.get("area")).trim(),
      directionObjective: indicator?.directionObjective ?? "",
      directionMetric: indicator?.directionMetric ?? "",
      qualityObjective: String(form.get("qualityObjective")).trim(),
      name: String(form.get("name")).trim(),
      leader: String(form.get("leader")).trim(),
      metric: String(form.get("metric")).trim(),
      period: "Trimestral",
      description: String(form.get("description")).trim(),
      evaluationRules: {
        compliant: String(form.get("rule-compliant")).trim(),
        marginal: String(form.get("rule-marginal")).trim(),
        noncompliant: String(form.get("rule-noncompliant")).trim(),
      },
      schedule: { ...schedule },
      captureWindows,
    });
  }

  return (
    <div className="quality-modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="quality-modal indicator-editor-modal" role="dialog" aria-modal="true" aria-labelledby="indicator-editor-title" onMouseDown={(event) => event.stopPropagation()}>
        <header><div><span>{indicator?.id ?? nextId}</span><h3 id="indicator-editor-title">{indicator ? "Editar indicador" : "Nuevo indicador"}</h3></div><button className="icon-button" type="button" title="Cerrar" onClick={onClose}><X size={17} /></button></header>
        <form onSubmit={submit}>
          <div className="indicator-editor-grid"><label><span>Proceso o área</span><input defaultValue={indicator?.area ?? ""} name="area" required /></label><label><span>Proceso principal</span><input defaultValue={indicator?.processId ?? ""} name="processId" required /></label><label className="span-2"><span>Procesos relacionados</span><input defaultValue={indicator ? getIndicatorProcessIds(indicator).join(", ") : ""} name="processIds" placeholder="Ej. P-13, P-15" required /></label><label className="span-2"><span>Nombre del indicador</span><input defaultValue={indicator?.name ?? ""} name="name" required /></label><label><span>Responsable</span><input defaultValue={indicator?.leader ?? ""} name="leader" required /></label><label><span>Métrica</span><input defaultValue={indicator?.metric ?? ""} name="metric" placeholder="Ej. ≥90%" required /></label><label className="span-2"><span>Objetivo de calidad</span><select defaultValue={indicator?.qualityObjective ?? ""} name="qualityObjective"><option value="">Sin vínculo definido</option>{QUALITY_OBJECTIVES.map((objective) => <option key={objective} value={objective}>{objective}</option>)}</select></label><label className="span-2"><span>Descripción</span><textarea defaultValue={indicator?.description ?? ""} name="description" required rows={3} /></label></div>
          <fieldset className="indicator-rules-fieldset"><legend>Reglas de evaluación</legend><div><label className="rule-compliant"><span>Cumple</span><input defaultValue={defaultRules.compliant} name="rule-compliant" placeholder=">=90" required /></label><label className="rule-marginal"><span>Marginal</span><input defaultValue={defaultRules.marginal} name="rule-marginal" placeholder=">=85.5,<90" required /></label><label className="rule-noncompliant"><span>No cumple</span><input defaultValue={defaultRules.noncompliant} name="rule-noncompliant" placeholder="<85.5" required /></label></div><p>Usa operadores &gt;, &gt;=, &lt;, &lt;= o =. Separa condiciones simultáneas con coma y alternativas con punto y coma.</p></fieldset>
          <fieldset className="indicator-schedule-fieldset"><legend>Calendario de captura · {year}</legend><div>{quarters.map((quarter) => { const window = defaultWindows[quarter]; const state = getIndicatorWindowState(window); return <label key={quarter}><span>{quarterLabels[quarter]}</span><small>Periodo evaluado</small><input defaultValue={defaults[quarter]} name={`schedule-${quarter}`} required type="date" /><small>Apertura</small><input defaultValue={formatBusinessDateInput(window.opensAt)} name={`opens-${quarter}`} required type="date" /><small>Cierre</small><input defaultValue={formatBusinessDateInput(window.closesAt)} name={`closes-${quarter}`} required type="date" /><em className={`indicator-window-state ${state}`}>{windowStateLabels[state]}</em></label>; })}</div><p>Edita apertura y cierre para crear una excepción por indicador. La zona horaria de negocio es America/Mexico_City.</p></fieldset>
          <footer><button className="button button-secondary" disabled={saving} type="button" onClick={onClose}>Cancelar</button><button className="button button-primary" disabled={saving} type="submit">{saving ? <LoaderCircle className="spin" size={16} /> : <Save size={16} />} Guardar indicador</button></footer>
        </form>
      </section>
    </div>
  );
}

function IndicatorToolbar({ area, areas, children, onAreaChange, onQueryChange, onYearChange, query, year }: Omit<SharedViewProps, "indicators" | "results"> & { children: ReactNode }) {
  return <div className="indicator-toolbar"><label className="panel-search indicator-search"><Search size={16} /><input aria-label="Buscar indicador" onChange={(event) => onQueryChange(event.target.value)} placeholder="Buscar KPI o responsable" value={query} /></label><label><span>Área o proceso</span><select aria-label="Área o proceso" value={area} onChange={(event) => onAreaChange(event.target.value)}>{areas.map((item) => <option key={item} value={item}>{formatIndicatorArea(item)}</option>)}</select></label><label><span>Año</span><input aria-label="Año" max="2200" min="2020" type="number" value={year} onChange={(event) => { const nextYear = Number(event.target.value); if (nextYear >= 2020 && nextYear <= 2200) onYearChange(nextYear); }} /></label><div className="indicator-toolbar-extra">{children}</div></div>;
}

function IndicatorGauge({ indicator, rule, status, value, live }: { live?: LiveReading; indicator: ConfiguredIndicator; rule: ReturnType<typeof parseIndicatorMetric>; status: IndicatorStatus; value: number | undefined }) {
  const score = getIndicatorScore(value, rule, status);
  const angle = score === null ? null : 180 - score * 1.8;
  const needleX = angle === null ? 100 : 100 + 56 * Math.cos((angle * Math.PI) / 180);
  const needleY = angle === null ? 100 : 100 - 56 * Math.sin((angle * Math.PI) / 180);
  return <article className={live ? "indicator-gauge-card indicator-gauge-live" : "indicator-gauge-card"}><header><span>{indicator.id} · {indicator.area}</span><span className={`indicator-status indicator-status-${status}`}>{statusLabels[status]}</span></header><div className="indicator-gauge" aria-label={`${indicator.name}: ${statusLabels[status]}`}><svg viewBox="0 0 200 118" role="img"><path className="gauge-red" d="M20 100 A80 80 0 0 1 124.7 23.9" /><path className="gauge-orange" d="M124.7 23.9 A80 80 0 0 1 164.7 53" /><path className="gauge-green" d="M164.7 53 A80 80 0 0 1 180 100" />{angle === null ? null : <line className="gauge-needle" x1="100" y1="100" x2={needleX} y2={needleY} />}<circle cx="100" cy="100" r="6" /></svg><strong>{live && live.value !== null ? liveValue(live) : formatIndicatorValue(value, rule)}</strong></div><div className="indicator-gauge-copy"><h4>{live?.source === "metrology" ? "Calibraciones y verificaciones vigentes" : indicator.name}</h4><p>Meta: <strong>{indicator.metric}</strong></p><small>{indicator.leader}</small></div>{live && <LiveReadingDetail reading={live} compact />}</article>;
}

function StatusSummary({ status, value }: { status: IndicatorStatus; value: number }) { return <div className={`indicator-summary-status indicator-summary-${status}`}><span>{value}</span><small>{statusLabels[status]}</small></div>; }
function IndicatorLegend({ compact = false }: { compact?: boolean }) { return <div className={`indicator-legend ${compact ? "compact" : ""}`}>{(["compliant", "marginal", "noncompliant", "not_uploaded", "pending"] as IndicatorStatus[]).map((status) => <span key={status}><i className={`legend-${status}`} />{statusLabels[status]}</span>)}</div>; }
function EmptyIndicators() { return <div className="indicator-empty"><CalendarRange size={24} /><strong>Sin indicadores en esta vista</strong><p>Cambia el área o limpia la búsqueda.</p></div>; }

function groupIndicators(indicators: ConfiguredIndicator[]) {
  const groups = new Map<string, ConfiguredIndicator[]>();
  indicators.forEach((indicator) => groups.set(indicator.area, [...(groups.get(indicator.area) ?? []), indicator]));
  return Array.from(groups, ([area, items]) => ({ area, items }));
}

function getIndicatorRecord(results: IndicatorResults, id: string, year: number, quarter: Quarter) { return results[id]?.[String(year)]?.[quarter]; }
function countStatuses(indicators: ConfiguredIndicator[], results: IndicatorResults, year: number, quarter: Quarter) {
  return indicators.reduce<Record<IndicatorStatus, number>>((counts, indicator) => { const record = getIndicatorRecord(results, indicator.id, year, quarter); const status = record?.evaluationStatus ?? evaluateConfiguredIndicator(indicator, record?.value, year, quarter); counts[status] += 1; return counts; }, { compliant: 0, marginal: 0, noncompliant: 0, not_uploaded: 0, pending: 0 });
}

function formatScheduleDate(value: string) { if (!value) return "Sin programar"; return new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`)); }
function formatTimestamp(value: string) { return new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)); }
function formatIndicatorArea(value: string) { return value === ALL_INDICATOR_AREAS ? "Todos los procesos" : value; }
function csvCell(value: string) { return `"${value.replaceAll('"', '""')}"`; }
