import { NextResponse } from "next/server";

import { publicReportForAsset, type CalibrationValues } from "@/lib/metrology-report-data";
import { renderMetrologyReportSvg } from "@/lib/metrology-report-svg";
import { readMetrologyWorkspace } from "@/lib/metrology-workspace-server";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const headers = { "Content-Disposition": "inline", "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff" };
function unavailable(message: string, status = 404) {
  return new Response(message, { status, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
}

export async function GET(request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await context.params;
    const record = await readMetrologyWorkspace();
    const asset = record?.values.assets.find(item => item.publicToken === token);
    if (!asset || !record) return unavailable("Equipo no disponible.");
    const report = publicReportForAsset(record.values.reports, asset);
    if (!report) return unavailable("El equipo aún no tiene un documento disponible.");
    if (report.template !== "CALIBRATION") {
      return new NextResponse(renderMetrologyReportSvg(asset, report), { headers: { ...headers, "Content-Type": "image/svg+xml; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:" } });
    }
    const files = (report.values as CalibrationValues).certificates ?? [];
    const query = new URL(request.url).searchParams;
    const fileId = query.get("adjunto");
    const attachment = fileId ? files.find(file => file.id === fileId) : files[0];
    if (!attachment) return unavailable("No hay un certificado adjunto disponible para este cierre.");

    const admin = createAdminClient();
    const file = await admin.from("file_objects").select("object_path,mime_type,size_bytes")
      .eq("id", attachment.id).eq("category", report.assetCode).eq("resource_type", "metrology_calibration_certificate")
      .eq("bucket_id", "integraq-private").eq("module_id", "calibrations").is("deleted_at", null).maybeSingle();
    if (file.error) throw file.error;
    if (!file.data || file.data.object_path !== attachment.storageObjectPath) return unavailable("El certificado no está disponible.");
    if (file.data.mime_type === "application/pdf" && file.data.size_bytes > 4 * 1024 * 1024) {
      const signed = await admin.storage.from("integraq-private").createSignedUrl(file.data.object_path, 300);
      if (signed.error || !signed.data) return unavailable("No se pudo abrir el certificado almacenado. Vuelve a intentar.", 503);
      return new Response(null, { status: 307, headers: { ...headers, Location: signed.data.signedUrl, "Referrer-Policy": "no-referrer" } });
    }
    const object = await admin.storage.from("integraq-private").download(file.data.object_path);
    if (object.error || !object.data) return unavailable("No se pudo abrir el certificado almacenado. Vuelve a intentar.", 503);
    if (file.data.mime_type === "application/pdf") {
      return new Response(object.data, { headers: { ...headers, "Content-Type": "application/pdf" } });
    }
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.data.mime_type)) return unavailable("Formato de certificado no compatible.", 415);
    const [{ default: sharp }, { jsPDF }] = await Promise.all([import("sharp"), import("jspdf")]);
    const { data, info } = await sharp(Buffer.from(await object.data.arrayBuffer())).rotate().resize({ width: 3000, height: 3000, fit: "inside", withoutEnlargement: true }).png().toBuffer({ resolveWithObject: true });
    const pdf = new jsPDF({ orientation: info.width > info.height ? "landscape" : "portrait", unit: "mm" });
    const width = pdf.internal.pageSize.getWidth(), height = pdf.internal.pageSize.getHeight();
    const scale = Math.min(width / info.width, height / info.height);
    pdf.addImage(data, "PNG", (width - info.width * scale) / 2, (height - info.height * scale) / 2, info.width * scale, info.height * scale);
    return new Response(pdf.output("arraybuffer"), { headers: { ...headers, "Content-Type": "application/pdf" } });
  } catch {
    return unavailable("No se pudo presentar el documento del equipo. Vuelve a intentar.", 503);
  }
}
