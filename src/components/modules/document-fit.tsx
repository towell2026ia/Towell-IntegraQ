"use client";

import { observeLayout } from "@/lib/observe-layout";

import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";

import "./document-fit.css";

export type FitMode = "page" | "width";

export function ZoomControls({
  zoom,
  changeZoom,
  fit,
}: {
  zoom: number;
  changeZoom: (n: number) => void;
  fit: (mode: FitMode) => void;
}) {
  return (
    <nav className="secure-preview-navigation" aria-label="Escala del documento">
      <button type="button" disabled={zoom <= 0.25} onClick={() => changeZoom(Math.max(0.25, zoom - 0.25))}>
        <ZoomOut size={15} /> Reducir
      </button>
      <span aria-live="polite">{Math.round(zoom * 100)}%</span>
      <button type="button" disabled={zoom >= 4} onClick={() => changeZoom(Math.min(4, zoom + 0.25))}>
        <ZoomIn size={15} /> Ampliar
      </button>
      <button type="button" onClick={() => fit("width")}>
        <Maximize2 size={15} /> Ajustar ancho
      </button>
      <button type="button" onClick={() => fit("page")}>
        <Maximize2 size={15} /> Ajustar página
      </button>
    </nav>
  );
}

export function FitSurface({
  children,
  mode,
  zoom,
  surface,
  pageHeight,
}: {
  children: ReactNode;
  mode: FitMode;
  zoom: number;
  surface: RefObject<HTMLDivElement | null>;
  pageHeight?: number;
}) {
  const view = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 1, height: 1, scale: 1 });
  useLayoutEffect(() => {
    const el = surface.current,
      parent = view.current;
    if (!el || !parent) return;
    function measure() {
      if (!el || !parent) return;
      const width = Math.max(1, el.scrollWidth, el.offsetWidth),
        height = Math.max(1, el.scrollHeight, el.offsetHeight);
      const byWidth = Math.max(1, parent.clientWidth - 16) / width;
      const scale =
        (mode === "width"
          ? byWidth
          : Math.min(byWidth, Math.max(1, parent.clientHeight - 16) / (pageHeight || height))) * zoom;
      setSize((last) =>
        last.width === width && last.height === height && last.scale === scale
          ? last
          : { width, height, scale },
      );
    }
    measure();
    const observer = observeLayout(measure);
    observer.observe(el);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [surface, mode, zoom, pageHeight]);
  return (
    <div ref={view} className="iq-document-viewport" role="region" aria-label="Contenido del documento" tabIndex={0}>
      <div
        className="iq-scaled-sheet"
        style={{ width: size.width * size.scale, height: size.height * size.scale }}
      >
        <div ref={surface} className="iq-document-source" style={{ transform: `scale(${size.scale})` }}>
          {children}
        </div>
      </div>
    </div>
  );
}

export function ResponsiveImage({ src, alt }: { src: string; alt: string }) {
  const [zoom, setZoom] = useState(1);
  const [mode, setMode] = useState<FitMode>("page");
  const surface = useRef<HTMLDivElement>(null);
  return (
    <div className="secure-document-viewer">
      <ZoomControls
        zoom={zoom}
        changeZoom={setZoom}
        fit={(mode) => {
          setMode(mode);
          setZoom(1);
        }}
      />
      <FitSurface zoom={zoom} mode={mode} surface={surface}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={alt}
          style={{ maxWidth: "none", maxHeight: "none", width: "auto", height: "auto" }}
        />
      </FitSurface>
    </div>
  );
}
