"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { confirmedTaskUrl } from "@/lib/root2cause/redbooth-target";
import type { CorrectiveAction } from "@/lib/types";

export async function connectRedbooth(actionId: string, resume: boolean) {
  const consent = await fetch(
    "/api/root2cause/redbooth-mcp?operation=connect&a3=" +
      encodeURIComponent(actionId),
    { method: "POST" },
  );
  const body = await consent.json();
  if (!consent.ok) throw new Error("No se pudo conectar con Redbooth.");
  const url = new URL(body.location);
  if (
    url.origin !== "https://redbooth.com" ||
    url.pathname !== "/oauth2/authorize"
  )
    throw new Error("Autorización no disponible.");
  if (resume) sessionStorage.setItem("root2cause.redbooth.resume", actionId);
  window.location.assign(url.href);
}
type Mapping = {
  key: string;
  owner: string;
  choices: { id: number; name: string }[];
};
export function A3RedboothPlan({
  action,
  administer,
  onProgress,
}: {
  action: CorrectiveAction;
  administer: boolean;
  onProgress: (change: Partial<CorrectiveAction>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [mapping, setMapping] = useState<Mapping>();
  const members = useRef<Record<string, number>>({});
  const running = useRef(false);

  const notify = useRef(onProgress);
  useEffect(() => {
    notify.current = onProgress;
  }, [onProgress]);
  const connect = useCallback(
    (resume: boolean) => connectRedbooth(action.id, resume),
    [action.id],
  );

  useEffect(() => {
    if (!action.redboothUrl) return;
    const controller = new AbortController();
    let loading = false;
    async function refresh() {
      if (loading || document.visibilityState === "hidden") return;
      loading = true;
      try {
        const response = await fetch(
          "/api/root2cause/redbooth-mcp?operation=progress",
          {
            method: "POST",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ actionId: action.id }),
            signal: controller.signal,
          },
        );
        const result = await response.json();
        if (controller.signal.aborted) return;
        if (response.status === 401 && administer) {
          notify.current({ progressUnavailable: true, progressExpired: true });
          return;
        }
        if (
          !response.ok ||
          result.url !== action.redboothUrl ||
          !Number.isFinite(result.progress)
        )
          throw new Error();
        notify.current({
          progress: result.progress,
          progressUnavailable: false,
          progressExpired: false,
        });
      } catch {
        if (!controller.signal.aborted)
          notify.current({ progressUnavailable: true });
      } finally {
        loading = false;
      }
    }
    void refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [action.id, action.redboothUrl, administer]);
  const run = useCallback(
    async (renew = true) => {
      if (!administer || action.redboothUrl || running.current) return;
      running.current = true;
      setBusy(true);
      setError("");
      setMessage("");
      setMapping(undefined);
      try {
        const response = await fetch(
          "/api/root2cause/redbooth-mcp?operation=sync",
          {
            method: "POST",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              actionId: action.id,
              members: members.current,
            }),
          },
        );
        const result = await response.json();
        if (response.status === 401 && renew) {
          await connect(true);
          return;
        }
        if (!response.ok && result.mapping) {
          setMapping(result.mapping);
          return;
        }
        if (!response.ok || result.state !== "confirmada")
          throw new Error(
            response.status === 422
              ? result.error
              : "No se completó la sincronización. Vuelve a intentarlo.",
          );
        const url = confirmedTaskUrl(
          String(result.url).split("/").pop() ?? "",
          result.url,
        );
        if (!url || !Number.isFinite(result.progress))
          throw new Error("Falta confirmar la vinculación.");
        notify.current({
          redboothUrl: url,
          progress: result.progress,
          progressUnavailable: false,
        });
        setMessage("A3 sincronizado con Redbooth.");
      } catch (e) {
        setError(e instanceof Error ? e.message : "No se pudo sincronizar.");
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [action.id, action.redboothUrl, administer, connect],
  );
  useEffect(() => {
    if (
      administer &&
      sessionStorage.getItem("root2cause.redbooth.resume") === action.id
    ) {
      sessionStorage.removeItem("root2cause.redbooth.resume");
      void run(false);
    }
  }, [action.id, administer, run]);
  if (action.redboothUrl)
    return (
      <>
        <a
          className="button button-primary"
          target="_blank"
          rel="noopener noreferrer"
          href={action.redboothUrl}
        >
          Ver en Redbooth
        </a>
        {error && <span role="alert">{error}</span>}
      </>
    );
  if (!administer) return null;
  return (
    <>
      <button
        className="button button-secondary"
        type="button"
        disabled={busy}
        onClick={() => void run()}
      >
        {busy ? "Sincronizando…" : "Sincronizar con Redbooth"}
      </button>
      {mapping && (
        <label>
          Responsable en Redbooth para {mapping.owner}
          <select
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) {
                members.current[mapping.key] = Number(e.target.value);
                void run();
              }
            }}
          >
            <option value="">Seleccionar responsable</option>
            {mapping.choices.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {message && <span role="status">{message}</span>}
      {error && <span role="alert">{error}</span>}
    </>
  );
}
