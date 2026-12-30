"use client";

import { ArrowUpRight, BookOpen, LoaderCircle, Target, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import readingStyles from "./live-reading.module.css";
import { LiveReadingDetail } from "./live-reading";
import { statusLabels } from "@/lib/indicator-data";
import { institutionalQualityObjectives, type HomeObjectiveIndicator } from "@/lib/home-objective-groups";
import styles from "./home-objectives.module.css";
import policyStyles from "./quality-policy-dialog.module.css";
import type { ActiveSession } from "@/lib/session-data";
import { canReadQualityPolicy } from "@/lib/quality-policy";

const PolicyDialog = dynamic(() => import("./quality-policy-dialog").then(module => module.QualityPolicyDialog));

export function HomeObjectives({ session, indicators = [], openIndicator, pending = false, unavailable = false }: { session?: ActiveSession; indicators?: HomeObjectiveIndicator[]; openIndicator?: (id: string) => void; pending?: boolean; unavailable?: boolean } = {}) {
  const [selected, setSelected] = useState<number | null>(null);

  const [policyOpen, setPolicyOpen] = useState(false);
  const policyButton = useRef<HTMLButtonElement>(null);
  const hasPolicyAccess = session && canReadQualityPolicy(session);
  const closePolicy = useCallback(() => {
    setPolicyOpen(false);
    policyButton.current?.focus({ preventScroll: true });
  }, []);

  const members = selected === null ? [] : indicators.filter(item => item.objective === institutionalQualityObjectives[selected]);
  useEffect(() => {
    if (selected === null) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [selected]);

  return <section className="home-dashboard-section home-objectives-section" aria-label="Objetivos de Calidad">
    <header className={`home-section-header ${policyStyles.header}`}><span><Target size={17} /></span><div><small>Dirección estratégica</small><h3>Objetivos de Calidad</h3></div><strong>{institutionalQualityObjectives.length}</strong>
      {hasPolicyAccess && <button type="button" className="button button-secondary" ref={policyButton} aria-haspopup="dialog" onClick={() => setPolicyOpen(true)}><BookOpen size={15} aria-hidden />Consultar Política de Calidad</button>}
    </header>
    {policyOpen && hasPolicyAccess && <PolicyDialog key={session.authUserId + ":" + session.organizationId} session={session} onClose={closePolicy} />}
    <div className={styles.groups}>{institutionalQualityObjectives.map((objective, index) =>
      <button className={styles.group} type="button" key={objective} onClick={() => setSelected(index)} aria-label={`Ver objetivo ${index + 1}: ${objective}`}>
        <span className={styles.number}>{String(index + 1).padStart(2, "0")}</span>
        <span>{objective}</span>
      </button>
    )}</div>
    {selected !== null ? <div className="home-policy-viewer" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) setSelected(null);
    }}>
      <div className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="home-objective-title">
        <header><h2 id="home-objective-title">Objetivo de Calidad {selected + 1}</h2><button type="button" autoFocus aria-label="Cerrar" onClick={() => setSelected(null)}><X size={20} /></button></header>
        <div className={styles.dialogBody + " " + readingStyles.objectiveResults}><p>{institutionalQualityObjectives[selected]}</p>
        {pending ? <p role="status" aria-label="Cargando indicadores"><LoaderCircle className="spin" size={16} /></p> : unavailable ? <p role="status">La consulta de indicadores no está disponible.</p> :
          members.length === 0
            ? <p>Sin indicadores vinculados en el alcance consultado.</p>
            : <ul>{members.map(item => <li key={item.id}>
              <strong>{item.id} · {item.indicatorName}</strong>
              <p>{item.processName} · Meta {item.target}</p>
              {item.live ? <>
                <p>{item.period}{item.result !== undefined && " · " + statusLabels[item.status]}</p>
                <LiveReadingDetail reading={item.live} />
              </> : <p>{item.result === undefined ? "Sin captura" : `${item.period} · ${item.result} · ${statusLabels[item.status]}`}</p>}
              {item.history && item.history.length > 1 && <details><summary>Tendencia histórica</summary>{item.history.map(point => <p key={point.period}>{point.period} · {point.value}{item.live?.source === "metrology" && "%"}</p>)}</details>}
              {openIndicator && <button className="button button-secondary" type="button" onClick={() => openIndicator(item.id)}>
                {item.live ? "Consultar indicador" : "Consultar ficha y evidencias"}<ArrowUpRight size={15} />
              </button>}
            </li>)}</ul>}</div>

      </div>
    </div> : null}
  </section>;
}
