"use client";
import { operationMessage } from "@/lib/operation-message";

import {
  AlertTriangle,
  BadgeCheck,
  CalendarDays,
  ClipboardCheck,
  ExternalLink,
  FileText,
  Filter,
  FlaskConical,
  Plus,
  QrCode,
  Search,
  Settings2,
  ShieldCheck,
  Truck,
  Wrench,
  X,
} from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";

import { calculateNextDueDate, getAssetDueStatus, toIsoDate } from "@/lib/domain";
import { getCurrentReferenceStandards, getVerificationReadiness } from "@/lib/metrology-data";
import { latestReportForAsset, getMetrologyReportTemplate, getMetrologyTemplateName, type CalibrationValues, type MetrologyReport } from "@/lib/metrology-report-data";
import { loadMetrologyWorkspace, markMetrologyAssetObsolete, reactivateMetrologyAsset, saveMetrologyWorkspace } from "@/lib/metrology-workspace-storage";
import { canPerformModuleAction } from "@/lib/module-permissions";
import type { ActiveSession } from "@/lib/session-data";
import type { DueStatus, MeasurementActivity, MeasurementAsset } from "@/lib/types";
import { MetrologyQrModal } from "@/components/modules/metrology-qr-modal";
import { MetrologyReportForm } from "@/components/modules/metrology-report-form";
import { MetrologyAssetManager } from "@/components/modules/metrology-asset-manager";

interface CalibrationsModuleProps {
  assets: MeasurementAsset[];
  focusId?: string;
  onAssetsChange: (assets: MeasurementAsset[]) => void;
  session: ActiveSession;
}

type ScopeFilter = "all" | MeasurementActivity | "standards";

const activityLabels: Record<MeasurementActivity, string> = {
  calibration: "Calibración externa",
  verification: "Verificación interna",
};

const dueLabels: Record<DueStatus, string> = {
  current: "Vigente",
  due_soon: "Próximo",
  overdue: "Vencido",
};

