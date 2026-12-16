"use client";

import { useEffect, useState } from "react";
import type { ControlledDocument, ControlledDocumentVersion } from "@/lib/document-control-data";
import { documentRevisionView, revisionUnavailable } from "@/lib/document-replacement";
import { getControlledDocumentDownloadUrl } from "@/lib/document-storage";
import { findInstitutionalImages } from "@/lib/home-institutional-images";
import type { ActiveSession } from "@/lib/session-data";
import styles from "./home-institutional-images.module.css";
import { sessionAccessKey } from "@/lib/workspace-continuity";
import { getHomeImageUrl } from "@/lib/use-home-process-data";

type ImageBundle = { key: string; documents: ControlledDocument[]; urls: Record<string, string>; error?: boolean; denied?: boolean };

// Keep document-control invalidation scoped to the mounted session. Neither
// documents nor signed URLs survive navigation back to Home.
const invalidations = new WeakMap<ActiveSession, () => void>();
export function clearHomeImages(session: ActiveSession) {
  invalidations.get(session)?.();
}

export function HomeInstitutionalImages({ documents, session, institutionalRead = false, sectionVisible, onFailure }: {
  documents: ControlledDocument[]; session: ActiveSession; institutionalRead?: boolean; sectionVisible?: boolean;
  onFailure?: (failed: boolean) => void;
}) {
  const key = sessionAccessKey(session);
  const [bundle, setBundle] = useState<ImageBundle | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!institutionalRead) return;
    const controller = new AbortController();
    invalidations.set(session, () => {
      controller.abort();
      setBundle(null);
      setRevision(value => value + 1);
    });
    void (async () => {
      const response = await fetch("/api/home/process-dashboard?view=images", { cache: "no-store", signal: controller.signal });
      if (response.status === 403) return { key, documents: [], urls: {}, denied: true };
      if (!response.ok) throw new Error();
      const payload = await response.json();
      if (!Array.isArray(payload.imageDocuments) || !payload.imageUrls) throw new Error();
      return { key, documents: payload.imageDocuments, urls: payload.imageUrls };
    })().then(result => {
      if (controller.signal.aborted) return;
      setBundle(result);
      onFailure?.(false);
    }).catch(() => {
      if (controller.signal.aborted) return;
      setBundle({ key, documents: [], urls: {}, error: true });
      onFailure?.(true);
    });
    return () => { controller.abort(); invalidations.delete(session); };
  }, [key, institutionalRead, onFailure, revision, session]);
  const current = bundle?.key === key ? bundle : null;
  if (institutionalRead && (sectionVisible === false || current?.denied || (sectionVisible === undefined && !current))) return null;
  return <section aria-label="Imágenes institucionales" className={styles.grid}>
    {findInstitutionalImages(institutionalRead ? current?.documents ?? [] : documents, session, institutionalRead).map((slot, position) => <article key={slot.title} className={styles.card}>
      <h3>{slot.title}</h3>
      {slot.version?.status === "current" ? <InstitutionalImage sourceDocument={slot.document} key={key + slot.version.id} priority={position < 2} initialUrl={current?.urls[slot.version.id]} version={slot.version} title={slot.title} institutionalRead={institutionalRead} /> : <p aria-label={institutionalRead && !current ? "Cargando imagen" : undefined} role={current?.error ? "alert" : undefined}>{institutionalRead && !current ? "…" : current?.error ? "No fue posible consultar la imagen institucional." : slot.ambiguous ? "Hay más de un documento candidato. Requiere revisión administrativa." : "Sin imagen vigente disponible en tu alcance autorizado."}</p>}
    </article>)}
  </section>;
}
export function InstitutionalImage({ sourceDocument, version, title, institutionalRead = false, initialUrl, priority = false }: { sourceDocument: ControlledDocument | undefined; priority?: boolean; initialUrl?: string; version: ControlledDocumentVersion; title: string; institutionalRead?: boolean }) {
  const view = sourceDocument && documentRevisionView(sourceDocument, version.id);
  const [url, setUrl] = useState<string | null>(initialUrl ?? null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (initialUrl && retry === 0) return;
    let cancelled = false;
    void (institutionalRead ? getHomeImageUrl(version.id) : getControlledDocumentDownloadUrl(version)).then(value => {
      if (!value) throw new Error("No se encontró una referencia al archivo original.");
      if (!cancelled) { setUrl(value); setError(""); }
    }).catch(() => { if (!cancelled) setError("No fue posible consultar la imagen."); });
    return () => { cancelled = true; };
  }, [version, retry, institutionalRead, initialUrl]);
  async function openFullSize() {
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    try {
      const freshUrl = await (institutionalRead ? getHomeImageUrl(version.id) : getControlledDocumentDownloadUrl(version));
      if (!freshUrl) throw new Error("No se encontró el archivo original.");
      if (tab) tab.location.replace(freshUrl);
      else throw new Error("Permite abrir ventanas para consultar la imagen completa.");
    } catch (cause) { tab?.close(); setError(cause instanceof Error ? cause.message : "No fue posible abrir la imagen."); }
  }
  return <>
    <small>{view ? view.title.replace(/^Rev\. /, "Revisión ") : revisionUnavailable}</small>
    {error ? <div role="alert"><p>{error}</p><button type="button" onClick={() => { setError(""); setRetry(value => value + 1); }}>Reintentar</button></div> : url ? <button type="button" className={styles.image} onClick={() => void openFullSize()} aria-label={`Ver completa: ${title}`}>
      {/* The original is private and has a short-lived signed URL; do not proxy through Next Image. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} decoding="async" fetchPriority={priority ? "high" : "auto"} alt={title} onError={() => setError("No fue posible visualizar el archivo original.")} />
    </button> : <p role="status" aria-label="Cargando imagen">…</p>}
  </>;
}
