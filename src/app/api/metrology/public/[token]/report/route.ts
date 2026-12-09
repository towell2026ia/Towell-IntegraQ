import { NextResponse } from "next/server";

import { selectMetrologyDocument } from "@/lib/metrology-report-data";
import { renderMetrologyReportSvg } from "@/lib/metrology-report-svg";
import { readMetrologyWorkspace } from "@/lib/metrology-workspace-server";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const privateHeaders = { "Cache-Control": "private, no-store, max-age=0", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

export async function GET(request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await context.params;
    const workspace = (await readMetrologyWorkspace())?.values;
    const asset = workspace?.assets.find(item => item.publicToken === token);
    const query = new URL(request.url).searchParams;
    const selected = asset && workspace && selectMetrologyDocument(workspace.reports, asset.id, query.get("report"), query.get("file"));
    if (!asset || !selected) return NextResponse.json({ error: "Documento no disponible." }, { status: 404, headers: privateHeaders });
    const { report, file } = selected;
    if (file) {
      const admin = createAdminClient();
      const result = await admin.from("file_objects").select("bucket_id,object_path,original_name,mime_type")
        .eq("id", file.id).eq("module_id", "calibrations").eq("resource_type", "metrology_calibration_certificate")
        .eq("category", asset.code).eq("bucket_id", "integraq-private").is("deleted_at", null).maybeSingle();
      if (result.error) throw result.error;
      const stored = result.data;
      if (!stored || stored.object_path !== file.storageObjectPath || !["application/pdf", "image/png", "image/jpeg", "image/webp"].includes(stored.mime_type)) {
        return NextResponse.json({ error: "Original no disponible." }, { status: 404, headers: privateHeaders });
      }
      const signed = await admin.storage.from(stored.bucket_id).createSignedUrl(stored.object_path, 120,
        query.get("download") === "1" ? { download: stored.original_name } : undefined);
      if (signed.error) throw signed.error;
      return NextResponse.redirect(signed.data.signedUrl, { status: 307, headers: privateHeaders });
    }
    if (report.template === "CALIBRATION") return NextResponse.json({ error: "Sin certificado adjunto." }, { status: 404, headers: privateHeaders });
    return new NextResponse(renderMetrologyReportSvg(asset, report), { headers: { ...privateHeaders, "Content-Type": "image/svg+xml; charset=utf-8", "Content-Disposition": "inline", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:" } });
  } catch (error) {
    console.error("No fue posible presentar el documento de metrología.", error instanceof Error ? error.name : "storage");
    return NextResponse.json({ error: "Documento no disponible." }, { status: 503, headers: privateHeaders });
  }
}
