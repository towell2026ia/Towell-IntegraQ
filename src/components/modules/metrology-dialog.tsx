"use client";

import "./metrology-dialog.css";
import { type ComponentProps, type PointerEvent, useEffect, useRef } from "react";

export function MetrologyDialog(props: ComponentProps<"section">) {
  const dialog = useRef<HTMLElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; left: number; top: number; width: number; height: number } | null>(null);
  useEffect(() => {
    function reset() {
      drag.current = null;
      dialog.current?.style.removeProperty("translate");
    }
    window.addEventListener("resize", reset);
    return () => window.removeEventListener("resize", reset);
  }, []);
  function start(event: PointerEvent<HTMLElement>) {
    const target = event.target as HTMLElement;
    const header = event.currentTarget.firstElementChild;
    if (!event.isPrimary || event.button !== 0 || !header?.contains(target) || target.closest("button,input,a,select,textarea")) return;
    const node = event.currentTarget;
    const rect = node.getBoundingClientRect();
    const [dx, dy] = node.style.translate.split(" ").map(parseFloat);
    drag.current = { id: event.pointerId, x: event.clientX - (dx || 0), y: event.clientY - (dy || 0),
      left: rect.left - (dx || 0), top: rect.top - (dy || 0), width: rect.width, height: header.getBoundingClientRect().height };
    node.setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    const x = Math.min(window.innerWidth - d.left - Math.min(d.width, 100), Math.max(100 - d.width - d.left, event.clientX - d.x));
    const y = Math.min(window.innerHeight - d.top - d.height, Math.max(-d.top, event.clientY - d.y));
    event.currentTarget.style.translate = `${x}px ${y}px`;
  }
  return <section {...props} data-metrology-dialog="" ref={dialog} onPointerDown={start} onPointerMove={move}
    onLostPointerCapture={() => { drag.current = null; }} />;
}
