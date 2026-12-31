import { mayReadSupplier } from "@/lib/rncp/read-access";
import { privateDownload } from "@/lib/rncp/private-download";
import { auditContext, auditEvent, auditFailure, auditRpcError, SupplierAuditError } from "@/lib/supplier-audits/server";
export async function GET(request: Request, { params }: { params: Promise<{ eventId: string; fileId: string }> }) {
  try {
    const context = await auditContext(), { eventId, fileId } = await params, event = await auditEvent(context, eventId);
  if (!context.canOperate && !mayReadSupplier(context.session,"consultar_expedientes","consultar_documentos","descargar_documentos")) return Response.json({error:"Archivo no autorizado."},{status:403});
    const file = await context.admin.from("file_objects").select("bucket_id,object_path,original_name,external_organization_id").eq("id", fileId).eq("resource_id", event.id).eq("workspace_id", context.organizationId).in("resource_type", ["supplier_audit_report", "supplier_audit_action_plan"]).eq("audience", "internal").is("deleted_at", null).maybeSingle(); auditRpcError(file.error);
    if (!file.data || file.data.external_organization_id !== event.supplier_id) throw new SupplierAuditError("Archivo no autorizado para este expediente.", 404);

    return privateDownload(request,context.admin,file.data,"signedUrl");
  } catch (error) { return auditFailure(error); }
}
