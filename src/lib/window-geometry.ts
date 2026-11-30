export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export type WindowEdge = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

export function fitWindow(rect: Rect, view: Rect): Rect {
  const width = clamp(rect.width, Math.min(224, view.width), view.width);
  const height = clamp(rect.height, Math.min(100, view.height), view.height);
  return {
    width,
    height,
    x: clamp(rect.x, view.x, view.x + view.width - width),
    y: clamp(rect.y, view.y, view.y + view.height - height),
  };
}

export function resizeWindow(rect: Rect, edge: WindowEdge, dx: number, dy: number, view: Rect): Rect {
  let { x, y } = rect;
  let right = x + rect.width,
    bottom = y + rect.height;
  const minWidth = Math.min(224, view.width),
    minHeight = Math.min(100, view.height);
  if (edge.includes("w")) x = clamp(x + dx, view.x, right - minWidth);
  if (edge.includes("n")) y = clamp(y + dy, view.y, bottom - minHeight);
  if (edge.includes("e")) right = clamp(right + dx, x + minWidth, view.x + view.width);
  if (edge.includes("s")) bottom = clamp(bottom + dy, y + minHeight, view.y + view.height);
  return fitWindow({ x, y, width: right - x, height: bottom - y }, view);
}
