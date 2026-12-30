"use client";

import { useEffect, useState } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import { openPreviewPdf } from "./pdf-preview";

export function usePreviewPdf(bytes: ArrayBuffer | null) {
  const [attempt, setAttempt] = useState({ page: 1 });
  const [result, setResult] = useState<{
    bytes: ArrayBuffer;
    attempt: typeof attempt;
    pdf: PDFDocumentProxy | null;
  }>();

  useEffect(() => {
    if (!bytes) return;
    let active = true;
    let task: PDFDocumentLoadingTask | undefined;
    async function load(data: ArrayBuffer) {
      const pdfjs = await import("pdfjs-dist");
      if (!active) return;
      task = openPreviewPdf(pdfjs, data);
      const pdf = await task.promise;
      if (active) setResult({ bytes: data, attempt, pdf });
    }
    void load(bytes).catch(() => {
      if (active) setResult({ bytes, attempt, pdf: null });
    });
    return () => {
      active = false;
      // A failed decoder is cached inside the worker. A retry needs a new task,
      // including when the old task is still opening the document.
      void task?.destroy().catch(() => undefined);
    };
  }, [bytes, attempt]);

  const current = result?.bytes === bytes && result?.attempt === attempt ? result : undefined;
  return {
    pdf: current?.pdf,
    failed: current?.pdf === null,
    retry: (page: number) => setAttempt({ page }),
    resumePage: attempt.page,
  };
}
