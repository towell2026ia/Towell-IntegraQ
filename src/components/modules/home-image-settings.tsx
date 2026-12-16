"use client";
import { useState, type ReactNode } from "react";
import styles from "./home-settings.module.css";
import type { ControlledDocument } from "@/lib/document-control-data";
import { findInstitutionalImages } from "@/lib/home-institutional-images";
import { documentVersionLabel } from "@/lib/document-replacement";
import { createInstitutionalImageVersion } from "@/lib/home-image-version";
import { isAdministrator, type ActiveSession } from "@/lib/session-data";
import { InstitutionalImage } from "./home-institutional-images";
type ImageSettingsProps = {
  documents: ControlledDocument[];
  session: ActiveSession;
  onChange: (document: ControlledDocument) => void;
  onManage: (id: string) => void;
  policyReference?: ReactNode;
  loading?: boolean;
  failed?: boolean;
};

export function HomeImageSettings({ documents, session, onChange, onManage, policyReference, loading, failed }: ImageSettingsProps) {
  if (!isAdministrator(session)) return null;
  const slots = findInstitutionalImages(documents, session);
  // A document can match one title by name and another by an earlier filename.
  const entries = new Map<string, { slot: typeof slots[number]; titles: string[] }>();
  for (const slot of slots) {
    const key = slot.document?.id ?? slot.title;
    const entry = entries.get(key);
    if (entry) entry.titles.push(slot.title);
    else entries.set(key, { slot, titles: [slot.title] });
  }

  return Array.from(entries.values(), ({ slot, titles }) => (
    <article key={slot.title} className={styles.entry} aria-label={titles.join(" · ")}>
      <h4>{titles.join(" · ")}{slot.document && <small>{slot.document.code}</small>}</h4>
      {failed ? null : loading ? <p role="status">Cargando imagen y revisiones…</p> : slot.document ? (
        <ImageVersions key={slot.document.id} document={slot.document} session={session} onChange={onChange} onManage={onManage} />
      ) : (
        <p>{slot.ambiguous ? "Hay varias referencias candidatas. Requiere revisión documental." : "No se encontró un documento autorizado asociado a este espacio."}</p>
      )}
      {titles.includes("Política de Calidad") && policyReference}
    </article>
  ));
}
function ImageVersions({ document, session, onChange, onManage }: { document: ControlledDocument; session: ActiveSession; onChange: (document: ControlledDocument) => void; onManage: (id: string) => void }) {
  const [selectedId, setSelectedId] = useState(document.versions.find(version => version.status === "current")?.id ?? "");
  const [file, setFile] = useState<File | undefined>();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const selected = document.versions.find(version => version.id === selectedId);
  const preparing = document.versions.some(version => ["draft", "pending"].includes(version.status));
  async function create(restore: boolean) {
    setBusy(true); setError(""); setNotice("");
    try {
      const version = await createInstitutionalImageVersion({ document, session, reason, ...(restore ? { restoreVersionId: selectedId } : { file }) });
      onChange({ ...document, versions: [version, ...document.versions] }); setSelectedId(version.id); setFile(undefined); setReason("");
      setNotice("Revisión creada. Envíala a validación desde el control documental para publicarla.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No fue posible crear la revisión."); }
    finally { setBusy(false); }
  }
  return <div className={styles.imageEditor}>
    <div className={styles.preview}>
      <label>Versiones de la imagen
        <select value={selectedId} onChange={event => setSelectedId(event.target.value)}>
          {!selectedId && <option value="">Sin revisión vigente</option>}
          {document.versions.map(version => <option key={version.id} value={version.id}>{documentVersionLabel(version)} · {version.fileName}</option>)}
        </select>
      </label>
      {selected ? <InstitutionalImage sourceDocument={document} key={selected.id} version={selected} title={document.name} /> : null}
    </div>
    <div className={styles.controls}>
      {preparing ? <p>Hay una revisión en preparación o pendiente de validación.</p> : null}
      <label>Adjuntar / sustituir imagen
        <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy || preparing} onChange={event => setFile(event.target.files?.[0])} />
      </label>
      <label>Motivo del cambio
        <textarea rows={3} value={reason} disabled={busy || preparing} onChange={event => setReason(event.target.value)} />
      </label>
      <div className="home-appearance-actions">
        <button className="button button-secondary" type="button" disabled={busy || preparing || !file || !reason.trim()} onClick={() => void create(false)}>Crear nueva revisión</button>
        <button className="button button-secondary" type="button" disabled={busy || preparing || !selected || selected.status === "current" || !reason.trim()} onClick={() => void create(true)}>Recuperar como nueva revisión</button>
        <button className="button button-secondary" type="button" disabled={busy} onClick={() => onManage(document.id)}>Enviar / validar en control documental</button>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
    </div>
  </div>;
}
