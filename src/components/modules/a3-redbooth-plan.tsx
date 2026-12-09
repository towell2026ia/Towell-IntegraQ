"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {linkIssues,type A3Issue} from "@/lib/root2cause/link-requirements";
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
  onIssue,
  onProgress,
}: {
  action: CorrectiveAction;
  administer: boolean;
  onIssue?:(issue:A3Issue)=>void;
  onProgress: (change: Partial<CorrectiveAction>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [mapping, setMapping] = useState<Mapping[]>();
  const [pending,setPending]=useState(false);
  const [issues,setIssues]=useState<A3Issue[]>([]);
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
    if (!action.redboothUrl || !administer) return;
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
        setMessage(result.limitation || "");
        setPending(result.pending===true);
        notify.current({
          progress: result.progress,
          planProgress: result.planProgress,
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
    async (renew = true, recover = false) => {
      if (!administer || running.current || (recover ? !action.redboothUrl || !pending : !!action.redboothUrl)) return;
      const missing=recover ? [] : linkIssues(action);
      setIssues(missing);
      if(missing.length)return;
      running.current = true;
      setBusy(true);
      setError("");
      setMessage("");
      setMapping(undefined);
      try {
        const response = await fetch(
          recover?"/api/root2cause/redbooth-mcp?operation=complete-assignments":"/api/root2cause/redbooth-mcp?operation=sync",
          {
            method: "POST",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              actionId: action.id,
              members: members.current,
              ...(recover?{expectedUpdatedAt:action.updatedAt}:{}),
            }),
          },
        );
        const result = await response.json();
        if (response.status === 401 && renew) {
          await connect(!recover);
          return;
        }
        if (!response.ok && result.mapping) {
          setMapping(result.mapping);
          return;
        }
        if (!response.ok || result.state !== "confirmada")
          throw new Error(
            [409,422].includes(response.status)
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
          planProgress: result.planProgress,
          progressUnavailable: false,
        });
        setPending(result.pending===true);
        setMessage(result.limitation || (recover?"Campos pendientes confirmados en Redbooth.":"A3 sincronizado con Redbooth."));
      } catch (e) {
        setError(e instanceof Error ? e.message : "No se pudo sincronizar.");
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [action, administer, connect,pending],
  );
  useEffect(() => {
    if (
      administer &&
      sessionStorage.getItem("root2cause.redbooth.resume") === action.id
    ) {
      sessionStorage.removeItem("root2cause.redbooth.resume");
      queueMicrotask(()=>void run(false));
    }
  }, [action.id, administer, run]);
  const memberForm=mapping && <form onSubmit={event=>{event.preventDefault();void run(true,!!action.redboothUrl);}}>
        {mapping.map(person=><label key={person.key}>Responsable en Redbooth para {person.owner}
          <select required defaultValue="" onChange={e=>{members.current[person.key]=Number(e.target.value);}}>
            <option value="">Seleccionar responsable</option>
            {person.choices.map(choice=><option key={choice.id} value={choice.id}>{choice.name}</option>)}
          </select>
        </label>)}
        <button className="button button-secondary" type="submit" disabled={busy}>Confirmar responsables</button>
      </form>;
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
        {message && <span role="status">{message}</span>}
        {administer && pending && action.status!=="closed" && !mapping && <button type="button" className="button button-ghost"
          disabled={busy} onClick={()=>void run(true,true)}>{busy?"Verificando…":"Completar asignaciones pendientes"}</button>}
        {memberForm}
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
      {issues.length>0 && <ul role="alert">{issues.map(issue=><li key={issue.field}>{onIssue?<button type="button" className="button button-ghost" onClick={()=>onIssue(issue)}>{issue.message}</button>:issue.message}</li>)}</ul>}
      {memberForm}
      {message && <span role="status">{message}</span>}
      {error && <span role="alert">{error}</span>}
    </>
  );
}
