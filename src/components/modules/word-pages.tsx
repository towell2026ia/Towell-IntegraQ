"use client";

import { observeLayout } from "@/lib/observe-layout";

import { useEffect, useRef, useState } from "react";

// Keep document styles and remote resources out of the platform's document.
const frameHtml =
  '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: blob:; style-src \'unsafe-inline\'; font-src data: blob:"><style>html,body{margin:0;padding:0;width:max-content}body{overflow:hidden}body .docx-wrapper{background:transparent;padding:0;align-items:flex-start;gap:12px}body .docx-wrapper>section.docx{margin:0;box-shadow:none}</style><main></main>';

export function WordPages({
  bytes,
  onHeight,
  onError,
}: {
  bytes: ArrayBuffer;
  onHeight: (height: number) => void;
  onError: (message: string) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const doc = ready && frame.current?.contentDocument;
    const container = doc && doc.querySelector("main");
    if (!container || !doc) return;
    let active = true;
    function measure() {
      if (!active || !container || !frame.current) return;
      const pages = Array.from(container.querySelectorAll<HTMLElement>("section.docx"));
      if (!pages.length) return;
      frame.current.style.width = Math.ceil(container.scrollWidth) + "px";
      frame.current.style.height = Math.ceil(container.scrollHeight) + "px";
      onHeight(Math.max(...pages.map((page) => page.offsetHeight)));
    }
    const observer = observeLayout(measure);
    void import("docx-preview")
      .then(async ({ renderAsync }) => {
        if (!active) return;
        await renderAsync(bytes, container, doc.head, {
          breakPages: true,
          ignoreLastRenderedPageBreak: false,
          renderAltChunks: false,
          useBase64URL: true,
        });
        if (active) {
          observer.observe(container);
          measure();
        }
      })
      .catch(() => {
        if (active) onError("No fue posible mostrar las páginas del documento Word.");
      });
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [bytes, ready, onHeight, onError]);
  return (
    <iframe
      ref={frame}
      title="Páginas del documento Word"
      sandbox="allow-same-origin"
      style={{ display: "block", border: 0 }}
      srcDoc={frameHtml}
      onLoad={() => setReady(true)}
    />
  );
}
