"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { AppFormDefinition, AppFormRecord, AppFormValue } from "@/lib/form-data";
import { saveCapture, type CaptureOperation } from "@/lib/forms-studio";

export function FormCapture({form,draft,storageKey,onClose,onSaved}: {
  form: AppFormDefinition; draft?: AppFormRecord; storageKey: string;
  onClose: () => void; onSaved: (record: AppFormRecord) => Promise<void>;
}) {
  const key = storageKey + ".capture." + form.id + "." + (draft?.id ?? "new");
  const [entry,setEntry] = useState(() => {
    const initial = { id:draft?.id ?? crypto.randomUUID(), attempted:false, values:draft?.values ?? {}, revision:draft?.updatedAt ?? null,
      fields:draft?.fields ?? form.captureFields ?? [], version:draft?.version ?? form.captureVersion! };
    try {
      const raw = sessionStorage.getItem(key);
      if (raw) return JSON.parse(raw) as typeof initial;
    } catch { /* Keep input available when browser storage is disabled. */ }
    return initial;
  });
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  useEffect(() => {
    try { sessionStorage.setItem(key,JSON.stringify(entry)); } catch { /* Local recovery is optional. */ }
  },[entry,key]);
  function setValue(id: string,value: AppFormValue) {
    setEntry(current => ({...current, values:{...current.values,[id]:value}}));
    setError("");
  }
  async function save(op: CaptureOperation) {
    if (busy) return;
    setBusy(true);
    try {
      setEntry(current => ({...current, attempted:true}));
      const saved = await saveCapture(op,form.id,{recordId:entry.id,version:entry.version,values:entry.values,revision:entry.revision},entry.attempted);
      await onSaved(saved);
      try { sessionStorage.removeItem(key); } catch { /* Server confirmation is authoritative. */ }
      onClose();
    } catch (e) { setError("Cambios pendientes de guardar. " + (e instanceof Error ? e.message : "No se pudo verificar la captura.")); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent) { event.preventDefault(); void save("submit"); }
  return <div className="form-structure-backdrop"><form className="form-create-dialog" role="dialog" aria-modal="true" aria-label="Capturar respuesta" onSubmit={submit}>
    <header className="form-structure-dialog-header"><div><small>{form.registrationNumber} · Versión {entry.version}</small><h4>Capturar respuesta</h4></div></header>
    <fieldset disabled={busy} className="form-create-fields">{entry.fields.map(field => {
      const value = entry.values[field.id] ?? "";
      return <label key={field.id}><span>{field.label}{field.required ? " *" : ""}</span>
        {field.type==="select" ? <select required={field.required} value={value} onChange={e => setValue(field.id,e.target.value)}>
          <option value="">Seleccionar</option>{field.options?.map(option => <option key={option}>{option}</option>)}</select>
          : field.type==="textarea" ? <textarea required={field.required} value={value} onChange={e => setValue(field.id,e.target.value)} />
          : <input required={field.required} type={field.type} step={field.type==="number" ? "any" : undefined} value={value} onChange={e => setValue(field.id,field.type==="number" && e.target.value ? Number(e.target.value) : e.target.value)} />}</label>;
    })}</fieldset>
    {error && <p role="alert">{error}</p>}
    <footer className="form-create-actions"><button type="button" className="button button-secondary" disabled={busy} onClick={onClose}>Cerrar</button>
      <button type="button" className="button button-secondary" disabled={busy} onClick={() => void save("draft")}>Guardar borrador</button>
      <button type="submit" className="button button-primary" disabled={busy}>Registrar respuesta</button></footer>
  </form></div>;
}
