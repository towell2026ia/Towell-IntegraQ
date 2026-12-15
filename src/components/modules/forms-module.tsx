"use client";

import {
  Bot,
  ChevronRight,
  Code2,
  Database,
  Download,
  FileInput,
  FileSpreadsheet,
  Image as ImageIcon,
  LayoutDashboard,
  LoaderCircle,
  Plus,
  Save,
  Search,
  Settings2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";

import { FormShare } from "./form-share";
import { FormCapture } from "./form-capture";
import type { StudioControls } from "./live-forms-module";
import { conflictNotice, FormsError, readStudioForm, saveCapture, type StructureOperation } from "@/lib/forms-studio";
import { FormIntelligenceDashboard } from "@/components/modules/form-intelligence-dashboard";
import { processCatalog } from "@/lib/configuration-data";
import {
  createDraftAppForm,
  createImportedAppForm,
  generateDashboardDefinition,
  serializeFormRecordsToCsv, formHistoryFields, formatFormDateValue, historicalValue, type AppFormRecord,
  type AppFormDefinition,
  type AppFormField,
  type AppFormFieldType,
  type AppFormValue,
} from "@/lib/form-data";
import type { FormImportDraft } from "@/lib/form-import-data";
import { isAdministrator, type ActiveSession } from "@/lib/session-data";

type FormsView = "dashboard" | "structure" | "history";

const fieldTypeLabels: Record<AppFormFieldType, string> = {
  text: "Texto",
  number: "Número",
  date: "Fecha",
  select: "Lista",
  textarea: "Texto largo",
};

const dateFormatter = new Intl.DateTimeFormat("es-MX", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});

