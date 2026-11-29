import { mayReadSupplier } from "@/lib/rncp/read-access";
import { privateDownload } from "@/lib/rncp/private-download";
import { canAccessModule } from "@/lib/access-policy";
import { NextResponse } from "next/server";

import { getAuthenticatedSession } from "@/lib/supabase/auth-session";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request, { params }: { params: Promise<{ assessmentId: string }> }) {
  const session = await getAuthenticatedSession();
  if (!session) return NextResponse.json({ error: "Sesión no válida." }, { status: 401 });
  if(session.userType==="Proveedor"&&!canAccessModule(session,"supplier-portal"))return NextResponse.json({error:"Acceso no autorizado."},{status:403});
  const { assessmentId } = await params;
  if (session.userType !== "Proveedor" && !mayReadSupplier(session,"consultar_expedientes","consultar_documentos","descargar_documentos")) return Response.json({error:"Archivo no autorizado."},{status:403});
  const supabase = await createClient();
  const assessment = await supabase.from("supplier_assessments").select("source_file_id,supplier_id,site_id,portal_visible").eq("id", assessmentId).maybeSingle();
  if (assessment.error || !assessment.data?.source_file_id) return NextResponse.json({ error: "El archivo no está disponible para esta cuenta." }, { status: 404 });
  if(session.userType==="Proveedor"&&(!assessment.data.portal_visible||assessment.data.supplier_id!==session.externalParty?.companyId||(session.externalParty?.siteId&&assessment.data.site_id&&session.externalParty.siteId!==assessment.data.site_id)))return NextResponse.json({error:"Archivo no autorizado."},{status:403});
  const file = await supabase.from("file_objects").select("bucket_id,object_path,original_name").eq("id", assessment.data.source_file_id).eq("resource_id",assessmentId).eq("resource_type","supplier_assessment_source").eq("bucket_id","integraq-private").eq("resource_type", "supplier_assessment_source").is("deleted_at", null).maybeSingle();
  if (file.error || !file.data) return NextResponse.json({ error: "El archivo no está disponible para esta cuenta." }, { status: 404 });

    return privateDownload(request,createAdminClient(),file.data,"signedUrl");
}
