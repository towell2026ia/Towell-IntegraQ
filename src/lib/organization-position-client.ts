import { useEffect, useState } from "react";
import type { OrganizationPosition } from "@/lib/organization-data";

export async function loadOrganizationPositions(withHolders = false): Promise<OrganizationPosition[]> {
  const response = await fetch("/api/organization/positions" + (withHolders ? "?view=organization" : ""), {
    cache: "no-store",
  });
  const body = await response.text();
  let payload: { positions?: OrganizationPosition[]; error?: string } = {};
  try {
    payload = body ? JSON.parse(body) as typeof payload : {};
  } catch {
    throw new Error("El servidor devolvió una respuesta inválida al cargar los puestos.");
  }
  if (!response.ok || !payload.positions) {
    throw new Error(payload.error ?? "No fue posible cargar los puestos desde Supabase.");
  }
  return payload.positions;
}

export const positionsChangedEvent = "integraq:positions-changed";

export function notifyPositionsChanged() {
  window.dispatchEvent(new Event(positionsChangedEvent));
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(positionsChangedEvent);
  channel.postMessage("refresh");
  channel.close();
}

export function onDirectoryChange(refresh: () => void) {
  const visible = () => { if (!document.hidden) refresh(); };
  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(positionsChangedEvent);
  channel?.addEventListener("message",visible);
  window.addEventListener("focus",visible);
  window.addEventListener(positionsChangedEvent,visible);
  document.addEventListener("visibilitychange",visible);
  return () => {
    channel?.close();
    window.removeEventListener("focus",visible);
    window.removeEventListener(positionsChangedEvent,visible);
    document.removeEventListener("visibilitychange",visible);
  };
}

export function useLiveDirectory<T>(url: string, initial: T) {
  const [data,setData] = useState<T>(initial);
  const [error,setError] = useState("");
  const [pending,setPending] = useState(Boolean(url));
  useEffect(() => {
    if (!url) return;
    let controller: AbortController | undefined;
    const refresh = async () => {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      try {
        const res = await fetch(url,{cache:"no-store",signal});
        if (!res.ok) throw Error();
        const next: T = await res.json();
        if (!signal.aborted) { setData(next); setError(""); }
      } catch {
        if (!signal.aborted) setError("No se pudo actualizar el directorio. Intenta nuevamente.");
      } finally {
        if (!signal.aborted) setPending(false);
      }
    };
    void refresh();
    const unsubscribe = onDirectoryChange(refresh);
    return () => { controller?.abort(); unsubscribe(); };
  }, [url]);
  return { data, setData, pending, error };
}
