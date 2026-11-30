"use client";

import { lockWindowScroll } from "@/lib/window-scroll-lock";
import { observeLayout } from "@/lib/observe-layout";

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Maximize2, Minimize2, Move, X } from "lucide-react";
import { fitWindow, resizeWindow, type Rect, type WindowEdge } from "@/lib/window-geometry";
import "./windows.css";

const dialogs = '[role="dialog"], [role="alertdialog"], dialog[open]';
const focusable =
  'button, a[href], input, select, textarea, iframe, summary, [tabindex], [contenteditable="true"]';
const edges: WindowEdge[] = ["n", "ne", "e", "se", "s", "sw", "w", "nw"];

function viewport(): Rect {
  const v = window.visualViewport;
  const margin = 4;
  return {
    x: (v?.offsetLeft ?? 0) + margin,
    y: (v?.offsetTop ?? 0) + margin,
    width: Math.max(1, (v?.width ?? document.documentElement.clientWidth) - 2 * margin),
    height: Math.max(1, (v?.height ?? window.innerHeight) - 2 * margin),
  };
}

function dismissControl(node: HTMLElement) {
  return Array.from(
    node.querySelectorAll<HTMLButtonElement>(
      '[data-window-dismiss],button[aria-label="Cerrar"],button[title="Cerrar"]',
    ),
  ).find((button) => !button.closest("[data-window-ui]") && button.closest(dialogs) === node);
}

function closeDialog(dialog: HTMLDialogElement) {
  if (typeof dialog.requestClose === "function") dialog.requestClose();
  else if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
}

let nextId = 0;
type OpenWindow = { id: number; node: HTMLElement; opener: HTMLElement | null };

// Register mounted dialogs, including native top-layer and React portal content.
// Mark the original close or cancel button with data-window-dismiss="icon" or
// "action". The toolbar invokes its handler, including any permission or draft checks.
// React keeps ownership of every original input, viewer and close handler.
export function ResponsiveWindows() {
  const [open, setOpen] = useState<OpenWindow[]>([]);
  useEffect(() => {
    let stack: OpenWindow[] = [];
    let unlock: (() => void) | undefined;
    let lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusedIn = new WeakMap<HTMLElement, HTMLElement>();
    const focus = (e: FocusEvent | PointerEvent) => {
      if (!(e.target instanceof Element)) return;
      const target = e.target.closest<HTMLElement>(focusable);
      if (!target) return;
      const owner = target.closest<HTMLElement>(dialogs);
      if (owner) focusedIn.set(owner, target);
      else lastFocus = target;
    };
    function sync() {
      const nodes = Array.from(document.querySelectorAll<HTMLElement>(dialogs)).filter(
        (node) => (!(node instanceof HTMLDialogElement) || node.open) && !node.closest('[hidden],[aria-hidden="true"]') && node.getClientRects().length > 0,
      );
      const previous = stack;
      stack = stack.filter((item) => nodes.includes(item.node));
      for (const node of nodes) {
        if (stack.some((item) => item.node === node)) continue;
        const active = document.activeElement;
        const opener =
          active instanceof HTMLElement && active !== document.body && !node.contains(active)
            ? active
            : ((stack.length ? focusedIn.get(stack[stack.length - 1].node) : null) ?? lastFocus);
        stack.push({ node, id: ++nextId, opener });
      }
      if (stack.length === previous.length && previous.every((item, index) => item === stack[index])) return;
      unlock?.();
      const activeWindow = stack.at(-1);
      unlock = activeWindow && lockWindowScroll(activeWindow.node);
      const closed = previous.at(-1);
      if (
        closed &&
        !nodes.includes(closed.node) &&
        closed.opener?.isConnected &&
        (!stack.length || stack.at(-1)?.node.contains(closed.opener))
      )
        closed.opener.focus({ preventScroll: true });
      setOpen(stack);
    }
    function keys(e: KeyboardEvent) {
      const current = stack.at(-1)?.node;
      if (!current || e.isComposing || e.defaultPrevented) return;
      if (e.key === "Escape") {
        const control = dismissControl(current);
        if (control || current instanceof HTMLDialogElement) {
          e.preventDefault();
          e.stopPropagation();
          if (control) control.click();
          else if (current instanceof HTMLDialogElement) closeDialog(current);
        }
      } else if (e.key === "Tab") {
        const items = Array.from(current.querySelectorAll<HTMLElement>(focusable)).filter(
          (el) =>
            el.tabIndex >= 0 &&
            !el.matches(":disabled") &&
            el.getClientRects().length &&
            getComputedStyle(el).visibility !== "hidden" &&
            !el.closest("[inert]"),
        );
        const first = items[0],
          last = items.at(-1);
        if (!first || !last) return;
        if (
          !current.contains(document.activeElement) ||
          (e.shiftKey ? document.activeElement === first : document.activeElement === last)
        ) {
          e.preventDefault();
          e.stopPropagation();
          (e.shiftKey ? last : first).focus();
        }
      }
    }
    const observer = new MutationObserver((records) => {
      if (
        records.some(
          (r) =>
            r.type === "attributes" ||
            [...r.addedNodes, ...r.removedNodes].some(
              (node) => node instanceof Element && (node.matches(dialogs) || node.querySelector(dialogs)),
            ),
        )
      )
        sync();
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["open", "role", "hidden", "aria-hidden"],
    });
    document.addEventListener("focusin", focus);
    document.addEventListener("pointerdown", focus, true);
    window.addEventListener("keydown", keys, true);
    sync();
    return () => {
      observer.disconnect();
      unlock?.();
      document.removeEventListener("focusin", focus);
      document.removeEventListener("pointerdown", focus, true);
      window.removeEventListener("keydown", keys, true);
    };
  }, []);
  return open.map((item) => createPortal(<WindowControls node={item.node} />, item.node, String(item.id)));
}

