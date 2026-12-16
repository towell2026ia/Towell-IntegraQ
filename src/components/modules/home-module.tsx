"use client";
import { canAccessModule } from "@/lib/access-policy";
import { canPerformModuleAction } from "@/lib/module-permissions";

import {
  AlertOctagon,
  ArrowRight,
  BellRing,
  CalendarClock,
  CalendarDays,
  ChartNoAxesCombined,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  ClipboardCheck,
  Clock3,
  FileCheck2,
  FileClock,
  FilePenLine,
  FileWarning,
  Gauge,
  BookOpenCheck,
  ListChecks,
  Network,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  UserRound,
  Wrench,
  X,
} from "lucide-react";
import { HomeInstitutionalImages } from "./home-institutional-images";
import { HomeObjectiveCatalog } from "./home-objective-catalog";
import { useHomeProcessData } from "@/lib/use-home-process-data";
import { recentActivityLimit } from "@/lib/home-process-data";
import type { LucideIcon } from "lucide-react";
import { FormEvent, useEffect, useMemo, useState } from "react";

import {
  buildHomeDashboard,
  emptyHomeDashboardFilters,
  searchHomeDashboard,
  type HomeDashboardFilters,
  type HomeDashboardSources,
  type HomePriority,
  type HomeTone,
} from "@/lib/home-dashboard";
import { workspaceModuleMeta, type WorkspaceModuleId } from "@/lib/navigation";
import type { HomeSectionConfiguration } from "@/lib/home-visibility";
import { getInstitutionalDocumentUrl, loadInstitutionalInformation, type InstitutionalItem } from "@/lib/institutional-information-data";

interface HomeModuleProps {
  baseRetry?: () => void;
  baseFailed?: boolean;
  baseDashboard?: ReturnType<typeof useHomeProcessData>["dashboard"];
  onNavigate: (module: WorkspaceModuleId, targetId?: string) => void;
  sources: HomeDashboardSources;
  loading?: boolean;
}

