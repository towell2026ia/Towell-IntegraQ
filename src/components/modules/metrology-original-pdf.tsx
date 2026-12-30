"use client";

import { useEffect, useState } from "react";
import { ContinuousPdfPages } from "./continuous-pdf-pages";
import { usePreviewPdf } from "./use-preview-pdf";

export function MetrologyOriginalPdf({ src }: { src: string }) {
  const [source, setSource] = useState<{ src: string; bytes: ArrayBuffer | null }>();
  const bytes = source?.src === src ? source.bytes : null;
  const failed = source?.src === src && source.bytes === null;
  const { pdf, failed: pdfFailed, retry, resumePage } = usePreviewPdf(bytes);
  useEffect(() => {
    const abort = new AbortController();
    async function load() {
      const response = await fetch(src, { cache: "no-store", signal: abort.signal });
      if (!response.ok) throw new Error("Original no disponible");
      const data = await response.arrayBuffer();
      if (!abort.signal.aborted) setSource({ src, bytes: data });
    }
    void load().catch(() => { if (!abort.signal.aborted) setSource({ src, bytes: null }); });
    return () => abort.abort();
  }, [src]);
  if (failed || pdfFailed) return <p role="alert">No se pudo mostrar el PDF. Puedes abrir el original en una pestaña nueva.</p>;
  return pdf ? <ContinuousPdfPages document={pdf} zoom={1} retry={retry} resumePage={resumePage} /> : <p role="status">Abriendo certificado…</p>;
}