export function CalibrationsModule({ assets, focusId, onAssetsChange, session }: CalibrationsModuleProps) {
  const today = toIsoDate(new Date());
  const activeAssets = useMemo(() => assets.filter(asset => !asset.obsolescence), [assets]);
  const focusedAsset = assets.find((asset) => asset.id === focusId) ?? null;
  const [query, setQuery] = useState(focusedAsset?.code ?? "");
  const [statusFilter, setStatusFilter] = useState("all");
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [selectedAsset, setSelectedAsset] = useState<MeasurementAsset | null>(focusedAsset);
  const [isCreateOpen, setCreateOpen] = useState(false);
  const [isManagerOpen, setManagerOpen] = useState(false);
  const [formAssetId, setFormAssetId] = useState(focusedAsset?.id ?? assets.find((asset) => !asset.isReferenceStandard)?.id ?? assets[0]?.id ?? "");
  const [qrAsset, setQrAsset] = useState<MeasurementAsset | null>(null);
  const [reports, setReports] = useState<MetrologyReport[]>([]);
  const workspaceVersion = useRef("");
  const [serverConnected, setServerConnected] = useState(false);
  const [canMarkObsolete, setCanMarkObsolete] = useState<boolean | null>(false);
  const [reactivatedIds, setReactivatedIds] = useState<string[]>([]);
  const [workspaceError, setWorkspaceError] = useState("");
  const canExecute = canPerformModuleAction(session, "calibrations", "update");
  const canManageAssets = canPerformModuleAction(session, "calibrations", "manage");

  useEffect(() => {
    let active = true;
    void loadMetrologyWorkspace().then(({ workspace, updatedAt, canMarkObsolete, reactivatedAssetIds }) => {
      if (!active) return;
      workspaceVersion.current = updatedAt;
      setCanMarkObsolete(canMarkObsolete);
      setReactivatedIds(reactivatedAssetIds ?? []);
      if (reactivatedAssetIds === null) setWorkspaceError("No se pudo recuperar el historial de reactivaciones del calendario.");
      onAssetsChange(workspace.assets);
      setReports(workspace.reports);
      setServerConnected(true);
      setFormAssetId((current) => workspace.assets.some((asset) => asset.id === current) ? current : workspace.assets.find((asset) => !asset.isReferenceStandard)?.id ?? workspace.assets[0]?.id ?? "");
    }).catch((error) => { if (active) setWorkspaceError(operationMessage(error, "No fue posible cargar el expediente de metrología.")); });
    return () => { active = false; };
  }, [onAssetsChange]);

  const referenceStandards = useMemo(() => activeAssets.filter((asset) => asset.isReferenceStandard), [activeAssets]);
  const currentStandards = useMemo(() => getCurrentReferenceStandards(assets, today), [assets, today]);

  const filteredAssets = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("es-MX");
    return assets.filter((asset) => {
      const referenceIds = asset.referenceStandardIds?.length
        ? asset.referenceStandardIds
        : asset.referenceStandardId
          ? [asset.referenceStandardId]
          : [];
      const references = referenceIds
        .map((id) => assets.find((candidate) => candidate.id === id))
        .filter((reference): reference is MeasurementAsset => Boolean(reference));
      const searchable = [
        asset.code,
        asset.name,
        asset.location,
        asset.owner,
        asset.externalProvider ?? "",
        asset.measurementCategory ?? "",
        asset.measurementType ?? "",
        asset.model ?? "",
        asset.serialNumber ?? "",
        asset.measurementRange ?? "",
        asset.observations ?? "",
        ...references.flatMap((reference) => [reference.code, reference.name]),
      ];
      const matchesQuery = !normalized || searchable.some((value) => value.toLocaleLowerCase("es-MX").includes(normalized));
      const status = asset.obsolescence ? "obsolete" : getAssetDueStatus(asset, today);
      const matchesScope = scopeFilter === "all" || ((!asset.obsolescence || statusFilter === "obsolete") &&
        (scopeFilter === "standards" ? asset.isReferenceStandard : asset.activity === scopeFilter));
      return matchesQuery && matchesScope && (statusFilter === "all" || status === statusFilter);
    });
  }, [assets, query, scopeFilter, statusFilter, today]);

  const metrics = useMemo(() => ({
    verification: activeAssets.filter((asset) => asset.activity === "verification").length,
    calibration: activeAssets.filter((asset) => asset.activity === "calibration").length,
    standards: `${currentStandards.length}/${referenceStandards.length}`,
    overdue: activeAssets.filter((asset) => getAssetDueStatus(asset, today) === "overdue").length,
  }), [activeAssets, currentStandards.length, referenceStandards.length, today]);

  const formAsset = activeAssets.find((asset) => asset.id === formAssetId) ?? activeAssets[0];
  const formAssetReport = formAsset ? latestReportForAsset(reports, formAsset.id) : undefined;

  async function persist(nextAssets: MeasurementAsset[], nextReports: MetrologyReport[]) {
    const saved = await saveMetrologyWorkspace({ assets: nextAssets, reports: nextReports }, workspaceVersion.current);
    applyWorkspace(saved);
  }

  async function retireAsset(id: string, reason: string) {
    const asset = assets.find(item => item.id === id);
    if (!asset) throw new Error("Equipo no encontrado.");
    const saved = await markMetrologyAssetObsolete(asset, reason, workspaceVersion.current, reports);
    applyWorkspace(saved);
  }

  async function reactivateAsset(id: string, reason: string) {
    const asset = assets.find(item => item.id === id);
    if (!asset) throw new Error("Equipo no encontrado.");
    const saved = await reactivateMetrologyAsset(asset, reason, workspaceVersion.current, reports);
    if (!saved.workspace.assets.some(item => item.id === id && !item.obsolescence)) {
      throw new Error("No se pudo confirmar la reactivación del equipo.");
    }
    applyWorkspace(saved);
    setReactivatedIds(ids => ids.includes(id) ? ids : [...ids, id]);
  }

  function applyWorkspace(saved: Awaited<ReturnType<typeof saveMetrologyWorkspace>>) {
    workspaceVersion.current = saved.updatedAt;
    onAssetsChange(saved.workspace.assets);
    setReports(saved.workspace.reports);
    setServerConnected(true);
    setWorkspaceError("");
  }

  async function completeActivity(asset: MeasurementAsset, report: MetrologyReport) {
    const calibration = report.template === "CALIBRATION" ? report.values as CalibrationValues : undefined;
    const nextAssets = assets.map((item) => item.id === asset.id ? {
      ...item,
      lastCompletedAt: report.completedAt,
      nextDueDate: report.nextDueDate,
      schedulePending: false,
      calibrationReport: calibration?.certificates?.map((certificate) => certificate.fileName).join("; ") || calibration?.certificate || item.calibrationReport,
      evidenceCount: item.evidenceCount + (calibration?.certificates?.length ?? 1),
    } : item);
    const nextReports = [report, ...reports.filter((item) => item.id !== report.id)];
    await persist(nextAssets, nextReports);
    setSelectedAsset(null);
  }

  function addAsset(asset: Omit<MeasurementAsset, "id" | "evidenceCount">) {
    const nextAssets = [{ ...asset, id: crypto.randomUUID(), publicToken: crypto.randomUUID().replace(/-/g, ""), evidenceCount: 0 }, ...assets];
    onAssetsChange(nextAssets);
    setCreateOpen(false);
    void persist(nextAssets, reports).catch((error) => setWorkspaceError(operationMessage(error, "No se pudo confirmar el guardado del equipo.")));
  }

  async function updateAsset(asset: MeasurementAsset) {
    await persist(assets.map((item) => item.id === asset.id ? asset : item), reports);
  }

  return (
    <>
      <section className="module-heading metrology-heading">
        <div><p className="module-kicker">Control metrológico</p><h2>Calibración y verificación</h2><p>Programa F-CA-37 · verificación interna con patrón vigente y calibración externa.</p></div>
        {canManageAssets ? <div className="metrology-heading-actions"><button className="button button-secondary" type="button" disabled={!serverConnected} onClick={() => setManagerOpen(true)}><Settings2 size={17} /> Editar o ajustar</button><button className="button button-primary" type="button" onClick={() => setCreateOpen(true)}><Plus size={17} /> Nuevo equipo</button></div> : null}
      </section>

      <section className="metric-grid" aria-label="Resumen metrológico">
        <CalibrationMetric icon={<ShieldCheck size={19} />} label="Verificación interna" value={metrics.verification} tone="success" />
        <CalibrationMetric icon={<Truck size={19} />} label="Calibración externa" value={metrics.calibration} tone="neutral" />
        <CalibrationMetric icon={<FlaskConical size={19} />} label="Patrones vigentes" value={metrics.standards} tone="success" />
        <CalibrationMetric icon={<AlertTriangle size={19} />} label="Vencidos" value={metrics.overdue} tone="danger" />
      </section>

      <section className="metrology-agent-panel metrology-native-workflow work-panel">
        <header><span><FileText size={20} /></span><div><small>Mini app interna</small><h3>Verificaciones y cierre de calibraciones externas</h3></div></header>
        <div className="metrology-agent-controls">
          <label><span>Equipo</span><select value={formAsset?.id ?? ""} onChange={(event) => setFormAssetId(event.target.value)}>{activeAssets.map((asset) => <option key={asset.id} value={asset.id}>{asset.code} · {asset.name}{asset.isReferenceStandard ? " · Patrón" : ""}</option>)}</select></label>
          <div className="metrology-form-route"><span>Formato asignado</span><strong>{formAsset ? getMetrologyTemplateName(getMetrologyReportTemplate(formAsset)) : "Selecciona un equipo"}</strong><small>{formAssetReport ? `Último: ${formatDate(formAssetReport.completedAt)} · ${formAssetReport.performedBy}` : "Sin informe previo en la plataforma"}</small></div>
        </div>
        {workspaceError ? <p className="metrology-workspace-error" role="alert"><AlertTriangle size={15} />{workspaceError}</p> : null}
        <footer><span><BadgeCheck size={15} /> {formAsset?.activity === "calibration" ? "La calibración se cierra sólo con fecha, certificados y check OK." : "La verificación se llena y firma con su formato controlado."}</span><button className="button button-primary" disabled={!formAsset || !serverConnected || !canExecute} type="button" onClick={() => formAsset && setSelectedAsset(formAsset)}><ClipboardCheck size={15} /> {formAsset?.activity === "calibration" ? "Entregar certificados" : "Abrir formato"}</button></footer>
      </section>

      <MetrologyCalendar assets={assets} today={today} reactivatedIds={reactivatedIds} />

      <section className="table-panel metrology-register">
        <div className="metrology-scope-tabs" role="tablist" aria-label="Alcances metrológicos">
          <button className={scopeFilter === "all" ? "active" : ""} type="button" onClick={() => setScopeFilter("all")}>Todos <span>{assets.length}</span></button>
          <button className={scopeFilter === "verification" ? "active" : ""} type="button" onClick={() => setScopeFilter("verification")}>Verificación interna <span>{metrics.verification}</span></button>
          <button className={scopeFilter === "calibration" ? "active" : ""} type="button" onClick={() => setScopeFilter("calibration")}>Calibración externa <span>{metrics.calibration}</span></button>
          <button className={scopeFilter === "standards" ? "active" : ""} type="button" onClick={() => setScopeFilter("standards")}>Patrones <span>{referenceStandards.length}</span></button>
        </div>
        <div className="table-toolbar">
          <div><h3>Padrón de equipos de medición</h3><span>{filteredAssets.length} registros visibles · F-CA-37 Rev. 0</span></div>
          <div className="table-toolbar-actions">
            <label className="panel-search wide"><Search size={16} /><input aria-label="Buscar equipo" placeholder="Código, equipo, modelo, serie o proveedor" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
            <label className="filter-control"><Filter size={15} /><select aria-label="Filtrar vigencia" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">Todas las vigencias</option><option value="current">Vigentes</option><option value="due_soon">Próximos</option><option value="overdue">Vencidos</option><option value="obsolete">Obsoletos</option></select></label>
          </div>
        </div>

        <div className="data-table-wrap"><table className="data-table metrology-table"><thead><tr><th>Equipo</th><th>Alcance</th><th>Patrón / proveedor</th><th>Ubicación</th><th>Próxima fecha</th><th>Estado</th><th>Responsable</th><th aria-label="Acciones" /></tr></thead><tbody>
          {filteredAssets.map((asset) => {
            const status = asset.obsolescence ? "obsolete" : getAssetDueStatus(asset, today);
            const readiness = getVerificationReadiness(asset, assets, today);
            return <tr key={asset.id}><td><div className="equipment-cell"><div className={`equipment-icon ${asset.isReferenceStandard ? "standard" : ""}`}>{asset.isReferenceStandard ? <FlaskConical size={17} /> : <Wrench size={17} />}</div><span><strong>{asset.name}</strong><small>{asset.code}{asset.model ? ` · ${asset.model}` : ""}{asset.isReferenceStandard ? " · Patrón" : ""}</small></span></div></td>
              <td><span className={`metrology-scope scope-${asset.activity}`}>{activityLabels[asset.activity]}</span></td>
              <td><MetrologySupport asset={asset} readiness={readiness} /></td><td>{asset.location}</td><td><strong>{asset.obsolescence ? "—" : formatDate(asset.nextDueDate)}</strong></td><td><span className={`due-badge due-${status}`}>{formatDueLabel(asset, status)}</span></td><td>{asset.owner}</td><td><span className="metrology-table-actions">{canExecute && !asset.obsolescence ? <button className="icon-button compact-button" title={asset.activity === "verification" ? "Llenar verificación" : "Adjuntar certificados y confirmar OK"} type="button" onClick={() => setSelectedAsset(asset)}><ClipboardCheck size={17} /></button> : null}{latestReportForAsset(reports, asset.id) && asset.publicToken ? <a className="icon-button compact-button" href={`/equipment/${asset.publicToken}`} rel="noreferrer" target="_blank" title={asset.activity === "calibration" ? "Ver certificado" : "Ver informe"}><ExternalLink size={16} /></a> : null}<button className="icon-button compact-button" disabled={!asset.publicToken} onClick={() => setQrAsset(asset)} title="Ver QR del equipo" type="button"><QrCode size={17} /></button></span></td></tr>;
          })}
        </tbody></table></div>

        <div className="mobile-asset-list">{filteredAssets.map((asset) => {
          const status = asset.obsolescence ? "obsolete" : getAssetDueStatus(asset, today);
          const readiness = getVerificationReadiness(asset, assets, today);
          return <article className="asset-mobile-row" key={asset.id}><div className="asset-mobile-header"><div><small>{asset.code}{asset.isReferenceStandard ? " · Patrón" : ""}</small><strong>{asset.name}</strong></div><span className={`due-badge due-${status}`}>{formatDueLabel(asset, status)}</span></div><dl><div><dt>Alcance</dt><dd>{activityLabels[asset.activity]}</dd></div><div><dt>Patrón / proveedor</dt><dd>{asset.activity === "verification" ? readiness.references.length === 1 ? readiness.reference?.code : `${readiness.references.length} patrones aplicables` : asset.externalProvider ?? "Sin proveedor"}</dd></div><div><dt>Próxima fecha</dt><dd>{asset.obsolescence ? "—" : formatDate(asset.nextDueDate)}</dd></div><div><dt>Responsable</dt><dd>{asset.owner}</dd></div></dl><div className="metrology-mobile-actions">{canExecute && !asset.obsolescence ? <button className="button button-secondary" type="button" onClick={() => setSelectedAsset(asset)}><ClipboardCheck size={16} /> {asset.activity === "calibration" ? "Certificados y OK" : "Llenar informe"}</button> : null}{latestReportForAsset(reports, asset.id) && asset.publicToken ? <a className="button button-secondary" href={`/equipment/${asset.publicToken}`} rel="noreferrer" target="_blank">{asset.activity === "calibration" ? "Ver certificado" : "Ver informe"}</a> : null}<button className="button button-secondary" disabled={!asset.publicToken} onClick={() => setQrAsset(asset)} type="button"><QrCode size={16} /> QR</button></div></article>;
        })}</div>
      </section>

      {selectedAsset && serverConnected && activeAssets.some(asset => asset.id === selectedAsset.id) && canExecute ? <MetrologyReportForm asset={selectedAsset} assets={assets} onClose={() => setSelectedAsset(null)} onSave={(report) => completeActivity(selectedAsset, report)} session={session} /> : null}
      {qrAsset ? <MetrologyQrModal asset={qrAsset} lastReport={latestReportForAsset(reports, qrAsset.id)} onClose={() => setQrAsset(null)} /> : null}
      {isCreateOpen && canManageAssets ? <CreateAssetModal assets={assets} today={today} onClose={() => setCreateOpen(false)} onSubmit={addAsset} /> : null}
      {isManagerOpen && canManageAssets ? <MetrologyAssetManager assets={assets} onClose={() => setManagerOpen(false)} onSave={updateAsset}
        onObsolete={canMarkObsolete === null ? null : canMarkObsolete ? retireAsset : undefined}
        onReactivate={canMarkObsolete === null ? null : canMarkObsolete ? reactivateAsset : undefined} /> : null}
    </>
  );
}

