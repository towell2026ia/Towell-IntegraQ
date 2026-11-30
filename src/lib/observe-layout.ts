// Defer writes until after the current ResizeObserver delivery. A window and its
// viewer can both resize in the same frame when the device changes orientation.
export function observeLayout(measure: () => void) {
  let frame = 0;
  const observer = new ResizeObserver(() => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      measure();
    });
  });
  return {
    observe: (element: Element) => observer.observe(element),
    disconnect: () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    },
  };
}
