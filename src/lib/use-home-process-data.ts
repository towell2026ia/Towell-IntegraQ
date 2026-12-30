"use client";
import { readingSignature, watchQualityChanges } from "@/lib/indicators/quality-refresh";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ActiveSession } from "./session-data";
import { emptyHomeDashboardFilters, type HomeDashboardData, type HomeDashboardFilters } from "./home-dashboard";
import { emptyOperationalHome } from "./home-process-data";
import { sessionAccessKey } from "./workspace-continuity";

export function useHomeProcessData(session: ActiveSession, filters: HomeDashboardFilters = emptyHomeDashboardFilters, enabled = true) {
  const query = new URLSearchParams({ ...filters }).toString();
  const accessKey = sessionAccessKey(session);
  const [attempt, setAttempt] = useState(0);
  const [revision, setRevision] = useState(0);
  const refreshReadings = useCallback(() => setRevision(value => value + 1), []);
  // The same filters after a visit to Settings still require a new authorization snapshot.
  const request = useMemo(() => ({ accessKey, query, enabled, attempt }), [accessKey, query, enabled, attempt]);
  const [state, setState] = useState<{ request: typeof request; dashboard: HomeDashboardData } | null>(null);
  const [failure, setFailure] = useState<typeof request | null>(null);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  useEffect(() => {
    window.addEventListener("integraq:indicators-changed", retry);
    return () => window.removeEventListener("integraq:indicators-changed", retry);
  }, [retry]);
  useEffect(() => {
    if (!enabled || session.workspaceMode === "demo" || !["Administrador", "Usuario interno"].includes(session.userType)) return;
    const controller = new AbortController();
    const refresh = async () => {
      let dashboard: HomeDashboardData | undefined;
      try {
        const response = await fetch(`/api/home/process-dashboard?${query}`, { cache: "no-store", signal: controller.signal, headers: { Accept: "application/x-ndjson" } });
        if (!response.ok) throw new Error("HOME_LOAD_FAILED");
        if (!response.body) throw new Error("HOME_STREAM_MISSING");
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";

        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += chunk.value;
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            dashboard = { ...dashboard, ...JSON.parse(line) } as HomeDashboardData;
            const snapshot = dashboard;
            if (!controller.signal.aborted) setState(previous =>
              previous?.request === request && !previous.dashboard.pendingSources?.length && snapshot.pendingSources?.length
                ? previous : { request, dashboard: snapshot });
          }
        }
        if (buffer || !dashboard || dashboard.pendingSources?.length) throw new Error("HOME_STREAM_INCOMPLETE");
        if (!controller.signal.aborted) setFailure(null);
      } catch {
        if (controller.signal.aborted) return;
        // An interrupted stream does not invalidate sections already confirmed in this response.
        if (dashboard?.pendingSources) {
          const pending = new Set(dashboard.pendingSources);
          setState({ request, dashboard: {
            ...dashboard, pendingSources: [],
            kpis: dashboard.kpis.map(row => pending.has(row.module) && row.value === "…" ? { ...row, value: "No disponible" } : row),
            moduleStatus: dashboard.moduleStatus.map(row => row.module && pending.has(row.module) && row.value === "…" ? { ...row, value: "No disponible" } : row),
            unavailableSources: [...new Set([...(dashboard.unavailableSources ?? []), ...pending])],
          } });
        }
        if (!dashboard) setState(previous => previous?.request === request ? {
          request, dashboard: { ...previous.dashboard, qualityObjectives: [],
            unavailableSources: [...new Set([...(previous.dashboard.unavailableSources ?? []), "indicators"])] },
        } : previous);
        setFailure(request);
      }
    };
    void refresh();
    return () => controller.abort();
  }, [enabled, request, query, session.workspaceMode, session.userType, revision]);
  const empty = useMemo(() => emptyOperationalHome(session), [session]);
  const dashboard = enabled && state?.request === request ? state.dashboard : { ...empty, visibleSections: [] };
  const signature = readingSignature(dashboard.qualityObjectives ?? []);
  useEffect(() => watchQualityChanges(signature, refreshReadings), [signature, refreshReadings]);
  return { dashboard, retry, failed: failure === request || Boolean(dashboard.unavailableSources?.length) };

}

export async function getHomeImageUrl(versionId: string) {
  const response = await fetch(`/api/home/process-dashboard?image=${encodeURIComponent(versionId)}`, { cache: "no-store" });
  const payload = await response.json();
  if (!response.ok || !payload.signedUrl) throw new Error(payload.error || "Imagen no disponible.");
  return payload.signedUrl as string;
}