function MetrologyCalendar({ assets, today, reactivatedIds }: { assets: MeasurementAsset[]; today: string; reactivatedIds: string[] }) {
  const scheduled = assets.filter(asset => !asset.obsolescence && !asset.schedulePending && asset.nextDueDate)
    .sort((left, right) => left.nextDueDate.localeCompare(right.nextDueDate)).slice(0, 8);
  const restored = assets.filter(asset => !asset.obsolescence && reactivatedIds.includes(asset.id) && !scheduled.includes(asset));
  const obsolete = assets.filter(asset => asset.obsolescence);
  return <section className="metrology-calendar-panel">
    <header><span><CalendarDays size={19} /></span><div><small>Programación derivada de los plazos administrativos</small><h3>Calendario de calibración y verificación</h3></div><strong>{scheduled.length} próximas actividades</strong></header>
    <div>{[...scheduled, ...restored, ...obsolete].map(asset => {
      const status = asset.obsolescence ? "obsolete" : getAssetDueStatus(asset, today);
      return <article key={asset.id}>
        <time dateTime={asset.nextDueDate || undefined}>{formatDate(asset.nextDueDate)}</time>
        <span><strong>{asset.code} · {asset.name}</strong><small>{activityLabels[asset.activity]}{asset.isReferenceStandard ? " · Patrón" : ""} · {asset.location}</small></span>
        <em className={`due-badge due-${status}`}>{formatDueLabel(asset, status)}</em>
      </article>;
    })}</div>
  </section>;
}

