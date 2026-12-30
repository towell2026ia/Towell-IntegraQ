"use client";
import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { checkPageImages } from "./pdf-preview";
import styles from "./continuous-pdf-pages.module.css";

type PageStatus = "loading" | "ready" | "error";
interface PdfProps {
  document: PDFDocumentProxy;
  zoom: number;
  retry: (page: number) => void;
  onStatus?: (page: number, status: PageStatus | null) => void;
}

export function ContinuousPdfPages({ resumePage = 1, ...props }: PdfProps & { resumePage?: number }) {
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const resumed = useRef(false);
  useEffect(() => {
    if (!host.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(1, Math.floor(entry.contentRect.width))));
    observer.observe(host.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!width || resumed.current || resumePage <= 1) return;
    host.current?.querySelector(`[data-pdf-page="${resumePage}"]`)?.scrollIntoView({ block: "nearest" });
    resumed.current = true;
  }, [resumePage, width]);
  return <div ref={host} className={styles.pages} aria-label="Todas las páginas del PDF">
    {width > 0 ? Array.from({ length: props.document.numPages }, (_, i) =>
      <PdfPage key={`${i + 1}:${width}:${props.zoom}`} {...props} number={i + 1} width={width} />
    ) : <p role="status">Preparando páginas…</p>}
  </div>;
}

function PdfPage(props: PdfProps & { number: number; width: number }) {
  const host = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!host.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: "600px" });
    observer.observe(host.current);
    return () => observer.disconnect();
  }, []);
  return <figure ref={host} className={styles.page} data-pdf-page={props.number}
    style={{ minHeight: visible ? undefined : props.width * props.zoom * 1.3 }}>
    {visible ? <PdfPageCanvas {...props} /> : <p role="status">Cargando página {props.number}…</p>}
    <figcaption>Página {props.number} de {props.document.numPages}</figcaption>
  </figure>;
}

export function PdfPageCanvas({ document, number, zoom, width, retry, onStatus }: PdfProps & { number: number; width?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<PageStatus>("loading");

  useEffect(() => {
    let active = true;
    let task: RenderTask | undefined;
    onStatus?.(number, "loading");
    async function draw() {
      const page = await document.getPage(number);
      const node = canvas.current;
      if (!active || !node) return;
      const scale = width ? width / page.getViewport({ scale: 1 }).width : 1.35;
      const viewport = page.getViewport({ scale: scale * zoom });
      const ratio = width ? Math.min(window.devicePixelRatio || 1, 2) : 1;
      node.width = Math.ceil(viewport.width * ratio);
      node.height = Math.ceil(viewport.height * ratio);
      if (width) {
        node.style.width = viewport.width + "px";
        node.style.height = viewport.height + "px";
      }
      task = page.render({ canvas: node, viewport, transform: [ratio, 0, 0, ratio, 0, 0] });
      await task.promise;
      if (!active) return;
      await checkPageImages(page);
      if (!active) return;
      setStatus("ready");
      onStatus?.(number, "ready");
    }
    void draw().catch(() => {
      if (!active) return;
      setStatus("error");
      onStatus?.(number, "error");
    });
    return () => {
      active = false;
      task?.cancel();
      onStatus?.(number, null);
    };
  }, [document, number, zoom, width, onStatus]);

  return <div aria-busy={status === "loading"} style={{ minHeight: width && status !== "ready" ? width * zoom * 1.3 : undefined }}>
    {status === "loading" ? <p role="status" className="secure-document-state">Cargando página {number}…</p> : null}
    {status === "error" ? <div role="alert" className="secure-document-state secure-document-error">
      <span>No se pudo mostrar la página {number}. Vuelve a intentarlo.</span>
      <button type="button" className="button button-secondary" onClick={() => retry(number)}>Reintentar</button>
    </div> : null}
    <canvas ref={canvas} role="img" aria-label={width ? `Página ${number} del PDF` : `Página ${number}`}
      className={width ? styles.canvas : undefined} hidden={status !== "ready"}
      style={{ display: status === "ready" ? undefined : "none" }} />
  </div>;
}
