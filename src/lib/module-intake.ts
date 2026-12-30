import { useEffect, useState } from "react";

export type Intake<T> = {
  id: string;
  code: string | null;
  revision: number;
  payload: T;
  updated_at: string;
  registered_at?: string | null;
};
export function useIntake<T>(
  module: "audits" | "continuous-improvement",
  enabled: boolean,
) {
  const url = "/api/workspace-data/intake?module=" + module;
  const [items, setItems] = useState<Intake<T>[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(!enabled);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    fetch(url, { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw Error();
        const rows: Intake<T>[] = await res.json();
        if (!controller.signal.aborted) {
          setItems((current) => [
            ...current,
            ...rows.filter((row) => !current.some((c) => c.id === row.id)),
          ]);
          setLoaded(true);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError("No se pudieron consultar las capturas.");
      });
    return () => controller.abort();
  }, [url, enabled]);
  async function send(
    id: string,
    revision: number,
    command: "save" | "register" | "delete" | "update" | "retire",
    payload: T,
  ) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, revision, command, payload }),
      });
      const row = await response.json();
      if (!response.ok) throw Error(row.error);
      setItems((current) => [
        ...(command === "delete" || command === "retire" ? [] : [row]),
        ...current.filter((x) => x.id !== id),
      ]);
      return row as Intake<T>;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error de conexión.");
      return null;
    } finally {
      setBusy(false);
    }
  }
  return { items, send, error, busy, loaded };
}