const dateFormatter = new Intl.DateTimeFormat("es-MX", {
  timeZone: "America/Mexico_City",
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

const shortDateFormatter = new Intl.DateTimeFormat("es-MX", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const dateTimeFormatter = new Intl.DateTimeFormat("es-MX", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

const documentIcons = {
  reviewed: FileClock,
  pending: FilePenLine,
  validation: Clock3,
  current: FileCheck2,
  rejected: FileWarning,
};

const moduleIcons: Partial<Record<WorkspaceModuleId, LucideIcon>> = {
  documents: FileCheck2,
  risks: Target,
  indicators: Gauge,
  audits: ShieldCheck,
  "corrective-actions": ClipboardCheck,
  "management-review": ListChecks,
  calibrations: Wrench,
  customers: Network,
  processes: Network,
  organization: UserRound,
};

export function HomeModule({ onNavigate, sources, loading = false, baseDashboard, baseRetry, baseFailed }: HomeModuleProps) {
  const [asOf] = useState(() => new Date());
  const [filters, setFilters] = useState<HomeDashboardFilters>(emptyHomeDashboardFilters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [institutionalItems, setInstitutionalItems] = useState<InstitutionalItem[]>([]);
  const [selectedInstitutionalText, setSelectedInstitutionalText] = useState<InstitutionalItem | null>(null);
  const [institutionalError, setInstitutionalError] = useState("");
  const [referenceLoad, setReferenceLoad] = useState<"loading" | "ready" | "error">("loading");
  const [referenceAttempt, setReferenceAttempt] = useState(0);
  const [imageFailure, setImageFailure] = useState(false);
  const [imageAttempt, setImageAttempt] = useState(0);
  const [sectionConfigurations, setSectionConfigurations] = useState<
    HomeSectionConfiguration[] | undefined
  >(sources.sectionConfigurations);

  useEffect(() => {
    let cancelled = false;
    if (sources.session.workspaceMode !== "demo") return;
    void fetch("/api/home/config", { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((payload: { configurations?: HomeSectionConfiguration[] } | null) => {
        if (!cancelled && payload?.configurations) {
          setSectionConfigurations(payload.configurations);
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [sources.session.workspaceMode]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void loadInstitutionalInformation(true, signal).then(result => {
      if (signal.aborted) return;
      setInstitutionalItems(result.items.filter(item => item.active && item.available));
      setReferenceLoad("ready");
    }).catch(() => { if (!signal.aborted) setReferenceLoad("error"); });
    return () => controller.abort();
  }, [referenceAttempt]);

  useEffect(() => {
    if (!selectedInstitutionalText) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedInstitutionalText(null);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [selectedInstitutionalText]);

  const localDashboard = useMemo(
    () => sources.session.workspaceMode === "demo" ? buildHomeDashboard({ ...sources, sectionConfigurations }, filters, asOf) : null,
    [asOf, filters, sectionConfigurations, sources],
  );
  const useBase = Boolean(baseDashboard) && Object.entries(emptyHomeDashboardFilters).every(([name, value]) => filters[name as keyof HomeDashboardFilters] === value);
  const serverHome = useHomeProcessData(sources.session, filters, !useBase);
  const productionHome = sources.session.workspaceMode !== "demo";
  const dashboard = productionHome ? (useBase ? baseDashboard! : serverHome.dashboard) : localDashboard!;
  const searchResults = useMemo(
    () => searchHomeDashboard(dashboard.searchIndex, searchQuery),
    [dashboard.searchIndex, searchQuery],
  );
  const firstName = sources.session.name.split(" ")[0];
  const greeting = getGreeting(asOf);
  const visibleSections = new Set(dashboard.visibleSections);
  const activeFilterCount = Object.entries(filters).filter(
    ([key, value]) => key === "from" || key === "to" ? Boolean(value) : value !== "all",
  ).length;

  const dashboardError = productionHome ? (useBase ? baseFailed : serverHome.failed)
    : visibleSections.has("quality-policy") && sources.documentLoadError;
  const loadingScope = productionHome && ["Administrador", "Usuario interno"].includes(sources.session.userType) && !dashboard.pendingSources && !dashboardError;
  const queryStatus = (...sources: string[]) => {
    if (loadingScope || dashboard.pendingSources?.some(source => sources.includes(source))) return "Actualizando…";
    if ((dashboardError && !dashboard.pendingSources) || dashboard.unavailableSources?.some(source => sources.includes(source))) return "Consulta incompleta.";
  };
  const incompleteText = queryStatus("documents", "indicators", "approvals", "audits", "calibrations", "corrective-actions");
  const activityStatus = queryStatus("activity", "documents", "corrective-actions", "indicators");
  const eventsStatus = queryStatus("audits");
  const loadErrors = [
    dashboardError && (dashboard.unavailableSources?.length === 1 && dashboard.unavailableSources[0] === "activity"
      ? "No se pudo actualizar la actividad reciente." : "Una sección no pudo actualizarse."),
    referenceLoad === "error" && "No fue posible consultar la información institucional.",
    imageFailure && "No fue posible consultar las imágenes.",
  ].filter(Boolean).join(" ");
  function retryFailed() {
    if (referenceLoad === "error") { setReferenceLoad("loading"); setReferenceAttempt(value => value + 1); }
    if (imageFailure) { setImageFailure(false); setImageAttempt(value => value + 1); }
    if (!dashboardError) return;
    if (!productionHome) onNavigate("documents");
    else if (useBase) baseRetry?.();
    else serverHome.retry();
  }
  function changeDate(field: "from" | "to", value: string) {
    setFilters(current => current[field] === value ? current : { ...current, [field]: value });
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const firstResult = searchResults[0];
    if (firstResult) openSearchResult(firstResult.module, firstResult.id);
  }

  function openSearchResult(module: WorkspaceModuleId, targetId?: string) {
    setSearchQuery("");
    setSearchFocused(false);
    onNavigate(module, targetId);
  }

  async function openInstitutionalItem(item: InstitutionalItem) {
    setInstitutionalError("");
    if (item.contentKind === "text") { setSelectedInstitutionalText(item); return; }
    try { const result = await getInstitutionalDocumentUrl(item.position); window.open(result.signedUrl, "_blank", "noopener,noreferrer"); }
    catch (cause) { setInstitutionalError(cause instanceof Error ? cause.message : "No fue posible abrir el documento institucional."); }
  }

  if (loading) return <HomeDashboardSkeleton />;

  return (
    <div className="home-dashboard">
      <section className="home-command-header" aria-labelledby="home-greeting">
        <div className="home-command-identity">
          <span className="home-command-avatar" aria-hidden="true">{sources.session.initials}</span>
          <div>
            <p>{sources.session.department} · {sources.session.position}</p>
            <h2 id="home-greeting">{greeting}, {firstName}</h2>
            <span><CalendarDays size={14} /> {capitalize(dateFormatter.format(asOf))}</span>
          </div>
        </div>

        <div className="home-global-search-wrap">
          <form className="home-global-search" role="search" onSubmit={submitSearch}>
            <Search size={18} />
            <input
              aria-label="Buscar en IntegraQ"
              autoComplete="off"
              placeholder="Buscar documentos, acciones, indicadores o procesos"
              value={searchQuery}
              onBlur={() => window.setTimeout(() => setSearchFocused(false), 120)}
              onChange={(event) => setSearchQuery(event.target.value)}
              onFocus={() => setSearchFocused(true)}
            />
            {searchQuery ? (
              <button type="button" title="Limpiar búsqueda" aria-label="Limpiar búsqueda" onClick={() => setSearchQuery("")}>
                <X size={16} />
              </button>
            ) : null}
          </form>
          {searchFocused && searchQuery.trim().length >= 2 ? (
            <div className="home-search-results" role="listbox" aria-label="Resultados autorizados">
              {searchResults.length ? searchResults.map((result) => {
                const Icon = moduleIcons[result.module] ?? Search;
                return (
                  <button key={`${result.module}-${result.id}`} type="button" onClick={() => openSearchResult(result.module, result.id)}>
                    <span><Icon size={16} /></span>
                    <span><strong>{result.title}</strong><small>{result.meta}</small></span>
                    <ChevronRight size={16} />
                  </button>
                );
              }) : <p>{queryStatus("documents", "indicators", "corrective-actions") ?? "No hay resultados dentro de tu alcance."}</p>}
            </div>
          ) : null}
        </div>

        <div className="home-command-context">
          <span><strong>{sources.session.company}</strong><small>{dashboard.processScope.label}</small></span>
          <span className="home-role-chip">{sources.session.userType}</span>
        </div>
      </section>

      {sources.session.userType === "Administrador" ? (
        <section className="home-admin-filter-shell" aria-label="Filtros administrativos">
          <button className="home-filter-toggle" type="button" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((open) => !open)}>
            <SlidersHorizontal size={17} />
            <span>Alcance global</span>
            {activeFilterCount ? <strong>{activeFilterCount}</strong> : null}
          </button>
          {filtersOpen ? (
            <div className="home-admin-filters">
              <label>Área<select value={filters.area} onChange={(event) => setFilters((current) => ({ ...current, area: event.target.value }))}><option value="all">Todas</option>{dashboard.filterOptions.areas.map((area) => <option key={area} value={area}>{area}</option>)}</select></label>
              <label>Proceso<select value={filters.processId} onChange={(event) => setFilters((current) => ({ ...current, processId: event.target.value }))}><option value="all">Todos</option>{dashboard.filterOptions.processes.map((process) => <option key={process.id} value={process.id}>{process.id} · {process.name}</option>)}</select></label>
              <label>Responsable<select value={filters.responsible} onChange={(event) => setFilters((current) => ({ ...current, responsible: event.target.value }))}><option value="all">Todos</option>{dashboard.filterOptions.responsibles.map((responsible) => <option key={responsible} value={responsible}>{responsible}</option>)}</select></label>
              <label>Estado<select value={filters.status} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value }))}><option value="all">Todos</option>{dashboard.filterOptions.statuses.map((status) => { const [value, label] = status.split("|"); return <option key={status} value={value}>{label}</option>; })}</select></label>
              <label>Módulo<select value={filters.module} onChange={(event) => setFilters((current) => ({ ...current, module: event.target.value }))}><option value="all">Todos</option>{["documents", "corrective-actions", "audits", "indicators", "calibrations"].map((module) => <option key={module} value={module}>{workspaceModuleMeta[module as WorkspaceModuleId].label}</option>)}</select></label>
              <label>Desde<input type="date" value={filters.from} onInput={event => changeDate("from", event.currentTarget.value)} onChange={event => changeDate("from", event.currentTarget.value)} /></label>
              <label>Hasta<input type="date" value={filters.to} onInput={event => changeDate("to", event.currentTarget.value)} onChange={event => changeDate("to", event.currentTarget.value)} /></label>
              <button className="icon-button" type="button" title="Restablecer filtros" aria-label="Restablecer filtros" onClick={() => setFilters(emptyHomeDashboardFilters)}><RotateCcw size={17} /></button>
            </div>
          ) : null}
        </section>
      ) : null}

      {loadErrors ? <p role="alert">{loadErrors} <button type="button" onClick={retryFailed}>Reintentar</button></p> : null}
      {loadingScope || referenceLoad === "loading" || (!productionHome && visibleSections.has("quality-policy") && sources.documentsLoading)
        ? <p role="status">{loadingScope ? "Cargando Inicio…" : "Cargando información institucional…"}</p> : null}
      {(productionHome ? canPerformModuleAction(sources.session, "home", "view") && ["Administrador", "Usuario interno"].includes(sources.session.userType) : visibleSections.has("quality-policy") && !sources.documentLoadError && !sources.documentsLoading) ? <HomeInstitutionalImages sectionVisible={productionHome && dashboard.pendingSources ? visibleSections.has("quality-policy") : undefined} key={imageAttempt} onFailure={setImageFailure} documents={sources.documents} institutionalRead={productionHome} session={sources.session} /> : null}

      {institutionalItems.length && (visibleSections.has("quality-policy") || sources.session.userType === "Cliente" || sources.session.userType === "Proveedor") ? (
        <section className="home-dashboard-section home-institutional-section" aria-label="Información institucional">
          <SectionHeader eyebrow="Gobierno institucional" title="Información institucional" icon={BookOpenCheck} count={institutionalItems.length} />
          <div className="home-institutional-list">{institutionalItems.map((item) => <article key={item.position}><span><BookOpenCheck size={18} /></span><div><strong>{item.title}</strong><small>{item.contentKind === "document" ? item.document ? `${item.document.code} · Revisión ${item.document.revision}` : "Documento vigente" : "Leyenda institucional"}</small></div><button className="button button-secondary" onClick={() => void openInstitutionalItem(item)} type="button">Ver</button></article>)}</div>
          {institutionalError ? <div className="form-error" role="alert">{institutionalError}</div> : null}
        </section>
      ) : null}

      {visibleSections.has("quality-objectives") ? <HomeObjectiveCatalog session={sources.session} indicators={dashboard.qualityObjectives} openIndicator={id => onNavigate("indicators", id)} pending={dashboard.pendingSources?.includes("indicators")} unavailable={dashboard.unavailableSources?.includes("indicators") || !canPerformModuleAction(sources.session, "indicators", "view")} /> : null}

      {visibleSections.has("alerts") || visibleSections.has("pending-tasks") ? (
      <div className={`home-priority-grid ${!visibleSections.has("alerts") || !visibleSections.has("pending-tasks") ? "home-priority-single" : ""}`}>
        {visibleSections.has("alerts") ? <section className="home-operation-panel home-alert-panel">
          <SectionHeader eyebrow="Atención" title="Alertas" icon={BellRing} count={incompleteText ? undefined : dashboard.alerts.length} />
          <div className="home-alert-list">
            {dashboard.alerts.length ? dashboard.alerts.slice(0, 5).map((alert) => (
              <button key={alert.id} className={`home-alert-row home-alert-${alert.priority}`} type="button" onClick={() => onNavigate(alert.module, alert.targetId)}>
                <span>{alert.priority === "critical" ? <AlertOctagon size={17} /> : alert.priority === "attention" ? <CircleAlert size={17} /> : <CheckCircle2 size={17} />}</span>
                <span><strong>{alert.title}</strong><small>{alert.alertType} · {alert.moduleLabel}</small></span>
                <ChevronRight size={16} />
              </button>
            )) : <EmptyState icon={CheckCircle2} text={incompleteText ?? "No hay alertas dentro del alcance seleccionado."} />}
          </div>
        </section> : null}

        {visibleSections.has("pending-tasks") ? <section className="home-operation-panel home-pending-panel">
          <SectionHeader eyebrow="Mi trabajo" title="Pendientes" icon={ListChecks} count={incompleteText ? undefined : dashboard.pendingTasks.length} />
          <div className="home-task-list">
            {dashboard.pendingTasks.length ? dashboard.pendingTasks.slice(0, 6).map((task) => {
              const Icon = moduleIcons[task.module] ?? ClipboardCheck;
              return (
                <button key={task.id} className="home-task-row" type="button" onClick={() => onNavigate(task.module, task.targetId)}>
                  <span className={`home-task-icon home-tone-${priorityTone(task.priority)}`}><Icon size={17} /></span>
                  <span className="home-task-copy"><strong>{task.title}</strong><small>{task.detail}</small><span>{task.moduleLabel}{task.dueDate ? ` · ${formatShortDate(task.dueDate)}` : ""}</span></span>
                  <span className={`home-priority-tag home-priority-${task.priority}`}>{priorityLabel(task.priority)}</span>
                  <ChevronRight size={16} />
                </button>
              );
            }) : <EmptyState icon={CheckCircle2} text={incompleteText ?? "No tienes actividades pendientes."} />}
          </div>
        </section> : null}
      </div>) : null}

      {visibleSections.has("document-status") ? <section className="home-dashboard-section home-document-section">
        <SectionHeader eyebrow="Control documental" title="Estado documental" icon={FileCheck2} />
        <div className="home-document-metrics">
          {dashboard.documentMetrics.map((metric) => {
            const Icon = documentIcons[metric.id];
            return (
              <button key={metric.id} className={`home-document-metric home-tone-${metric.tone}`} type="button" onClick={() => onNavigate("documents")}>
                <span><Icon size={18} /></span>
                <strong>{dashboard.pendingSources?.includes("documents") ? "…" : dashboard.unavailableSources?.includes("documents") ? "No disponible" : !canPerformModuleAction(sources.session, "documents", "view") ? "Sin acceso" : metric.value}</strong>
                <span>{metric.label}</span>
                <small>{dashboard.pendingSources?.includes("documents") || dashboard.unavailableSources?.includes("documents") || !canPerformModuleAction(sources.session, "documents", "view") ? "" : metric.detail}</small>
                <ArrowRight size={15} />
              </button>
            );
          })}
        </div>
      </section> : null}

      {visibleSections.has("upcoming-events") ? <section className="home-dashboard-section home-upcoming-section">
        <SectionHeader eyebrow="Calendario" title="Próximos eventos" icon={CalendarClock} count={eventsStatus ? undefined : dashboard.upcomingEvents.length} />
        <div className="home-upcoming-list">
          {dashboard.upcomingEvents.length ? dashboard.upcomingEvents.slice(0, 6).map((event) => (
            <button key={event.id} type="button" onClick={() => onNavigate(event.module, event.targetId)}>
              <time dateTime={event.date}><strong>{formatDay(event.date)}</strong><span>{formatMonth(event.date)}</span></time>
              <span><strong>{event.title}</strong><small>{event.detail}</small></span>
              <ChevronRight size={16} />
            </button>
          )) : <EmptyState icon={CalendarDays} text={eventsStatus ?? "No hay eventos próximos."} />}
        </div>
      </section> : null}

      {visibleSections.has("performance") ? <section className="home-dashboard-section home-performance-section">
        <SectionHeader eyebrow="Sistema de Gestión" title="Desempeño" icon={ChartNoAxesCombined} />
        <div className="home-kpi-strip">
          {dashboard.kpis.map((kpi) => (
            <button key={kpi.id} className={`home-kpi home-tone-${kpi.tone}`} type="button" onClick={() => onNavigate(kpi.module)}>
              <span>{kpi.label}</span><strong>{kpi.value}</strong><small>{kpi.detail}</small>
            </button>
          ))}
        </div>
      </section> : null}

      {visibleSections.has("module-status") ? <section className="home-dashboard-section home-modules-section">
        <SectionHeader eyebrow="Fuentes oficiales" title="Estado de módulos" icon={Network} />
        <div className="home-module-status-grid">
          {dashboard.moduleStatus.map((item) => {
            const Icon = item.module ? moduleIcons[item.module] ?? Network : FileWarning;
            return (
              <button key={item.id} className={`home-module-status home-tone-${item.tone}`} type="button" disabled={!item.sourceConnected || !item.module} onClick={() => item.module && onNavigate(item.module)}>
                <span><Icon size={17} /></span>
                <strong>{item.label}</strong>
                <small>{item.value}</small>
                <em>{item.detail}</em>
              </button>
            );
          })}
        </div>
      </section> : null}

      {visibleSections.has("trends") ? <section className="home-dashboard-section home-trends-section">
        <SectionHeader eyebrow="Lectura ejecutiva" title="Tendencias" icon={Gauge} />
        <div className="home-trend-grid">
          {dashboard.trends.map((trend) => (
            <button key={trend.id} className="home-trend-panel" type="button" onClick={() => onNavigate(trend.module)}>
              <header><span><strong>{trend.label}</strong><small>{trend.detail}</small></span><ChevronRight size={16} /></header>
              <div>
                {trend.series.map((serie) => {
                  const max = Math.max(...trend.series.map((item) => item.value), 1);
                  return (
                    <span className="home-trend-row" key={serie.label}>
                      <small>{serie.label}</small>
                      <i><b className={`home-trend-${serie.tone}`} style={{ width: `${Math.max((serie.value / max) * 100, serie.value ? 8 : 0)}%` }} /></i>
                      <strong>{serie.value}</strong>
                    </span>
                  );
                })}
              </div>
            </button>
          ))}
        </div>
      </section> : null}

      {visibleSections.has("recent-activity") ? <section className="home-dashboard-section home-activity-section">
        <SectionHeader eyebrow="Trazabilidad" title="Actividad reciente" icon={Clock3} count={activityStatus ? undefined : dashboard.recentActivityCount ?? dashboard.recentActivity.length} />
        <div className="home-activity-list">
          {dashboard.recentActivity.length ? dashboard.recentActivity.slice(0, recentActivityLimit).map((activity) => {
            const Icon = moduleIcons[activity.module] ?? Clock3;
            return (
              <button key={activity.id} type="button" onClick={() => onNavigate(activity.module, activity.targetId)}>
                <span><Icon size={16} /></span>
                <span><strong>{activity.actor}</strong><small>{activity.description}</small></span>
                <time dateTime={activity.occurredAt}>{dateTimeFormatter.format(new Date(activity.occurredAt))}</time>
              </button>
            );
          }) : <EmptyState icon={Clock3} text={activityStatus ?? "No hay actividad dentro del alcance seleccionado."} />}
        </div>
      </section> : null}

      {visibleSections.has("quick-actions") ? <section className="home-quick-actions" aria-label="Acciones rápidas">
        <div><span>Acciones rápidas</span><small>Mi alcance</small></div>
        {sources.session.userType === "Administrador" ? (
          (["documents", "corrective-actions", "indicators", "audits"] as const).map(module => {
            if (!canAccessModule(sources.session, module)) return null;
            const Icon = moduleIcons[module] ?? ArrowRight;
            return <button key={module} type="button" onClick={() => onNavigate(module)}>
              <Icon size={16} /> {workspaceModuleMeta[module].label}
            </button>;
          })
        ) : (
          <button type="button" onClick={() => onNavigate(dashboard.pendingTasks[0]?.module ?? "documents")}><ArrowRight size={16} /> Abrir siguiente pendiente</button>
        )}
      </section> : null}

      {selectedInstitutionalText ? (
        <div
          className="home-policy-viewer"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSelectedInstitutionalText(null);
          }}
        >
          <div role="dialog" aria-modal="true" aria-labelledby="home-policy-viewer-title">
            <header>
              <h2 id="home-policy-viewer-title">{selectedInstitutionalText.title}</h2>
              <button type="button" autoFocus aria-label="Cerrar" title="Cerrar" onClick={() => setSelectedInstitutionalText(null)}>
                <X size={20} />
              </button>
            </header>
            <div className="home-institutional-text">{selectedInstitutionalText.shortText}</div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SectionHeader({
  eyebrow,
  title,
  icon: Icon,
  count,
}: {
  eyebrow: string;
  title: string;
  icon: LucideIcon;
  count?: number;
}) {
  return (
    <header className="home-section-header">
      <span><Icon size={17} /></span>
      <div><small>{eyebrow}</small><h3>{title}</h3></div>
      {typeof count === "number" ? <strong>{count}</strong> : null}
    </header>
  );
}

function EmptyState({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return <div className="home-empty-state"><Icon size={18} /><span>{text}</span></div>;
}

function HomeDashboardSkeleton() {
  return (
    <div className="home-dashboard home-dashboard-loading" aria-label="Cargando Inicio" aria-busy="true">
      <div className="home-skeleton home-skeleton-header" />
      <div className="home-skeleton-grid">{Array.from({ length: 5 }, (_, index) => <div className="home-skeleton" key={index} />)}</div>
      <div className="home-skeleton-columns"><div className="home-skeleton" /><div className="home-skeleton" /></div>
    </div>
  );
}

function getGreeting(date: Date) {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "America/Mexico_City", hour: "2-digit", hourCycle: "h23" }).format(date));
  if (hour < 12) return "Buenos días";
  if (hour < 19) return "Buenas tardes";
  return "Buenas noches";
}

function priorityLabel(priority: HomePriority) {
  if (priority === "critical") return "Crítica";
  if (priority === "attention") return "Atención";
  return "Normal";
}

function priorityTone(priority: HomePriority): HomeTone {
  if (priority === "critical") return "danger";
  if (priority === "attention") return "warning";
  return "neutral";
}

function formatShortDate(value: string) {
  return shortDateFormatter.format(new Date(`${value.slice(0, 10)}T00:00:00.000Z`));
}

function formatDay(value: string) {
  return new Intl.DateTimeFormat("es-MX", { day: "2-digit", timeZone: "UTC" }).format(new Date(`${value}T00:00:00.000Z`));
}

function formatMonth(value: string) {
  return new Intl.DateTimeFormat("es-MX", { month: "short", timeZone: "UTC" }).format(new Date(`${value}T00:00:00.000Z`)).replace(".", "");
}

function capitalize(value: string) {
  return value.charAt(0).toLocaleUpperCase("es") + value.slice(1);
}
