"use client";
import { useCallback, useEffect, useState } from "react";
import { isHomeTextSize, type HomeAppearance } from "./home-appearance";
export function useHomeAppearance(enabled = true, scope = "") {
  const [appearance, setAppearance] = useState<HomeAppearance>({ textSize: 100, revision: 0 });
  const [loadedScope, setLoadedScope] = useState<string>();
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const refresh = useCallback(() => setAttempt(value => value + 1), []);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let finishedAt = 0;
    // Focus can fire in bursts. Explicit retries and saved changes bypass this window.
    const onFocus = () => {
      if (finishedAt && Date.now() - finishedAt >= 15_000) refresh();
    };
    const load = async () => {
      setLoading(true);
      try {
        const response = await fetch("/api/home/appearance", { cache: "no-store", signal: controller.signal });
        const payload = await response.json();
        if (!response.ok || !isHomeTextSize(payload.textSize) || !Number.isInteger(payload.revision)) throw new Error(payload.error || "No fue posible consultar la apariencia.");
        if (!controller.signal.aborted) { setLoadedScope(scope); setAppearance(payload); setError(""); }
      } catch { if (!controller.signal.aborted) setError("No fue posible consultar la apariencia."); }
      finally {
        if (!controller.signal.aborted) { finishedAt = Date.now(); setLoading(false); }
      }
    };
    void load();
    window.addEventListener("focus", onFocus);
    window.addEventListener("integraq:appearance-changed", refresh);
    return () => { controller.abort(); window.removeEventListener("focus", onFocus); window.removeEventListener("integraq:appearance-changed", refresh); };
  }, [enabled, attempt, refresh, scope]);
  return { appearance: loadedScope === scope ? appearance : { textSize: 100 as const, revision: 0 }, loading, error, refresh };
}
