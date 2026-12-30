import type { LiveReading, LiveReadings } from "./live-quality";

const eventName = "integraq:quality-source-changed";

export function notifyQualityChange() {
  if (typeof window === "undefined") return;
  if (!window.BroadcastChannel) {
    window.dispatchEvent(new Event(eventName));
    return;
  }
  // Invalidation only. Each tab re-reads the data under its own session.
  try {
    const channel = new BroadcastChannel(eventName);
    channel.postMessage("refresh");
    channel.close();
  } catch {
    window.dispatchEvent(new Event(eventName));
  }
}

export function readingSignature(items: { id: string; live?: LiveReading }[]) {
  const pairs = items.flatMap(item => item.live ? [[item.id, item.live] as const] : []);
  return pairs.length ? JSON.stringify(Object.fromEntries(pairs)) : "";
}

// Check only the aggregate. Reload the authorized view when the displayed values change.
export function watchQualityChanges(signature: string, refresh: () => void) {
  if (!signature) return;
  const original = JSON.parse(signature) as LiveReadings;
  const controller = new AbortController();
  let channel: BroadcastChannel | undefined;
  try {
    if (window.BroadcastChannel) channel = new BroadcastChannel(eventName);
  } catch {
    // Restricted browser contexts still have the timer and window events.
  }
  let pending = false;
  const check = async () => {
    if (pending || document.visibilityState === "hidden" || navigator.onLine === false) return;
    pending = true;
    try {
      const response = await fetch("/api/indicators/runtime?live=1", { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error("indicators");
      const latest: LiveReadings = await response.json();
      if (!controller.signal.aborted && Object.keys(original).some(key => JSON.stringify(original[key]) !== JSON.stringify(latest[key]))) refresh();
    } catch {
      if (!controller.signal.aborted) refresh();
    } finally { pending = false; }
  };
  const timer = window.setInterval(check, 30000);
  channel?.addEventListener("message", check);
  window.addEventListener(eventName, check);
  window.addEventListener("online", check);
  window.addEventListener("focus", check);
  document.addEventListener("visibilitychange", check);
  return () => {
    controller.abort();
    window.clearInterval(timer);
    channel?.close();
    window.removeEventListener(eventName, check);
    window.removeEventListener("online", check);
    window.removeEventListener("focus", check);
    document.removeEventListener("visibilitychange", check);
  };
}
