/* eslint-disable @next/next/no-img-element */

import "@/components/modules/metrology-dialog.css";
import type { Metadata } from "next";

import { getAssetDueStatus } from "@/lib/domain";
import { formatMetrologyDate, getMetrologyTemplateName, publicReportForAsset, type CalibrationValues } from "@/lib/metrology-report-data";
import { readMetrologyWorkspace } from "@/lib/metrology-workspace-server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Estado de equipo · IntegraQ", robots: { index: false, follow: false } };

export default async function EquipmentPortalPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let record;
  try { record = await readMetrologyWorkspace(); }
  catch { return <main className="metrology-public-page"><section className="metrology-public-missing"><h1>Consulta temporalmente no disponible</h1><p>Vuelve a abrir este enlace para consultar el equipo.</p></section></main>; }
  const workspace = record?.values;
  const asset = workspace?.assets.find((item) => item.publicToken === token);
  if (!asset || !workspace) return <main className="metrology-public-page"><section className="metrology-public-missing"><strong>Equipo no disponible</strong><p>El código QR no corresponde a un equipo activo.</p></section></main>;
  const report = publicReportForAsset(workspace.reports, asset);
  const external = asset.activity === "calibration" || asset.isReferenceStandard;
  const certificates = report?.template === "CALIBRATION" ? (report.values as CalibrationValues).certificates ?? [] : [];
  const reportUrl = `/api/metrology/public/${encodeURIComponent(token)}/report`;
  const status = getAssetDueStatus(asset, new Date().toISOString().slice(0, 10));
  const statusLabel = status === "current" ? "Vigente" : status === "due_soon" ? "Próximo a vencer" : "Vencido";
  return <main className="metrology-public-page"><section className="metrology-public-shell"><header><img alt="IntegraQ" src="/brand/integraq-logo.png" /><div><span>Consulta pública por QR</span><h1>{asset.name}</h1><p>{asset.code}</p></div><strong className={`metrology-public-status ${status}`}>{statusLabel}</strong></header><dl><div><dt>Actividad</dt><dd>{asset.activity === "verification" ? "Verificación interna" : "Calibración externa"}</dd></div><div><dt>Ubicación</dt><dd>{asset.location}</dd></div><div><dt>Modelo</dt><dd>{asset.model || "No especificado"}</dd></div><div><dt>Número de serie</dt><dd>{asset.serialNumber || "No especificado"}</dd></div><div><dt>Última ejecución</dt><dd>{formatDate(asset.lastCompletedAt)}</dd></div><div><dt>Próxima fecha</dt><dd>{formatDate(asset.nextDueDate)}</dd></div></dl>{report ? <section className="metrology-public-report"><header><div><span>{external ? "Certificados del último cierre" : "Último informe llenado"}</span><h2>{getMetrologyTemplateName(report.template)}</h2><p>{formatDate(report.completedAt)} · Firmado por {report.performedBy}</p></div><em>Vista no editable</em></header>{external ? (certificates.length ? certificates.map(file => {
    const url = reportUrl + "?adjunto=" + encodeURIComponent(file.id);
    return <article key={file.id}><h3>{file.fileName}</h3><p><a href={url} target="_blank" rel="noreferrer">Abrir PDF en otra pestaña</a></p>
      <iframe loading="lazy" className="metrology-certificate-viewer" title={file.fileName} src={url} /></article>;
  }) : <p>No hay certificados adjuntos en este cierre.</p>) : <div className="metrology-public-image"><img alt={`Informe ${report.template} del equipo ${asset.code}`} draggable={false} src={reportUrl} /></div>}</section> : <section className="metrology-public-empty"><strong>{external ? "Sin certificados disponibles" : "Sin informe disponible"}</strong><p>{external ? "Todavía no hay un cierre de calibración con certificados para este equipo." : "Todavía no hay una verificación registrada para este equipo."}</p></section>}<footer>IntegraQ · Este acceso muestra exclusivamente el equipo identificado por el código QR.</footer></section></main>;
}

function formatDate(value: string) { return formatMetrologyDate(value, "long"); }
