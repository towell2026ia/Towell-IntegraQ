import { mayReadSupplier } from "@/lib/rncp/read-access";
import { privateDownload } from "@/lib/rncp/private-download";
import { NextResponse } from "next/server";
import { readAuthorizedReport, rncpContext, RncpError } from "@/lib/rncp/server";

export async function GET(request: Request, { params }: { params: Promise<{ fileId: string }> }) {
  try {
    const context = await rncpContext("view", true); const { fileId } = await params;
  if (!context.supplier && !mayReadSupplier(context.session,"consultar_expedientes","consultar_documentos","descargar_documentos")) return Response.json({error:"Archivo no autorizado."},{status:403});
    const result = await context.admin.from("file_objects").select("id,workspace_id,resource_id,resource_type,bucket_id,object_path,deleted_at,original_name").eq("id", fileId).in("resource_type", ["supplier_rncp_original", "supplier_rncp_import_pending"]).maybeSingle();
    const file = result.data;
    if (result.error && result.error.code !== "42501") throw new RncpError("No se pudo consultar el archivo. Reintenta.", 503);
    if (result.error || !file || file.deleted_at) throw new RncpError("Archivo no autorizado.", 403);
    if (file.resource_type === "supplier_rncp_import_pending") {
      if (context.profile.user_type !== "administrator" || file.workspace_id !== context.organizationId) throw new RncpError("Archivo pendiente exclusivo de administración.", 403);
    } else {
      if (!file.resource_id) throw new RncpError("Referencia documental incompleta.", 409);
      if(context.supplier){
        const approved=await context.supabase.rpc("iq_supplier_portal_report_files",{p_report:file.resource_id});
        if(approved.error||!approved.data?.some((f:{id:string})=>f.id===fileId))throw new RncpError("Archivo no autorizado.",403);
      }
      const report = await readAuthorizedReport(context, file.resource_id);
      if (file.workspace_id !== report.organization_id || file.bucket_id !== "integraq-private" || !file.object_path.startsWith(`rncp-originals/${report.organization_id}/`)) throw new RncpError("Referencia de archivo incompatible con el expediente.", 403);
    }
    if (file.bucket_id !== "integraq-private" || !file.object_path.startsWith(`rncp-originals/${file.workspace_id}/`)) throw new RncpError("Ruta de original no autorizada.", 403);
    return privateDownload(request,context.admin,file,"url");
  } catch (error) { return NextResponse.json({ error: error instanceof RncpError ? error.message : "No se pudo consultar el archivo. Reintenta." }, { status: error instanceof RncpError ? error.status : 503 }); }
}
