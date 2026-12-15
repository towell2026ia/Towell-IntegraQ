"use client";

import { useEffect, useRef, useState } from "react";
import { FormsModule } from "./forms-module";
import type { ActiveSession } from "@/lib/session-data";
import { isAdministrator } from "@/lib/session-data";
import type { AppFormDefinition, FormStudioAccess } from "@/lib/form-data";
import { FormsError, pendingLegacyForms, readForms, saveStudioForm, type StructureOperation, type StudioList } from "@/lib/forms-studio";

type Edit = Pick<AppFormDefinition, "id" | "name" | "registrationNumber" | "processId" | "status" | "fields" | "dashboard" | "version" | "revision" | "aiReview">;
type Pending = Record<string, Edit>;
export interface StudioControls {
  forget: (id:string) => void;
  processes: string[];
  processNames: Record<string,string>;
  busy: boolean;
  dirty: (id: string) => boolean;
  save: (form: AppFormDefinition, op: StructureOperation) => Promise<void>;
  refresh: (id: string) => Promise<void>;
  conflict: (id: string) => boolean;
  reconcile: (latest: AppFormDefinition, reviewed: AppFormDefinition) => void;
  storageKey: string;
}

function editOf({ id,name,registrationNumber,processId,status,fields,dashboard,version,revision,aiReview }: AppFormDefinition): Edit {
  return { id,name,registrationNumber,processId,status,fields,dashboard,version,revision,aiReview };
}

export function LiveFormsModule({ session }: { session: ActiveSession }) {
  const storageKey = "integraq.forms.studio." + session.organizationId + "." + (session.authUserId ?? session.userId);
  const [catalog, setCatalog] = useState<StudioList | null>(null);
  const [pending,setPending] = useState<Pending>({});
  const [conflictIds, setConflictIds] = useState<Set<string>>(new Set());
  const operations = useRef(new Map<string, {id: string; payload: string}>());
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [attempt,setAttempt] = useState(0);
  const [legacy,setLegacy] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    readForms().then(data => {
      if (!current) return;
      try {
        const raw = sessionStorage.getItem(storageKey);
        if (raw) setPending(JSON.parse(raw));
        setLegacy(isAdministrator(session) ? pendingLegacyForms(localStorage.getItem("integraq.appForms.v1")) : null);
      } catch { /* Session storage is optional for restoring unsaved edits. */ }
      setCatalog(data);
      setError("");
    }).catch(() => { if (current) setError("No se pudo consultar el catálogo de formularios."); });
    return () => { current = false; };
  }, [session, storageKey, attempt]);
  useEffect(() => {
    if (catalog) {
      try { sessionStorage.setItem(storageKey,JSON.stringify(pending)); } catch { /* Edits remain in memory. */ }
    }
  },[catalog,pending,storageKey]);
  if (!catalog) return <p role="status">{error || "Cargando formularios…"} {error && <button className="button button-secondary" onClick={() => setAttempt(value => value + 1)}>Reintentar</button>}</p>;

  const forms = catalog.forms.map(form => {
    const edit = pending[form.id];
    return edit && (form.access?.design || form.access?.configure) ? { ...form, ...edit } : form;
  });
  for (const edit of Object.values(pending)) {
    if (edit.revision || !catalog.designProcesses.includes(edit.processId) || forms.some(f => f.id === edit.id)) continue;
    const access: FormStudioAccess = { design:true, read:false, configure:false, approve:false, capture:false, export:false, remove:false, removeDraft:false };
    forms.push({ ...edit,records:[],access });
  }
  function forget(id: string) {
    setPending(current => { const next={...current}; delete next[id]; return next; });
  }
  function replace(id: string, saved?: AppFormDefinition) {
    setCatalog(current => current && ({ ...current, forms: [...current.forms.filter(f => f.id !== id), ...(saved ? [saved] : [])].sort((a,b) => a.registrationNumber.localeCompare(b.registrationNumber)) }));
  }
  async function refresh(id: string) {
    const data = await readForms(id);
    const saved = data.forms.find(f => f.id===id && f.registrationNumber);
    replace(id,saved);
  }
  function conflict(id: string) {
    const edit = pending[id];
    return conflictIds.has(id) || Boolean(edit?.revision && catalog?.forms.find(item => item.id === id)?.revision !== edit.revision);
  }
  function reconcile(latest: AppFormDefinition, reviewed: AppFormDefinition) {
    replace(latest.id, latest);
    setConflictIds(current => {
      const next = new Set(current);
      next.delete(latest.id);
      return next;
    });
    if (reviewed === latest) forget(latest.id);
    else setPending(current => ({ ...current, [latest.id]:editOf(reviewed) }));
  }
  async function save(form: AppFormDefinition,op: StructureOperation) {
    if (busy) throw new Error("Hay un guardado en curso.");
    setBusy(true);
    const edit = editOf(form);
    if (op !== "retire") setPending(current => ({...current,[form.id]:edit}));
    try {
      const key = storageKey + ".operation." + form.id;
      const payload = JSON.stringify([op,edit]);
      let last = operations.current.get(key);
      if (!last) {
        try { last = JSON.parse(sessionStorage.getItem(key) ?? "null"); } catch { /* Use memory when storage is unavailable. */ }
      }
      const operationId = last?.payload === payload ? last.id : crypto.randomUUID();
      operations.current.set(key, {payload,id:operationId});
      try { sessionStorage.setItem(key,JSON.stringify({payload,id:operationId})); } catch { /* Kept in memory. */ }
      if (op==="structure" && form.aiReview) {
        const {checkDesignSave}=await import("@/lib/form-design-client");
        await checkDesignSave(form);
      }
      const saved = await saveStudioForm(op,form,operationId,Boolean(last));
      replace(form.id,op==="retire" ? undefined : saved);
      const previous = catalog?.forms.find(item => item.id === form.id);
      const structurePending = previous && (previous.name !== edit.name || previous.status !== edit.status || JSON.stringify(previous.fields) !== JSON.stringify(edit.fields));
      if (op === "dashboard" && structurePending) setPending(current => ({ ...current,[form.id]:{...edit,revision:saved.revision,dashboard:saved.dashboard} }));
      else forget(form.id);
      operations.current.delete(key);
      try { sessionStorage.removeItem(key); } catch { /* Optional session cache. */ }
    } catch (error) {
      if (error instanceof FormsError && error.conflict) {
        setConflictIds(current => new Set(current).add(form.id));
      }
      throw error;
    } finally { setBusy(false); }
  }
  function change(next: AppFormDefinition[]) {
    const changed = next.filter(form => forms.find(item => item.id === form.id) !== form);
    setPending(current => ({ ...current, ...Object.fromEntries(changed.map(form => [form.id,editOf(form)])) }));
  }
  return <>{legacy && <p role="status">{legacy}</p>}
    <FormsModule forms={forms} onFormsChange={change} session={session} studio={{forget,processes:catalog.designProcesses,processNames:catalog.processNames,busy,save,refresh,conflict,reconcile,dirty:id => Boolean(pending[id]),storageKey}} />
  </>;
}
