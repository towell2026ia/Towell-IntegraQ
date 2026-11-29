"use client";

import { useState } from "react";
import { rncpRequest } from "@/lib/rncp/client";
import type { MatrixReport } from "@/lib/rncp/model";
import type { ActiveSession } from "@/lib/session-data";
import type { RncpReport } from "@/lib/rncp-data";
import { ReportModal, reportPermissions } from "./rncp-matrix-dashboard";

export function SupplierRncpDossier({session,reports,onChanged}:{session:ActiveSession;reports:RncpReport[];onChanged:()=>Promise<unknown>}) {
  const [selected,setSelected] = useState<MatrixReport|null>(null);
  const [error,setError] = useState("");
  const [loading,setLoading] = useState(false);
  async function open(id:string) {
    setLoading(true);
    setError("");
    try {
      const {report}=await rncpRequest<{report:MatrixReport}>("/matrix?reportId="+encodeURIComponent(id));
      if (report?.id!==id) throw new Error("No se pudo recuperar el expediente solicitado.");
      setSelected(report);
    } catch(cause) { setError(cause instanceof Error ? cause.message : "Expediente no disponible."); }
    finally { setLoading(false); }
  }
  return <section className="party-detail-section"><h4>Expedientes RNCP</h4>
    {reports.length ? reports.map(report=><button key={report.id} disabled={loading} type="button" className="button button-secondary" onClick={()=>void open(report.id)}>{report.folio}</button>) : <p>Sin RNCP en el periodo seleccionado.</p>}
    {error && <p role="alert">{error}</p>}{selected && <ReportModal report={selected} {...reportPermissions(session)} inspector={Boolean(session.specificPermissions?.["rncp.validar_acciones"])} onClose={()=>setSelected(null)} onChanged={async()=>{await open(selected.id);await onChanged();}}/>}
  </section>;
}
