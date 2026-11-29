"use client";

import { useState, type FormEvent } from "react";

export function SupplierOwnership({ supplier, canVerify, refresh }: { supplier: string; canVerify: boolean; refresh: () => Promise<unknown> }) {
  const [message,setMessage] = useState("");
  const [saving,setSaving] = useState(false);
  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/suppliers/ownership", { method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({supplier,reference:form.get("reference"),reason:form.get("reason")}) });
      const result = await response.json();
      if (!response.ok || !result.organizationId) throw new Error(result.error || "No se guardó la titularidad.");
      setMessage("Titularidad registrada.");
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "No se pudo verificar el guardado."); }
    finally { setSaving(false); }
  }
  return <div className="party-detail-section"><p>Titularidad pendiente de verificación.</p>{canVerify && <details><summary>Regularizar titularidad</summary>
    <form onSubmit={verify}><label>Folio RNCP o identificador de auditoría o documento<input name="reference" required maxLength={200} /></label>
    <label>Justificación<textarea name="reason" required minLength={10} maxLength={1500} /></label>
    <button className="button button-secondary" disabled={saving}>Registrar titularidad</button><p role="status">{message}</p></form></details>}</div>;
}
