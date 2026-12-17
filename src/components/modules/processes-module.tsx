"use client";

import "./audit-program.css";

import {
  Building2,
  CircleDot,
  CornerDownRight,
  Download,
  FilePenLine,
  Map,
  Network,
  Search,
  UserRound,
} from "lucide-react";
import { useMemo, useState } from "react";

import { MetroMapEditor } from "@/components/modules/metromap-editor";
import { processCatalog } from "@/lib/configuration-data";
import { organizationPositions, type OrganizationPosition, type ProcessEntry } from "@/lib/organization-data";
import { notifyPositionsChanged, useLiveDirectory } from "@/lib/organization-position-client";
import { isAdministrator, isDemoSession, type ActiveSession } from "@/lib/session-data";
import { canPerformModuleAction } from "@/lib/module-permissions";
import { ProcessPositionTree } from "./process-organization-chart";

export function ProcessesModule({session}: {session: ActiveSession}) {
  const demo = isDemoSession(session);
  const { data, setData, pending, error } = useLiveDirectory<{processes:ProcessEntry[]; positions:OrganizationPosition[]}>(
    demo ? "" : "/api/organization/positions?view=processes",
    { processes: demo ? processCatalog.map(p => ({...p, included:true})) : [], positions: demo ? organizationPositions : [] },
  );
  const { processes, positions } = data;
  const canManage = !demo && isAdministrator(session) && canPerformModuleAction(session,"processes","manage");
  const [saving,setSaving] = useState(false);
  const [notice,setNotice] = useState("");

  async function include(id: string, included: boolean) {
    if (!canManage || saving) return;
    setSaving(true);
    setNotice("");
    try {
      const response = await fetch("/api/processes/" + encodeURIComponent(id) + "/relations", {
        method:"PATCH", headers:{"Content-Type":"application/json"}, body:JSON.stringify({included}),
      });
      const saved = await response.json();
      if (!response.ok || saved.id !== id || saved.included !== included) throw Error();
      notifyPositionsChanged();
      setData(current => ({ ...current, processes:current.processes.map(p => p.id === id ? {...p,included} : p) }));
    } catch {
      setNotice("No se pudo confirmar el cambio. Actualiza el proceso antes de continuar.");
    } finally { setSaving(false); }
  }
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState("all");
  const [selectedId, setSelectedId] = useState("P-01");
  const [editorOpen, setEditorOpen] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState("");

  const filtered = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("es");
    return processes.filter((process) => {
      const matchesQuery =
        !normalized ||
        [process.id, process.name, process.sourceLabel, process.owner ?? ""].some((value) =>
          value.toLocaleLowerCase("es").includes(normalized),
        );
      const matchesLevel = level === "all" || process.level === level;
      return matchesQuery && matchesLevel;
    });
  }, [level, query, processes]);

  const selected =
    processes.find((process) => process.id === selectedId) ?? processes[0];
  if (!selected) return <p role="status">{error || (pending ? "Consultando procesos…" : "Sin procesos disponibles.")}</p>;
  const parent = selected.parentId
    ? processes.find((process) => process.id === selected.parentId)
    : undefined;
  const children = processes.filter(
    (process) => process.parentId === selected.id,
  );

  const processCount = processes.filter((process) => process.level === "process").length;
  const subprocessCount = processes.length - processCount;
  const hierarchyCount = processes.filter((process) =>
    processes.some((candidate) => candidate.parentId === process.id),
  ).length;
  const draftCount = processes.filter((process) => process.status === "Borrador").length;

  return (
    <>
      <section className="module-heading">
        <div>
          <p className="module-kicker">Configuración base</p>
          <h2>Procesos y subprocesos</h2>
          <p>Jerarquía validada del Metro Map, preparada para asignar alcance.</p>
        </div>
        <div className="module-heading-actions">
          <span className="draft-badge">{draftCount} en borrador</span>
          <button className="button button-primary" type="button" onClick={() => setEditorOpen(true)}>
            <FilePenLine size={17} /> Editar Metro Map
          </button>
        </div>
      </section>

      <section className="metric-grid" aria-label="Resumen de procesos">
        <ProcessMetric label="Procesos" value={processCount} tone="neutral" />
        <ProcessMetric label="Subprocesos" value={subprocessCount} tone="success" />
        <ProcessMetric label="Jerarquías" value={hierarchyCount} tone="warning" />
        <ProcessMetric label="Alcance pendiente" value={draftCount} tone="danger" />
      </section>

      <section className="metromap-source" aria-label="Archivo fuente del Metro Map">
        <span className="metromap-source-icon"><Map size={20} /></span>
        <div className="metromap-source-copy">
          <small>Archivo fuente cargado</small>
          <strong>MetroMap Towel.drawio</strong>
          <span>
            2 páginas: Towel y T
            {lastSavedAt ? ` · edición local ${new Date(lastSavedAt).toLocaleString("es-MX")}` : ""}
          </span>
        </div>
        <a
          className="icon-button metromap-download"
          href="/api/metromap?download=1"
          title="Descargar archivo original"
        >
          <Download size={18} />
        </a>
      </section>

      {(notice || error) && <p role="alert" className="form-error">{notice || error}</p>}
      <section className="configuration-layout process-directory">
        <div className="configuration-list-panel">
          <div className="configuration-toolbar">
            <label className="panel-search">
              <Search size={16} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Buscar proceso"
                aria-label="Buscar proceso"
              />
            </label>
            <select
              aria-label="Filtrar por nivel"
              value={level}
              onChange={(event) => setLevel(event.target.value)}
            >
              <option value="all">Todos</option>
              <option value="process">Procesos</option>
              <option value="subprocess">Subprocesos</option>
            </select>
          </div>
          <div className="configuration-count">{filtered.length} elementos</div>
          <div className="process-list">
            {filtered.map((process) => (
              <button
                className={`process-row ${
                  process.id === selected.id ? "process-row-selected" : ""
                } ${process.level === "subprocess" ? "process-row-child" : ""}`}
                key={process.id}
                type="button"
                onClick={() => { setSelectedId(process.id); setNotice(""); }}
              >
                <span className="process-row-icon">
                  {process.level === "subprocess" ? (
                    <CornerDownRight size={15} />
                  ) : (
                    <CircleDot size={16} />
                  )}
                </span>
                <span className="process-row-copy">
                  <strong>{process.name}</strong>
                  {process.owner && <span className="position-holder">{process.owner}</span>}
                  <small>{process.id}{process.parentId ? ` · ${process.parentId}` : ""}</small>
                </span>
                <span className={`level-badge level-${process.level}`}>
                  {process.level === "process" ? "Proceso" : "Subproceso"}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="configuration-detail-panel">
          <div className="configuration-detail-header">
            <span className="detail-eyebrow">
              <Network size={14} /> {selected.id}
            </span>
            <h3>{selected.name}</h3>
            <div className="detail-status-row">
              <span className="status-badge status-open">{selected.status}</span>
              <span className="scope-badge">Alcance · {selected.scope}</span>
            </div>
          </div>

          <div className="configuration-facts">
            <div>
              <span><Network size={16} /></span>
              <div><small>Nivel</small><strong>{selected.level === "process" ? "Proceso" : "Subproceso"}</strong></div>
            </div>
            <div>
              <span><CornerDownRight size={16} /></span>
              <div><small>Proceso padre</small><strong>{parent?.name ?? "No aplica"}</strong></div>
            </div>
            <div>
              <span><CircleDot size={16} /></span>
              <div><small>Representación</small><strong>{selected.representation}</strong></div>
            </div>
            <div>
              <span><Building2 size={16} /></span>
              <div><small>Área</small><strong>{selected.area || "Por asignar"}</strong></div>
            </div>
            <div>
              <span><UserRound size={16} /></span>
              <div><small>Responsable</small><strong>{selected.owner || "Por asignar"}</strong></div>
            </div>
          </div>

          <section className="configuration-section">
            <div className="section-title-row">
              <h4>Nombre en Metro Map</h4>
            </div>
            <p>{selected.sourceLabel}</p>
            <label className="process-audit-setting">
              <input type="checkbox" checked={selected.included} disabled={!canManage || saving}
                onChange={event => void include(selected.id,event.target.checked)} />
              Incluir en el programa de auditorías
            </label>
          </section>

          <section className="configuration-section">
            <div className="section-title-row">
              <h4>Organigrama del proceso</h4>
            </div>
            <ProcessPositionTree processId={selected.id} positions={positions} />
          </section>

          {children.length > 0 ? (
            <section className="configuration-section">
              <div className="section-title-row">
                <h4>Subprocesos</h4>
                <span className="count-badge">{children.length}</span>
              </div>
              <div className="child-process-list">
                {children.map((child) => (
                  <button key={child.id} type="button" onClick={() => setSelectedId(child.id)}>
                    <CornerDownRight size={15} />
                    <span><strong>{child.name}</strong><small>{child.id}</small></span>
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          <div className="configuration-actions">
            <button className="button button-secondary" type="button" disabled>
              Asignar responsable
            </button>
            <button className="button button-primary" type="button" disabled>
              Definir alcance
            </button>
          </div>
        </div>
      </section>

      {editorOpen ? (
        <MetroMapEditor
          selected={selected}
          onClose={() => setEditorOpen(false)}
          onSaved={setLastSavedAt}
        />
      ) : null}
    </>
  );
}

function ProcessMetric({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "neutral" | "success" | "warning" | "danger";
}) {
  return (
    <div className={`metric metric-${tone}`}>
      <span className="metric-icon"><Network size={18} /></span>
      <div><strong>{value}</strong><span>{label}</span></div>
    </div>
  );
}
