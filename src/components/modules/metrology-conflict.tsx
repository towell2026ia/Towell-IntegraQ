import type { MeasurementAsset } from "@/lib/types";

export function MetrologyConflict({ original, current, onAccept }: { original: MeasurementAsset; current: MeasurementAsset; onAccept: () => void }) {
  const changes = (Array.from(new Set([...Object.keys(original), ...Object.keys(current)])) as (keyof MeasurementAsset)[]).filter(key =>
    key !== "publicToken" && JSON.stringify(original[key]) !== JSON.stringify(current[key]));
  return <div role="alert" className="metrology-form-error"><strong>Otra sesión modificó {current.code}.</strong>
    <p>Tu captura sigue abierta. Revisa los cambios guardados antes de aplicar tu ajuste.</p>
    <ul>{changes.map(key => <li key={key}>{fieldLabels[key] ?? key} · {String(original[key] ?? "—")} → {String(current[key] ?? "—")}</li>)}</ul>
    <button type="button" className="button button-secondary" onClick={onAccept}>Usar esta versión y reintentar mi ajuste</button>
  </div>;
}

const fieldLabels: Partial<Record<keyof MeasurementAsset, string>> = {
  owner: "Responsable", location: "Ubicación", observations: "Observaciones", name: "Nombre", code: "Código",
  referenceStandardIds: "Patrones", referenceStandardId: "Patrón", lastCompletedAt: "Fecha base",
  nextDueDate: "Próxima fecha", evidenceCount: "Evidencias", activity: "Tipo de control", standard: "Método",
  frequencyDays: "Plazo en días", frequencyMonths: "Plazo en meses", calibrationReport: "Certificados",
};