function WindowControls({ node }: { node: HTMLElement }) {
  const layer = useRef<HTMLDivElement>(null);
  const moveButton = useRef<HTMLButtonElement>(null);
  const wanted = useRef<Rect | null>(null);
  const maximized = useRef(false);
  const [large, setLarge] = useState(false);
  const actual = useRef<Rect>({ x: 0, y: 0, width: 0, height: 0 });
  const [closeLabel, setCloseLabel] = useState("Cerrar ventana");
  const drag = useRef<{
    mode: WindowEdge | "move";
    start: Rect;
    x: number;
    y: number;
    pointer: number;
  } | null>(null);
  const layout = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    const ui = layer.current;
    if (!ui) return;
    const oldLabel = node.getAttribute("aria-label");
    const addedLabel = !oldLabel && !node.hasAttribute("aria-labelledby");
    if (addedLabel)
      node.setAttribute(
        "aria-label",
        node.querySelector("h1,h2,h3,h4,header strong")?.textContent?.trim() || "Ventana",
      );
    const close = dismissControl(node);
    setCloseLabel(close?.getAttribute("aria-label") || close?.title || "Cerrar ventana");
    node.style.setProperty("--iq-original-padding", getComputedStyle(node).paddingTop);
    node.setAttribute("data-iq-window", "");
    function refresh() {
      if (!ui) return;
      const view = viewport();
      node.style.setProperty("--iq-available-width", view.width + "px");
      node.style.setProperty("--iq-available-height", view.height + "px");
      const requested = maximized.current ? view : wanted.current && fitWindow(wanted.current, view);
      if (requested) {
        node.style.setProperty("--iq-width", requested.width + "px");
        node.style.setProperty("--iq-height", requested.height + "px");
        node.setAttribute("data-iq-sized", "");
      } else {
        node.removeAttribute("data-iq-sized");
      }
      const box = node.getBoundingClientRect();
      const rect =
        requested ??
        fitWindow(
          {
            x: view.x + (view.width - box.width) / 2,
            y: view.y + (view.height - box.height) / 2,
            width: box.width,
            height: box.height,
          },
          view,
        );
      // A filtered backdrop can establish its own fixed positioning coordinate system.
      const x = parseFloat(node.style.getPropertyValue("--iq-x")) || 0,
        y = parseFloat(node.style.getPropertyValue("--iq-y")) || 0;
      node.style.setProperty("--iq-x", x + rect.x - box.left + "px");
      node.style.setProperty("--iq-y", y + rect.y - box.top + "px");
      actual.current = rect;
      const origin = ui.getBoundingClientRect();
      const ux = parseFloat(ui.style.left) || 0,
        uy = parseFloat(ui.style.top) || 0;
      ui.style.left = ux + rect.x - origin.left + "px";
      ui.style.top = uy + rect.y - origin.top + "px";
      ui.style.width = rect.width + "px";
      ui.style.height = rect.height + "px";
    }
    layout.current = refresh;
    refresh();
    const observer = observeLayout(refresh);
    observer.observe(node);
    node.addEventListener("scroll", refresh, { passive: true });
    window.addEventListener("resize", refresh);
    window.visualViewport?.addEventListener("resize", refresh);
    window.visualViewport?.addEventListener("scroll", refresh);
    if (!node.contains(document.activeElement)) {
      const target = moveButton.current?.getClientRects().length
        ? moveButton.current
        : ui.querySelector<HTMLButtonElement>("button:last-child");
      target?.focus({ preventScroll: true });
    }
    return () => {
      observer.disconnect();
      node.removeEventListener("scroll", refresh);
      window.removeEventListener("resize", refresh);
      window.visualViewport?.removeEventListener("resize", refresh);
      window.visualViewport?.removeEventListener("scroll", refresh);
      node.removeAttribute("data-iq-window");
      node.removeAttribute("data-iq-sized");
      for (const prop of ["x", "y", "width", "height", "available-width", "available-height", "original-padding"])
        node.style.removeProperty("--iq-" + prop);
      if (addedLabel) node.removeAttribute("aria-label");
    };
  }, [node]);

  function toggle() {
    maximized.current = !maximized.current;
    setLarge(maximized.current);
    layout.current();
  }
  function adjust(mode: WindowEdge | "move", start: Rect, dx: number, dy: number) {
    wanted.current =
      mode === "move"
        ? fitWindow({ ...start, x: start.x + dx, y: start.y + dy }, viewport())
        : resizeWindow(start, mode, dx, dy, viewport());
    layout.current();
  }
  function start(e: React.PointerEvent<HTMLElement> | PointerEvent, mode: WindowEdge | "move") {
    if (maximized.current || !e.isPrimary || e.button !== 0 || e.pointerType === "touch") return;
    e.preventDefault();
    if (!(e.currentTarget instanceof HTMLElement)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { mode, start: actual.current, x: e.clientX, y: e.clientY, pointer: e.pointerId };
  }
  function pointerMove(e: React.PointerEvent | PointerEvent) {
    const d = drag.current;
    if (d && d.pointer === e.pointerId) adjust(d.mode, d.start, e.clientX - d.x, e.clientY - d.y);
  }
  const headerStart = useEffectEvent((event: PointerEvent) => {
    if (event.pointerType === "touch" || !event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;
    if (event.target.closest('button, a, label, input, select, textarea, summary, [contenteditable], [role="button"]')) return;
    event.stopPropagation();
    start(event, "move");
  });
  const headerMove = useEffectEvent((event: PointerEvent) => pointerMove(event));
  useEffect(() => {
    const header = node.querySelector<HTMLElement>(":scope > header, :scope > .modal-header");
    if (!header) return;
    const release = () => { drag.current = null; };
    header.addEventListener("pointerdown", headerStart);
    header.addEventListener("pointermove", headerMove);
    header.addEventListener("lostpointercapture", release);
    return () => {
      header.removeEventListener("pointerdown", headerStart);
      header.removeEventListener("pointermove", headerMove);
      header.removeEventListener("lostpointercapture", release);
    };
  }, [node]);

  return (
    <div
      ref={layer}
      data-window-ui=""
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onPointerMove={pointerMove}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
    >
      <div
        className="iq-window-bar"
        role="toolbar"
        aria-label="Controles de ventana"
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) start(e, "move");
        }}
      >
        <button
          className="icon-button iq-window-move"
          ref={moveButton}
          type="button"
          aria-label="Mover ventana"
          title="Mover con flechas. Mayús y flechas para redimensionar."
          onPointerDown={(e) => start(e, "move")}
          onKeyDown={(e) => {
            if (large || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
            e.preventDefault();
            const dx = e.key === "ArrowLeft" ? -16 : e.key === "ArrowRight" ? 16 : 0;
            const dy = e.key === "ArrowUp" ? -16 : e.key === "ArrowDown" ? 16 : 0;
            adjust(e.shiftKey ? (dx ? "e" : "s") : "move", actual.current, dx, dy);
          }}
        >
          <Move size={16} />
        </button>
        <button
          className="icon-button"
          type="button"
          aria-label={large ? "Restaurar ventana" : "Maximizar ventana"}
          title={large ? "Restaurar" : "Maximizar"}
          aria-pressed={large}
          onClick={toggle}
        >
          {large ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
        <button
          className="icon-button"
          aria-label={closeLabel}
          title={closeLabel}
          type="button"
          onClick={() => {
            const button = dismissControl(node);
            if (button) button.click();
            else if (node instanceof HTMLDialogElement) closeDialog(node);
          }}
        >
          <X size={18} />
        </button>
      </div>
      {!large &&
        edges.map((edge) => (
          <span key={edge} aria-hidden="true" data-window-edge={edge} onPointerDown={(e) => start(e, edge)} />
        ))}
    </div>
  );
}
