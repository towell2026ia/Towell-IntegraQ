"use client";

import { useEffect, useState } from "react";
import type { PDFDocumentProxy, PDFDocumentLoadingTask } from "pdfjs-dist";
import { ContinuousPdfPages } from "./continuous-pdf-pages";

export function MetrologyOriginalPdf({ src }: { src: string }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let task: PDFDocumentLoadingTask | undefined;
    const abort = new AbortController();
    async function load() {
      const [pdfjs, response] = await Promise.all([import("pdfjs-dist"), fetch(src, { cache: "no-store", signal: abort.signal })]);
      if (!response.ok) throw new Error("Original no disponible");
      const bytes = await response.arrayBuffer();
      if (!active) return;
      pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      task = pdfjs.getDocument({ data: bytes });
      const document = await task.promise;
      if (active) setPdf(document);
    }
    void load().catch(() => { if (active) setFailed(true); });
    return () => { active = false; abort.abort(); void task?.destroy(); };
  }, [src]);
  if (failed) return <p role="alert">No se pudo mostrar el PDF. Puedes abrir el original en una pestaña nueva.</p>;
  return pdf ? <ContinuousPdfPages document={pdf} zoom={1} /> : <p role="status">Abriendo certificado…</p>;
}
