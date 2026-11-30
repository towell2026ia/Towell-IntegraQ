"use client";

import { observeLayout } from "@/lib/observe-layout";
import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import type { FitMode } from "./document-fit";
import styles from "./continuous-pdf-pages.module.css";

export function ContinuousPdfPages({
  document,
  zoom,
  pageNumber,
  fit = "width",
}: {
  document: PDFDocumentProxy;
  zoom: number;
  pageNumber?: number;
  fit?: FitMode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const viewport = host.current?.closest<HTMLElement>(".iq-pdf-viewport");
    if (!viewport) return;
    function measure() {
      if (!viewport) return;
      const width = Math.max(1, viewport.clientWidth - 16),
        height = Math.max(1, viewport.clientHeight - 44);
      setSize((last) => (last.width === width && last.height === height ? last : { width, height }));
    }
    const observer = observeLayout(measure);
    observer.observe(viewport);
    measure();
    return () => observer.disconnect();
  }, []);
  const pages = pageNumber ? [pageNumber] : Array.from({ length: document.numPages }, (_, i) => i + 1);
  return (
    <div
      ref={host}
      className={styles.pages}
      aria-label={pageNumber ? "Página del PDF" : "Todas las páginas del PDF"}
    >
      {size.width > 0 &&
        pages.map((number) => (
          <PdfPage
            key={number}
            document={document}
            number={number}
            width={size.width}
            height={size.height}
            fit={fit}
            zoom={zoom}
          />
        ))}
    </div>
  );
}

function PdfPage({
  document: pdf,
  number,
  width,
  height,
  fit,
  zoom,
}: {
  document: PDFDocumentProxy;
  number: number;
  width: number;
  height: number;
  fit: FitMode;
  zoom: number;
}) {
  const host = useRef<HTMLElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false),
    [ready, setReady] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    if (!host.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "600px" },
    );
    observer.observe(host.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    let active = true,
      task: RenderTask | undefined;
    void pdf
      .getPage(number)
      .then(async (page) => {
        if (!active || !canvas.current) return;
        const native = page.getViewport({ scale: 1 });
        const factor =
          fit === "width" ? width / native.width : Math.min(width / native.width, height / native.height);
        const viewport = page.getViewport({ scale: factor * zoom });
        const ratio = Math.min(
          window.devicePixelRatio || 1,
          2,
          Math.sqrt(12000000 / (viewport.width * viewport.height)),
        );
        const buffer = document.createElement("canvas");
        buffer.width = Math.ceil(viewport.width * ratio);
        buffer.height = Math.ceil(viewport.height * ratio);
        const context = buffer.getContext("2d");
        if (!context) throw new Error("Canvas no disponible.");
        task = page.render({
          canvas: buffer,
          canvasContext: context,
          viewport,
          transform: [ratio, 0, 0, ratio, 0, 0],
        });
        await task.promise;
        if (!active || !canvas.current) return;
        const node = canvas.current;
        node.width = buffer.width;
        node.height = buffer.height;
        node.style.width = viewport.width + "px";
        node.style.height = viewport.height + "px";
        node.getContext("2d")?.drawImage(buffer, 0, 0);
        setReady(true);
        setError("");
      })
      .catch((cause) => {
        if (active && cause?.name !== "RenderingCancelledException")
          setError("No fue posible mostrar esta página.");
      });
    return () => {
      active = false;
      task?.cancel();
    };
  }, [pdf, number, width, height, fit, zoom, visible]);
  return (
    <figure
      ref={host}
      className={styles.page}
      data-pdf-page={number}
      aria-busy={!ready && !error}
      style={{ minHeight: ready ? undefined : height }}
    >
      {!ready && !error && <p role="status">Cargando página {number}…</p>}
      {error && <p role="alert">{error}</p>}
      <canvas
        ref={canvas}
        role="img"
        aria-label={`Página ${number} del PDF`}
        className={styles.canvas}
        hidden={!ready}
      />
      <figcaption>
        Página {number} de {pdf.numPages}
      </figcaption>
    </figure>
  );
}