function MetrologySupport({ asset, readiness }: { asset: MeasurementAsset; readiness: ReturnType<typeof getVerificationReadiness> }) {
  if (asset.activity === "calibration") return <span className="metrology-support"><strong>{asset.externalProvider ?? "Proveedor pendiente"}</strong><small>Servicio externo</small></span>;
  const supportLabel = readiness.references.length > 1
    ? `${readiness.references.length} patrones de ${asset.measurementCategory?.toLocaleLowerCase("es-MX") ?? "medición"}`
    : readiness.reference
      ? `${readiness.reference.code} · ${readiness.reference.name}`
      : "Sin patrón asignado";
  return <span className={`metrology-support ${readiness.ready ? "ready" : "blocked"}`}><strong>{supportLabel}</strong><small>{readiness.reason}</small></span>;
}

function CalibrationMetric({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: number | string; tone: "neutral" | "danger" | "success" }) {
  return <div className={`metric metric-${tone}`}><div className="metric-icon">{icon}</div><div><strong>{value}</strong><span>{label}</span></div></div>;
}

function CreateAssetModal({ assets, today, onClose, onSubmit }: { assets: MeasurementAsset[]; today: string; onClose: () => void; onSubmit: (asset: Omit<MeasurementAsset, "id" | "evidenceCount">) => void }) {
  const currentStandards = getCurrentReferenceStandards(assets, today);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [owner, setOwner] = useState("");
  const [measurementCategory, setMeasurementCategory] = useState("");
  const [model, setModel] = useState("");
  const [serialNumber, setSerialNumber] = useState("");
  const [measurementRange, setMeasurementRange] = useState("");
  const [resolution, setResolution] = useState("");
  const [observations, setObservations] = useState("");
  const [activity, setActivity] = useState<MeasurementActivity>(currentStandards.length ? "verification" : "calibration");
  const [frequencyMonths, setFrequencyMonths] = useState(3);
  const [lastCompletedAt, setLastCompletedAt] = useState(today);
  const [standard, setStandard] = useState("");
  const [referenceStandardId, setReferenceStandardId] = useState(currentStandards[0]?.id ?? "");
  const [externalProvider, setExternalProvider] = useState("");
  const [isReferenceStandard, setIsReferenceStandard] = useState(false);

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit({ code, name, location, owner, activity, frequencyMonths, lastCompletedAt, nextDueDate: calculateNextDueDate(lastCompletedAt, frequencyMonths), standard, isReferenceStandard, referenceStandardId: activity === "verification" ? referenceStandardId : undefined, referenceStandardIds: activity === "verification" && referenceStandardId ? [referenceStandardId] : undefined, externalProvider: activity === "calibration" ? externalProvider : undefined, measurementCategory, model, serialNumber, measurementRange, resolution, observations });
  }

  return <div className="modal-backdrop" role="presentation"><div className="modal" role="dialog" aria-modal="true"><div className="modal-header"><div><p className="module-kicker">Control metrológico</p><h3>Registrar nuevo equipo</h3></div><button className="icon-button" type="button" title="Cerrar" onClick={onClose}><X size={19} /></button></div>
    <form onSubmit={submit}><div className="form-grid"><label className="field"><span>Código</span><input required value={code} onChange={(event) => setCode(event.target.value)} placeholder="EQ-MET-000" /></label><label className="field"><span>Alcance</span><select disabled={isReferenceStandard} value={activity} onChange={(event) => setActivity(event.target.value as MeasurementActivity)}><option value="verification">Verificación interna</option><option value="calibration">Calibración externa</option></select></label>
      <label className="field field-span-2 metrology-standard-toggle"><input type="checkbox" checked={isReferenceStandard} onChange={(event) => { setIsReferenceStandard(event.target.checked); if (event.target.checked) setActivity("calibration"); }} /><span>Este registro es un patrón utilizado para verificaciones internas</span></label>
      <label className="field field-span-2"><span>Nombre del equipo</span><input required value={name} onChange={(event) => setName(event.target.value)} placeholder="Equipo, instrumento o patrón" /></label><label className="field"><span>Magnitud</span><input required value={measurementCategory} onChange={(event) => setMeasurementCategory(event.target.value)} placeholder="Masa, longitud, temperatura..." /></label><label className="field"><span>Modelo</span><input value={model} onChange={(event) => setModel(event.target.value)} /></label><label className="field"><span>Número de serie</span><input value={serialNumber} onChange={(event) => setSerialNumber(event.target.value)} /></label><label className="field"><span>Alcance</span><input value={measurementRange} onChange={(event) => setMeasurementRange(event.target.value)} /></label><label className="field"><span>Resolución</span><input value={resolution} onChange={(event) => setResolution(event.target.value)} /></label><label className="field"><span>Ubicación</span><input required value={location} onChange={(event) => setLocation(event.target.value)} /></label><label className="field"><span>Responsable</span><input required value={owner} onChange={(event) => setOwner(event.target.value)} /></label>
      {activity === "verification" ? <label className="field field-span-2"><span>Patrón interno vigente</span><select required value={referenceStandardId} onChange={(event) => setReferenceStandardId(event.target.value)}>{currentStandards.length ? currentStandards.map((pattern) => <option key={pattern.id} value={pattern.id}>{pattern.code} · {pattern.name} · vence {formatDate(pattern.nextDueDate)}</option>) : <option value="">No hay patrones vigentes</option>}</select></label> : <label className="field field-span-2"><span>Proveedor externo</span><input required value={externalProvider} onChange={(event) => setExternalProvider(event.target.value)} placeholder="Laboratorio o proveedor de calibración" /></label>}
      <label className="field"><span>Frecuencia (meses)</span><input required type="number" min={1} max={60} value={frequencyMonths} onChange={(event) => setFrequencyMonths(Number(event.target.value))} /></label><label className="field"><span>Última ejecución</span><input required type="date" value={lastCompletedAt} onChange={(event) => setLastCompletedAt(event.target.value)} /></label><label className="field field-span-2"><span>Método, criterio o referencia</span><input required value={standard} onChange={(event) => setStandard(event.target.value)} placeholder="Método interno, criterio de aceptación o norma aplicable" /></label><label className="field field-span-2"><span>Observaciones</span><textarea value={observations} onChange={(event) => setObservations(event.target.value)} /></label>
    </div><div className="modal-footer"><button className="button button-ghost" type="button" onClick={onClose}>Cancelar</button><button className="button button-primary" disabled={activity === "verification" && !referenceStandardId} type="submit"><Plus size={16} /> Registrar equipo</button></div></form>
  </div></div>;
}

function formatDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "Sin fecha";
  return new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));
}

function formatDueLabel(asset: MeasurementAsset, status: DueStatus | "obsolete") {
  if (status === "obsolete") return "Obsoleto";
  return asset.schedulePending || !asset.nextDueDate ? "Sin fecha" : dueLabels[status];
}