export function FormsModule({
  forms,
  onFormsChange,
  session, studio,
}: {
  forms: AppFormDefinition[];
  onFormsChange: (forms: AppFormDefinition[]) => void;
  session: ActiveSession;
  studio?: StudioControls;
}) {
  const documentAdministrator = isAdministrator(session);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState(forms[0]?.id ?? "");
  const [view, setView] = useState<FormsView>("dashboard");
  const [configurationOpen, setConfigurationOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [agentInstruction, setAgentInstruction] = useState(
    forms[0]?.dashboard.objective ?? "",
  );
  const [categoryFieldId, setCategoryFieldId] = useState(
    forms[0]?.dashboard.categoryField ?? "",
  );
  const [metricFieldId, setMetricFieldId] = useState(
    forms[0]?.dashboard.metricField ?? "",
  );
  const [capture,setCapture] = useState<AppFormRecord | "new" | null>(null);
  const [notice, setNotice] = useState("");
  const [comparison, setComparison] = useState<AppFormDefinition | null>(null);
  const [checking, setChecking] = useState(false);

  const filteredForms = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("es-MX");
    return forms.filter((form) => {
      const process = processCatalog.find((item) => item.id === form.processId);
      return (
        !normalized ||
        [form.registrationNumber, form.name, process?.name ?? ""].some((value) =>
          value.toLocaleLowerCase("es-MX").includes(normalized),
        )
      );
    });
  }, [forms, query]);

  const selectedForm =
    forms.find((form) => form.id === selectedId) ?? filteredForms[0] ?? forms[0];
  const selectedProcess = processCatalog.find(
    (process) => process.id === selectedForm?.processId,
  );

  const access = selectedForm?.access;
  const conflict = !!selectedForm && !!studio?.conflict(selectedForm.id);
  const reviewing = comparison?.id === selectedForm?.id && !!comparison;
  const saveBlocked = conflict || checking || reviewing || !!studio?.busy;
  const canRead = !studio || !!access?.read;
  const canDesign = !studio || !!access?.design;
  const canConfigure = !studio || !!access?.configure;
  const summaryForms = studio ? forms.filter(form => form.access?.read) : forms;
  const canCreate = !studio || studio.processes.length > 0;
  const visibleView = view === "dashboard" && !canRead && !canConfigure ? "structure" : view;
  const allowedProcesses = studio ? studio.processes.map(id => ({id,name:studio.processNames[id] ?? id})) : processCatalog;

  async function commit(form: AppFormDefinition, op: StructureOperation, message: string) {
    if (!studio) return;
    setNotice("Guardando…");
    try {
      await studio.save(form,op);
      setNotice(message);
      if (op === "dashboard") setConfigurationOpen(false);
    } catch (e) {
      if (e instanceof FormsError && e.conflict) {
        setNotice("");
        return;
      }
      setNotice("Cambios pendientes de guardar. " + (e instanceof Error ? e.message : "No se pudo confirmar el guardado."));
    }
  }

  async function consultCurrent() {
    if (!selectedForm || !studio) return;
    setChecking(true);
    setNotice("");
    try {
      const latest = await readStudioForm(selectedForm.id);
      if (!latest?.registrationNumber || !(latest.access?.design || latest.access?.configure)) {
        setNotice("La versión vigente ya no está disponible para edición.");
        return;
      }
      setComparison(latest);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No se pudo consultar la versión vigente.");
    } finally {
      setChecking(false);
    }
  }

  function applyReview(reviewed: AppFormDefinition) {
    if (!studio || !comparison) return;
    studio.reconcile(comparison, reviewed);
    setAgentInstruction(reviewed.dashboard.objective);
    setCategoryFieldId(reviewed.dashboard.categoryField);
    setMetricFieldId(reviewed.dashboard.metricField ?? "");
    setNotice(reviewed === comparison ? "Versión vigente recuperada." : "Cambios pendientes de guardar");
    setComparison(null);
  }
  async function removeDraft(draft: AppFormRecord) {
    if (!studio || !selectedForm || !window.confirm("¿Eliminar este borrador de respuesta?")) return;
    try {
      await saveCapture("discard",selectedForm.id,{recordId:draft.id,version:draft.version!,values:draft.values,revision:draft.updatedAt!});
      await studio.refresh(selectedForm.id);
      setNotice("Borrador eliminado.");
    } catch (e) { setNotice("Cambios pendientes de guardar. " + (e instanceof Error ? e.message : "")); }
  }

  function updateSelected(
    updater: (form: AppFormDefinition) => AppFormDefinition,
  ) {
    if (!selectedForm) return;
    setNotice(studio ? "Cambios pendientes de guardar" : "");
    onFormsChange(
      forms.map((form) => (form.id === selectedForm.id ? updater(form) : form)),
    );
  }

  function generateDashboard() {
    if (!selectedForm) return;
    const next = {
      ...selectedForm,
      dashboard: generateDashboardDefinition(
        selectedForm,
        agentInstruction,
        new Date().toISOString(),
        {
          categoryField: categoryFieldId,
          metricField: metricFieldId || undefined,
        },
      ),
    };
    if (studio) { void commit(next,"dashboard","Dashboard guardado y verificado."); return; }
    updateSelected(() => next);
    setNotice("Dashboard actualizado en demostración");
    setConfigurationOpen(false);
  }

  function saveStructure() {
    if (studio && selectedForm) { void commit(access?.approve ? selectedForm : { ...selectedForm,status:"Borrador" },"structure","Versión guardada y verificada."); return; }
    updateSelected((form) => ({
      ...form,
      version: form.version + 1,
      dashboard: {
        ...form.dashboard,
        generatedAt: new Date().toISOString(),
      },
    }));
    setNotice("Versión actualizada en demostración");
  }

  function addField() {
    updateSelected((form) => {
      const ids = new Set(form.fields.map((field) => field.id));
      let index = form.fields.length + 1;
      while (ids.has(`campo${index}`)) index += 1;
      return {
        ...form,
        fields: [
          ...form.fields,
          {
            id: `campo${index}`,
            label: "Nuevo campo",
            type: "text",
            required: false,
          },
        ],
      };
    });
  }

  function updateField(fieldId: string, changes: Partial<AppFormField>) {
    updateSelected((form) => ({
      ...form,
      fields: form.fields.map((field) =>
        field.id === fieldId ? { ...field, ...changes } : field,
      ),
    }));
  }

  function removeField(fieldId: string) {
    const remainingFields = selectedForm?.fields.filter(
      (field) => field.id !== fieldId,
    ) ?? [];
    if (categoryFieldId === fieldId) {
      setCategoryFieldId(
        remainingFields.find((field) => field.type === "select")?.id ?? "",
      );
    }
    if (metricFieldId === fieldId) {
      setMetricFieldId(
        remainingFields.find((field) => field.type === "number")?.id ?? "",
      );
    }
    updateSelected((form) => {
      const fields = form.fields.filter((field) => field.id !== fieldId);
      const dashboard = [
        form.dashboard.categoryField,
        form.dashboard.metricField,
        ...form.dashboard.insights.map((insight) => insight.fieldId),
      ].includes(fieldId)
        ? generateDashboardDefinition(
            { ...form, fields },
            form.dashboard.objective,
          )
        : form.dashboard;
      return { ...form, fields, dashboard };
    });
  }

  function selectForm(formId: string) {
    const target = forms.find((form) => form.id === formId);
    setSelectedId(formId);
    setComparison(null);
    setCapture(null);
    setView("dashboard");
    setConfigurationOpen(false);
    setAgentInstruction(target?.dashboard.objective ?? "");
    setCategoryFieldId(target?.dashboard.categoryField ?? "");
    setMetricFieldId(target?.dashboard.metricField ?? "");
    setNotice("");
  }

  function addCreatedForm(form: AppFormDefinition) {
    onFormsChange([...forms, form]);
    if (studio) void commit(form,"structure","Formulario guardado y verificado.");
    setSelectedId(form.id);
    setView("structure");
    setAgentInstruction(form.dashboard.objective);
    setCategoryFieldId(form.dashboard.categoryField);
    setMetricFieldId(form.dashboard.metricField ?? "");
    if (!studio) setNotice("");
  }

  return (
    <>
      <section className="module-heading forms-module-heading">
        <div>
          <p className="module-kicker">Configuración</p>
          <h2>Formularios y dashboards</h2>
          <p>Diseño central de formularios, resultados e historial.</p>
        </div>
        <div className="forms-heading-actions">
          {documentAdministrator && canCreate ? <button className="button button-secondary" type="button" onClick={() => setImportOpen(true)}>
            <Upload size={16} /> Importar con IA
          </button> : null}
          {canCreate && <button className="button button-primary" type="button" disabled={studio?.busy || checking} onClick={() => setCreateOpen(true)}>
            <Plus size={16} /> Nuevo formulario
          </button>}
        </div>
      </section>

      {(!studio || forms.some(f => f.access?.read)) && <section className="metric-grid" aria-label="Resumen de formularios">
        <FormMetric label="Formularios" value={summaryForms.length} />
        <FormMetric label="Activos" value={summaryForms.filter((form) => form.status === "Activo").length} />
        <FormMetric label="Procesos vinculados" value={new Set(summaryForms.map((form) => form.processId)).size} />
        <FormMetric label="Dashboards configurados" value={summaryForms.filter((form) => form.dashboard.insights.length > 0).length} />
      </section>}

      <section className="forms-studio-layout">
        <aside className="forms-catalog-panel">
          <label className="panel-search forms-search">
            <Search size={16} />
            <input
              aria-label="Buscar formulario"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar formulario"
            />
          </label>
          <div className="configuration-count">{filteredForms.length} formularios</div>
          <div className="forms-catalog-list">
            {filteredForms.map((form) => {
              const process = processCatalog.find((item) => item.id === form.processId);
              return (
                <button
                  className={form.id === selectedForm?.id ? "selected" : ""}
                  key={form.id}
                  disabled={studio?.busy || checking}
                  type="button"
                  onClick={() => selectForm(form.id)}
                >
                  <span className="forms-catalog-code">{form.registrationNumber}</span>
                  <span>
                    <strong>{form.name}</strong>
                    <small>{form.processId} · {form.processName ?? process?.name}</small>
                  </span>
                  <ChevronRight size={15} />
                </button>
              );
            })}
          </div>
        </aside>

        <div className="forms-studio-workspace">
          {selectedForm ? (
            <>
              <header className="forms-studio-header">
                <div>
                  <span className="detail-eyebrow"><FileInput size={14} /> {selectedForm.registrationNumber}</span>
                  <h3>{selectedForm.name}</h3>
                  <p>{selectedForm.processId} · {selectedForm.processName ?? selectedProcess?.name} · Versión {selectedForm.version}</p>
                </div>
                <span className={`quality-state ${selectedForm.status === "Activo" ? "success" : "warning"}`}>{selectedForm.status}</span>
              </header>

              <nav className="forms-studio-tabs" aria-label="Vistas de diseño del formulario">
                {(canRead || canConfigure) && <button className={visibleView === "dashboard" ? "active" : ""} type="button" onClick={() => setView("dashboard")}>
                  <LayoutDashboard size={15} /> Dashboard
                </button>}
                {(canRead || canDesign) && <button className={visibleView === "structure" ? "active" : ""} type="button" onClick={() => setView("structure")}>
                  <Code2 size={15} /> Estructura
                </button>}
                {canRead && <button className={visibleView === "history" ? "active" : ""} type="button" onClick={() => setView("history")}>
                  <Database size={15} /> Historial
                </button>}
              </nav>

              {conflict && <div role="alert" className="forms-save-notice">{conflictNotice}</div>}
              {(notice || (!conflict && studio?.dirty(selectedForm.id))) && <div role="status" className="forms-save-notice">{notice}{!conflict && studio?.dirty(selectedForm.id) && !notice.startsWith("Cambios pendientes") && notice !== "Guardando…" ? " Cambios pendientes de guardar" : ""}</div>}
              {studio && !reviewing && (conflict || (studio.dirty(selectedForm.id) && selectedForm.revision)) &&
                <button type="button" className="button button-secondary" disabled={checking || studio.busy} onClick={consultCurrent}>
                  {checking ? "Consultando…" : "Consultar versión vigente"}
                </button>}
              {reviewing && comparison && <FormRevisionReview local={selectedForm} latest={comparison}
                onApply={applyReview} onClose={() => setComparison(null)} />}
              {studio && access?.configure && selectedForm.revision && <div className="forms-toolbar-actions">
                <FormShare key={selectedForm.id} id={selectedForm.id} code={selectedForm.registrationNumber}
                  active={selectedForm.status==="Activo" && !studio.dirty(selectedForm.id) && !saveBlocked} />
              </div>}
              {studio && access?.capture && <div className="forms-toolbar-actions">
                <button type="button" className="button button-secondary" onClick={() => setCapture("new")}>Capturar respuesta</button>
                {selectedForm.drafts?.map(draft => <span key={draft.id}>
                  <button type="button" className="button button-secondary" onClick={() => setCapture(draft)}>Continuar borrador · {draft.id.slice(0,8)}</button>
                  {access.removeDraft && <button type="button" className="icon-button" aria-label="Eliminar borrador de respuesta" onClick={() => void removeDraft(draft)}><Trash2 size={15}/></button>}
                </span>)}
              </div>}
              {studio && access?.remove && <button type="button" disabled={saveBlocked} className="button button-secondary" onClick={() => {
                if(window.confirm("¿Eliminar este borrador de formulario?")) void commit(selectedForm,"retire","Borrador eliminado.");
              }}>Eliminar borrador de formulario</button>}
              {capture && studio && access?.capture && <FormCapture key={selectedForm.id + (capture === "new" ? "new" : capture.id)}
                form={selectedForm} draft={capture === "new" ? undefined : capture} storageKey={studio.storageKey}
                onClose={() => setCapture(null)} onSaved={async record => {
                  await studio.refresh(selectedForm.id);
                  setNotice(record.number ? "Respuesta registrada · " + record.number : "Borrador guardado y verificado.");
                }} />}

              {visibleView === "dashboard" && (canRead || canConfigure) ? (
                <div className="forms-dashboard-designer">
                  <div className="forms-view-toolbar">
                    <div>
                      <small>Dashboard individual</small>
                      <strong>Resultados y hallazgos</strong>
                    </div>
                    {canConfigure && <button className="button button-secondary" type="button" onClick={() => { setAgentInstruction(selectedForm.dashboard.objective); setCategoryFieldId(selectedForm.dashboard.categoryField); setMetricFieldId(selectedForm.dashboard.metricField ?? ""); setConfigurationOpen((open) => !open); }}>
                      <Settings2 size={16} /> Configurar
                    </button>}
                  </div>

                  {configurationOpen && canConfigure ? (
                    <section className="form-agent-studio">
                      <header>
                        <span><Bot size={18} /></span>
                        <div><small>Agente vibecoding</small><strong>Configurar dashboard inteligente</strong></div>
                        <button className="icon-button" type="button" onClick={() => setConfigurationOpen(false)} title="Cerrar" aria-label="Cerrar configuración"><X size={16} /></button>
                      </header>
                      <div className="form-agent-fields">
                        <label className="form-agent-objective">
                          <span>Instrucción y objetivo</span>
                          <textarea value={agentInstruction} onChange={(event) => setAgentInstruction(event.target.value)} />
                        </label>
                        <label>
                          <span>Campo de resultado</span>
                          <select value={categoryFieldId} onChange={(event) => setCategoryFieldId(event.target.value)}>
                            {selectedForm.fields.filter((field) => field.type === "select").map((field) => <option value={field.id} key={field.id}>{field.label}</option>)}
                          </select>
                        </label>
                        <label>
                          <span>Métrica numérica</span>
                          <select value={metricFieldId} onChange={(event) => setMetricFieldId(event.target.value)}>
                            <option value="">Sin métrica numérica</option>
                            {selectedForm.fields.filter((field) => field.type === "number").map((field) => <option value={field.id} key={field.id}>{field.label}</option>)}
                          </select>
                        </label>
                      </div>
                      <footer>
                        <span>Versión actual: {selectedForm.dashboard.version}</span>
                        <button className="button button-primary" type="button" onClick={generateDashboard} disabled={!categoryFieldId || saveBlocked}>
                          <Bot size={16} /> Generar dashboard
                        </button>
                      </footer>
                    </section>
                  ) : null}

                  {canRead && <FormIntelligenceDashboard form={selectedForm} />}
                </div>
              ) : null}

              {visibleView === "structure" && (canRead || canDesign) ? (
                <fieldset style={{ display: "contents" }} disabled={!canDesign || studio?.busy || reviewing || checking}><FormStructureEditor
                  saveBlocked={saveBlocked}
                  lockedIdentity={!!studio && !!selectedForm.revision} canApprove={!studio || !!access?.approve} processes={selectedForm.revision ? [{id:selectedForm.processId,name:selectedForm.processName ?? selectedProcess?.name ?? selectedForm.processId}] : allowedProcesses}
                  form={selectedForm}
                  onAddField={addField}
                  onRemoveField={documentAdministrator && canDesign ? removeField : undefined}
                  onSave={saveStructure}
                  onUpdateField={updateField}
                  onUpdateForm={(changes) => updateSelected((form) => ({ ...form, ...changes }))}
                /></fieldset>
              ) : null}

              {visibleView === "history" && canRead ? <FormHistory form={selectedForm} /> : null}
            </>
          ) : (
            <div className="forms-empty-state"><FileInput size={24} /><strong>Sin formularios</strong></div>
          )}
        </div>
      </section>

      {createOpen && canCreate ? (
        <CreateFormDialog processes={allowedProcesses}
          onClose={() => setCreateOpen(false)}
          onCreate={(form) => {
            addCreatedForm(form);
            setCreateOpen(false);
          }}
        />
      ) : null}

      {importOpen && documentAdministrator ? (
        <ImportFormDialog processes={allowedProcesses}
          onClose={() => setImportOpen(false)}
          onCreate={(form) => {
            addCreatedForm(form);
            setImportOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

function fieldDescription(field?: AppFormField) {
  if (!field) return "Campo ausente";
  return [field.label, fieldTypeLabels[field.type], field.required ? "Obligatorio" : "Opcional",
    field.unit, field.options?.join(", ")].filter(Boolean).join(" · ");
}

function FormRevisionReview({local, latest, onApply, onClose}: {
  local: AppFormDefinition;
  latest: AppFormDefinition;
  onApply: (form: AppFormDefinition) => void;
  onClose: () => void;
}) {
  const [choices, setChoices] = useState<Record<string, "mine" | "current">>({});
  const saved = new Map(latest.fields.map(field => [field.id,field]));
  const edited = new Map(local.fields.map(field => [field.id,field]));
  const ids = [...new Set([...saved.keys(), ...edited.keys()])];
  const changes = [
    { key:"name", label:"Nombre", mine:local.name, current:latest.name },
    { key:"status", label:"Estado", mine:local.status, current:latest.status },
    ...ids.map((id,index) => ({
      key:"field-"+id, label:"Campo "+(index+1),
      mine:fieldDescription(edited.get(id)), current:fieldDescription(saved.get(id)),
    })),
  ];
  if (latest.access?.configure) {
    const describe = (form: AppFormDefinition) => {
      const dash = form.dashboard;
      const label = (id?: string) => form.fields.find(field => field.id === id)?.label;
      return [dash.objective,label(dash.categoryField),label(dash.metricField)].filter(Boolean).join(" · ");
    };
    changes.push({key:"dashboard",label:"Dashboard",mine:describe(local),current:describe(latest)});
  }
  const differences = changes.filter(change => change.mine !== change.current);
  const keep = (key: string) => choices[key] === "mine";
  const fields = ids.map(id => (keep("field-"+id) ? edited : saved).get(id))
    .filter((field): field is AppFormField => Boolean(field));
  const keepLocal = differences.some(change => keep(change.key));
  function apply() {
    if (!keepLocal) return onApply(latest);
    onApply({...latest, fields, name:keep("name") ? local.name : latest.name,
      status:keep("status") ? local.status : latest.status,
      dashboard:keep("dashboard") ? local.dashboard : latest.dashboard});
  }
  return <section className="forms-history-view" aria-label="Comparar versiones">
    <div className="forms-view-toolbar"><div>
      <small>Versión vigente · {latest.version}</small>
      <strong>{differences.length ? "Elige qué valor conservar en cada cambio." : "La versión vigente coincide con tus datos."}</strong>
    </div></div>
    {differences.length > 0 && <div className="form-data-table-wrap"><table className="form-data-table">
      <thead><tr><th>Dato</th><th>Versión vigente</th><th>Mis cambios</th></tr></thead>
      <tbody>{differences.map(row => <tr key={row.key}>
        <th scope="row">{row.label}</th>
        {(["current","mine"] as const).map(side => <td key={side}><label>
          <input type="radio" name={row.key} checked={choices[row.key] === side}
            aria-label={row.label + (side === "mine" ? " · Mis cambios" : " · Versión vigente")}
            onChange={() => setChoices(old => ({...old,[row.key]:side}))} /> {row[side]}
        </label></td>)}
      </tr>)}</tbody>
    </table></div>}
    <footer className="form-create-actions">
      <button type="button" className="button button-secondary" onClick={onClose}>Volver sin aplicar</button>
      <button type="button" className="button button-primary" onClick={apply}
        disabled={!fields.length || differences.some(row => !choices[row.key])}>
        {keepLocal ? "Aplicar selección al borrador" : "Usar versión vigente"}
      </button>
    </footer>
  </section>;
}

function FormStructureEditor({
  saveBlocked,
  form,
  onAddField,
  onRemoveField,
  onSave,
  onUpdateField,
  onUpdateForm, lockedIdentity, canApprove, processes,
}: {
  saveBlocked: boolean; lockedIdentity: boolean; canApprove: boolean; processes: {id:string;name:string}[];
  form: AppFormDefinition;
  onAddField: () => void;
  onRemoveField?: (fieldId: string) => void;
  onSave: () => void;
  onUpdateField: (fieldId: string, changes: Partial<AppFormField>) => void;
  onUpdateForm: (changes: Partial<AppFormDefinition>) => void;
}) {
  return (
    <div className="forms-structure-editor">
      <div className="forms-view-toolbar">
        <div><small>Definición</small><strong>Estructura del formulario</strong></div>
        <div className="forms-toolbar-actions">
          <button className="button button-secondary" type="button" onClick={onAddField}><Plus size={16} /> Campo</button>
          <button className="button button-primary" type="button" disabled={saveBlocked} onClick={onSave}><Save size={16} /> Guardar versión</button>
        </div>
      </div>

      <div className="forms-metadata-grid">
        <label><span>Número de registro</span><input disabled={lockedIdentity} value={form.registrationNumber} onChange={(event) => onUpdateForm({ registrationNumber: event.target.value.toLocaleUpperCase("es-MX") })} /></label>
        <label className="forms-metadata-name"><span>Nombre</span><input value={form.name} onChange={(event) => onUpdateForm({ name: event.target.value })} /></label>
        <label><span>Proceso</span><select disabled={lockedIdentity} value={form.processId} onChange={(event) => onUpdateForm({ processId: event.target.value })}>{processes.map((process) => <option value={process.id} key={process.id}>{process.id} · {process.name}</option>)}</select></label>
        <label><span>Estado</span><select value={form.status} onChange={(event) => onUpdateForm({ status: event.target.value as AppFormDefinition["status"] })}><option disabled={!canApprove}>Activo</option><option>Borrador</option></select></label>
      </div>

      <div className="forms-field-list">
        {form.fields.map((field, index) => (
          <article key={field.id}>
            <span className="forms-field-index">{index + 1}</span>
            <label><span>Etiqueta</span><input value={field.label} onChange={(event) => onUpdateField(field.id, { label: event.target.value })} /></label>
            <label><span>Tipo</span><select value={field.type} onChange={(event) => {
              const type = event.target.value as AppFormFieldType;
              onUpdateField(field.id, { type, options: type === "select" ? field.options ?? ["Opción 1", "Opción 2"] : undefined, unit: type === "number" ? field.unit : undefined });
            }}>{Object.entries(fieldTypeLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
            {field.type === "select" ? <label className="forms-field-options"><span>Opciones</span><input value={field.options?.join(", ") ?? ""} onChange={(event) => onUpdateField(field.id, { options: event.target.value.split(",").map((option) => option.trim()).filter(Boolean) })} /></label> : null}
            {field.type === "number" ? <label className="forms-field-unit"><span>Unidad</span><input value={field.unit ?? ""} onChange={(event) => onUpdateField(field.id, { unit: event.target.value })} /></label> : null}
            <label className="forms-required-toggle"><input type="checkbox" checked={field.required} onChange={(event) => onUpdateField(field.id, { required: event.target.checked })} /><span>Obligatorio</span></label>
            <code>{field.id}</code>
            {onRemoveField && <button className="icon-button" type="button" onClick={() => onRemoveField(field.id)} disabled={form.fields.length === 1} title="Eliminar campo" aria-label={`Eliminar ${field.label}`}><Trash2 size={15} /></button>}
          </article>
        ))}
      </div>
    </div>
  );
}

function FormHistory({ form }: { form: AppFormDefinition }) {
  const columns = formHistoryFields(form);
  return (
    <div className="forms-history-view">
      <div className="forms-view-toolbar">
        <div><small>Historial de llenado</small><strong>{form.records.length} registros</strong></div>
        {(!form.access || form.access.export) && <button className="button button-secondary" type="button" onClick={() => exportRecords(form)}><Download size={16} /> Exportar CSV</button>}
      </div>
      {form.records.length ? (
        <div className="form-data-table-wrap">
          <table className="form-data-table">
            <thead><tr><th>Registro</th><th>Captura</th><th>Estado</th>{columns.map((field,index) => <th key={index}>{field.label}</th>)}</tr></thead>
            <tbody>{form.records.map((record) => <tr key={record.id}><td><strong>{record.number ?? record.id}</strong>{record.version && <small> · V{record.version}</small>}</td><td>{dateFormatter.format(new Date(record.createdAt))}</td><td><span className="form-record-status">{record.status}</span>{record.origin && <small> · {record.origin}</small>}</td>{columns.map((field,index) => <td key={index}>{formatValue(historicalValue(record,field), field)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : <div className="forms-empty-state"><Database size={22} /><strong>Sin registros capturados</strong></div>}
    </div>
  );
}

function CreateFormDialog({
  onClose,
  onCreate, processes,
}: {
  processes: {id:string;name:string}[];
  onClose: () => void;
  onCreate: (form: AppFormDefinition) => void;
}) {
  const [registrationNumber, setRegistrationNumber] = useState("");
  const [name, setName] = useState("");
  const [processId, setProcessId] = useState(processes[0]?.id ?? "");

  return (
    <div className="form-structure-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form className="form-create-dialog" role="dialog" aria-modal="true" onSubmit={(event) => {
        event.preventDefault();
        const createdAt = new Date().toISOString();
        onCreate(createDraftAppForm({ id: crypto.randomUUID(), registrationNumber, name, processId, createdAt }));
      }}>
        <header className="form-structure-dialog-header">
          <span><FileInput size={18} /></span>
          <div><small>Alta</small><h4>Nuevo formulario</h4></div>
          <button className="icon-button" type="button" onClick={onClose} title="Cerrar" aria-label="Cerrar"><X size={17} /></button>
        </header>
        <div className="form-create-fields">
          <label><span>Número de registro</span><input autoFocus value={registrationNumber} onChange={(event) => setRegistrationNumber(event.target.value)} placeholder="F-XX-00" required /></label>
          <label><span>Nombre</span><input value={name} onChange={(event) => setName(event.target.value)} required /></label>
          <label><span>Proceso</span><select value={processId} onChange={(event) => setProcessId(event.target.value)}>{processes.map((process) => <option value={process.id} key={process.id}>{process.id} · {process.name}</option>)}</select></label>
        </div>
        <footer className="form-create-actions"><button className="button button-secondary" type="button" onClick={onClose}>Cancelar</button><button className="button button-primary" type="submit"><Plus size={16} /> Crear formulario</button></footer>
      </form>
    </div>
  );
}

function ImportFormDialog({
  onClose,
  onCreate, processes,
}: {
  processes: {id:string;name:string}[];
  onClose: () => void;
  onCreate: (form: AppFormDefinition) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [draft, setDraft] = useState<FormImportDraft | null>(null);
  const [processId, setProcessId] = useState(processes[0]?.id ?? "");
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState("");

  async function analyzeFile() {
    if (!file) return;
    setAnalyzing(true);
    setError("");
    try {
      const body = new FormData();
      body.set("file", file);
      const response = await fetch("/api/ai/form-import", {
        method: "POST",
        body,
      });
      const payload = (await response.json()) as {
        draft?: FormImportDraft;
        error?: string;
      };
      if (!response.ok || !payload.draft) {
        throw new Error(payload.error ?? "No fue posible interpretar el archivo.");
      }
      setDraft(payload.draft);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "No fue posible interpretar el archivo.",
      );
    } finally {
      setAnalyzing(false);
    }
  }

  function updateDraft(changes: Partial<FormImportDraft>) {
    setDraft((current) => (current ? { ...current, ...changes } : current));
  }

  function updateDraftField(fieldId: string, changes: Partial<AppFormField>) {
    setDraft((current) =>
      current
        ? {
            ...current,
            fields: current.fields.map((field) =>
              field.id === fieldId ? { ...field, ...changes } : field,
            ),
          }
        : current,
    );
  }

  function removeDraftField(fieldId: string) {
    setDraft((current) =>
      current && current.fields.length > 1
        ? { ...current, fields: current.fields.filter((field) => field.id !== fieldId) }
        : current,
    );
  }

  function addDraftField() {
    setDraft((current) => {
      if (!current) return current;
      const index = current.fields.length + 1;
      return {
        ...current,
        fields: [
          ...current.fields,
          {
            id: `campoImportado${index}`,
            label: "Nuevo campo",
            type: "text",
            required: false,
          },
        ],
      };
    });
  }

  function createImportedForm() {
    if (!draft) return;
    const createdAt = new Date().toISOString();
    onCreate(
      createImportedAppForm({
        id: crypto.randomUUID(),
        registrationNumber: draft.registrationNumber,
        name: draft.name,
        processId,
        fields: draft.fields,
        createdAt,
      }),
    );
  }

  return (
    <div className="form-structure-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="form-import-dialog" role="dialog" aria-modal="true" aria-labelledby="form-import-title">
        <header className="form-structure-dialog-header">
          <span><Bot size={18} /></span>
          <div><small>Agente importador</small><h4 id="form-import-title">Generar desde Excel o fotografía</h4></div>
          <button className="icon-button" type="button" onClick={onClose} title="Cerrar" aria-label="Cerrar importación"><X size={17} /></button>
        </header>

        <div className="form-import-body">
          {!draft ? (
            <>
              <label className={`form-import-drop ${file ? "has-file" : ""}`}>
                <input
                  type="file"
                  accept=".xlsx,.xlsm,image/jpeg,image/png,image/webp"
                  onChange={(event) => {
                    setFile(event.target.files?.[0] ?? null);
                    setDraft(null);
                    setError("");
                  }}
                />
                <span className="form-import-drop-icon">
                  {file?.type.startsWith("image/") ? <ImageIcon size={22} /> : <FileSpreadsheet size={22} />}
                </span>
                <div>
                  <strong>{file?.name ?? "Seleccionar archivo"}</strong>
                  <small>XLSX, XLSM, JPG, PNG o WEBP · Máximo 15 MB</small>
                </div>
                <span className="button button-secondary"><Upload size={15} /> Examinar</span>
              </label>
              {error ? <div className="form-import-error">{error}</div> : null}
            </>
          ) : (
            <>
              <div className="form-import-result-header">
                <span className="form-import-source-icon">{draft.sourceType === "excel" ? <FileSpreadsheet size={18} /> : <ImageIcon size={18} />}</span>
                <div><small>{draft.sourceName}{draft.sheetName ? ` · ${draft.sheetName}` : ""}</small><strong>{draft.fields.length} campos interpretados</strong></div>
                <span className="form-import-confidence">{Math.round(draft.confidence * 100)}% confianza</span>
              </div>

              <div className="form-import-metadata">
                <label><span>Número de registro</span><input value={draft.registrationNumber} onChange={(event) => updateDraft({ registrationNumber: event.target.value.toLocaleUpperCase("es-MX") })} /></label>
                <label className="form-import-name"><span>Nombre</span><input value={draft.name} onChange={(event) => updateDraft({ name: event.target.value })} /></label>
                <label><span>Proceso</span><select value={processId} onChange={(event) => setProcessId(event.target.value)}>{processes.map((process) => <option value={process.id} key={process.id}>{process.id} · {process.name}</option>)}</select></label>
              </div>

              <div className="form-import-fields-heading">
                <div><small>Estructura detectada</small><strong>Campos del formulario</strong></div>
                <button className="button button-secondary" type="button" onClick={addDraftField}><Plus size={15} /> Campo</button>
              </div>
              <div className="form-import-field-list">
                {draft.fields.map((field, index) => (
                  <article key={field.id}>
                    <span>{index + 1}</span>
                    <label><small>Etiqueta</small><input value={field.label} onChange={(event) => updateDraftField(field.id, { label: event.target.value })} /></label>
                    <label><small>Tipo</small><select value={field.type} onChange={(event) => {
                      const type = event.target.value as AppFormFieldType;
                      updateDraftField(field.id, { type, options: type === "select" ? field.options ?? ["Opción 1", "Opción 2"] : undefined });
                    }}>{Object.entries(fieldTypeLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
                    <label className="forms-required-toggle"><input type="checkbox" checked={field.required} onChange={(event) => updateDraftField(field.id, { required: event.target.checked })} /><span>Obligatorio</span></label>
                    <button className="icon-button" type="button" onClick={() => removeDraftField(field.id)} disabled={draft.fields.length === 1} title="Eliminar campo" aria-label={`Eliminar ${field.label}`}><Trash2 size={15} /></button>
                  </article>
                ))}
              </div>
              {draft.warnings.length ? <div className="form-import-warnings">{draft.warnings.map((warning) => <p key={warning}>{warning}</p>)}</div> : null}
            </>
          )}
        </div>

        <footer className="form-import-actions">
          {draft ? <button className="button button-secondary" type="button" onClick={() => setDraft(null)}>Cambiar archivo</button> : <button className="button button-secondary" type="button" onClick={onClose}>Cancelar</button>}
          {draft ? (
            <button className="button button-primary" type="button" onClick={createImportedForm} disabled={!draft.name.trim() || !draft.registrationNumber.trim()}><Plus size={16} /> Crear borrador</button>
          ) : (
            <button className="button button-primary" type="button" onClick={analyzeFile} disabled={!file || analyzing}>
              {analyzing ? <LoaderCircle className="spin" size={16} /> : <Bot size={16} />}
              {analyzing ? "Interpretando" : "Interpretar archivo"}
            </button>
          )}
        </footer>
      </section>
    </div>
  );
}

function FormMetric({ label, value }: { label: string; value: number }) {
  return <div className="metric metric-neutral"><span className="metric-icon"><FileInput size={18} /></span><div><strong>{value}</strong><span>{label}</span></div></div>;
}

function exportRecords(form: AppFormDefinition) {
  const url = URL.createObjectURL(new Blob([serializeFormRecordsToCsv(form)], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${form.registrationNumber}-datos.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function formatValue(value: AppFormValue | undefined, field: AppFormField) {
  if (value === undefined || value === "") return "—";
  if (field.type === "date" && typeof value === "string") return formatFormDateValue(value);
  if (typeof value === "number") return `${value.toLocaleString("es-MX", { maximumFractionDigits: 1 })}${field.unit ? ` ${field.unit}` : ""}`;
  return value;
}
