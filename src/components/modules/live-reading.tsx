import { Radio } from "lucide-react";
import { liveValue, type LiveReading } from "@/lib/indicators/live-quality";
import styles from "./live-reading.module.css";

export function LiveReadingDetail({ reading, compact = false }: { reading: LiveReading; compact?: boolean }) {
  const c = reading.counts;
  return <div className={styles.detail}>
    <div><span><Radio size={15} />{reading.value === null ? "Sin resultado" : "En vivo"}</span>
      {compact && reading.value !== null ? <b>{reading.quarter.replace("Q", "T")} · {reading.year}</b> : <strong>{liveValue(reading)}</strong>}</div>
    {c ? <>
      <div><span>Equipos vigentes</span><b>{c.calibrated + c.verified} de {c.calibrations + c.verifications}</b></div>
      <div><span>Calibración</span><b>{c.calibrated} de {c.calibrations}</b></div>
      <div><span>Verificación</span><b>{c.verified} de {c.verifications}</b></div>
    </> : reading.value === null ? <span>No se pudo consultar la fuente.</span>
      : reading.claimCounts && <>
        <div><span>Reclamos del trimestre</span><b>{reading.value}</b></div>
        <div><span>En el listado</span><b>{reading.claimCounts.registered}</b></div>
        <div><span>Solo en Root2Cause</span><b>{reading.claimCounts.standaloneActions}</b></div>
      </>}
  </div>;
}
