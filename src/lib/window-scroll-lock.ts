// Keep the window in its original React tree. Lock its scroll ancestors, including
// embedded workspaces, and make sibling branches unavailable until it closes.
export function lockWindowScroll(active: HTMLElement) {
  const frozen = new Map<HTMLElement, { x: number; y: number }>();
  const background = new Set<HTMLElement>();
  const branches = new Map<HTMLElement, HTMLElement>();
  for (let child = active; child.parentElement; child = child.parentElement) {
    const parent = child.parentElement;
    if (parent === document.documentElement) break;
    branches.set(parent, child);
    const style = getComputedStyle(parent);
    if (parent === document.body || /(auto|scroll|overlay)/.test(style.overflowX + " " + style.overflowY))
      freeze(parent);
  }
  freeze(document.documentElement);

  function freeze(el: HTMLElement) {
    frozen.set(el, { x: el.scrollLeft, y: el.scrollTop });
    el.setAttribute("data-iq-scroll-locked", "");
  }
  function isolateSiblings() {
    for (const [parent, branch] of branches) {
      for (const el of parent.children) {
        if (!(el instanceof HTMLElement) || el === branch || el.inert || el.matches("script,style,link"))
          continue;
        el.inert = true;
        el.setAttribute("data-iq-window-background", "");
        background.add(el);
      }
    }
  }
  isolateSiblings();
  const observer = new MutationObserver(isolateSiblings);
  for (const parent of branches.keys()) observer.observe(parent, { childList: true });

  function canScroll(event: Event, dx: number, dy: number) {
    const vertical = Math.abs(dy) >= Math.abs(dx);
    const delta = vertical ? dy : dx;
    const path = event.composedPath();
    if (!path.includes(active)) return false;
    for (const el of path) {
      if (!(el instanceof HTMLElement)) continue;
      const style = getComputedStyle(el);
      if (/^(auto|scroll|overlay)$/.test(vertical ? style.overflowY : style.overflowX)) {
        const offset = vertical ? el.scrollTop : el.scrollLeft;
        const range = vertical ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
        if (delta < 0 ? offset > 0 : offset < range - 1) return true;
        if (range > 1 && (vertical ? style.overscrollBehaviorY : style.overscrollBehaviorX) !== "auto") break;
      }
      if (el === active) break;
    }
    return false;
  }
  function wheel(e: WheelEvent) {
    if (!e.ctrlKey && e.cancelable && !canScroll(e, e.deltaX, e.deltaY)) e.preventDefault();
  }
  let touch: { x: number; y: number } | null = null;
  function touchStart(e: TouchEvent) {
    touch = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
  }
  function touchMove(e: TouchEvent) {
    if (!touch || e.touches.length !== 1) return;
    const { clientX: x, clientY: y } = e.touches[0];
    if (e.cancelable && !canScroll(e, touch.x - x, touch.y - y)) e.preventDefault();
    touch = { x, y };
  }
  function keys(e: KeyboardEvent) {
    if (
      !e.composedPath().includes(active) &&
      [" ", "PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(
        e.key,
      )
    )
      e.preventDefault();
  }
  // Browsers can leave only a sliver of a newly focused field visible. Reveal
  // it in its own scroll pane, including after the virtual keyboard opens.
  function revealFocus() {
    const field = document.activeElement;
    if (!(field instanceof HTMLElement) || !active.contains(field) || !field.matches("input, textarea, select, [contenteditable=true]")) return;
    for (let pane = field.parentElement; pane && active.contains(pane); pane = pane.parentElement) {
      if (!/^(auto|scroll|overlay)$/.test(getComputedStyle(pane).overflowY) || pane.scrollHeight <= pane.clientHeight) continue;
      const r = field.getBoundingClientRect(), bounds = pane.getBoundingClientRect();
      const top = bounds.top + pane.clientTop, bottom = top + pane.clientHeight;
      const dy = r.top < top || r.height > pane.clientHeight ? r.top - top : Math.max(0, r.bottom - bottom);
      if (Math.abs(dy) > 0.5) pane.scrollBy({ top: dy, behavior: "instant" });
    }
  }
  let focusFrame = 0;
  function scheduleFocus() {
    cancelAnimationFrame(focusFrame);
    focusFrame = requestAnimationFrame(revealFocus);
  }
  document.addEventListener("focusin", scheduleFocus);
  window.visualViewport?.addEventListener("resize", scheduleFocus);
  document.addEventListener("wheel", wheel, { capture: true, passive: false });
  document.addEventListener("touchstart", touchStart, { capture: true, passive: true });
  document.addEventListener("touchmove", touchMove, { capture: true, passive: false });
  document.addEventListener("keydown", keys, true);
  return () => {
    observer.disconnect();
    cancelAnimationFrame(focusFrame);
    document.removeEventListener("focusin", scheduleFocus);
    window.visualViewport?.removeEventListener("resize", scheduleFocus);
    document.removeEventListener("wheel", wheel, true);
    document.removeEventListener("touchstart", touchStart, true);
    document.removeEventListener("touchmove", touchMove, true);
    document.removeEventListener("keydown", keys, true);
    for (const el of background) {
      el.inert = false;
      el.removeAttribute("data-iq-window-background");
    }
    for (const [el, pos] of frozen) {
      el.removeAttribute("data-iq-scroll-locked");
      if (el.scrollLeft !== pos.x || el.scrollTop !== pos.y)
        el.scrollTo({ left: pos.x, top: pos.y, behavior: "instant" });
    }
  };
}
