import "server-only";
import { isAuditWithdrawn } from "./withdrawal";
import { mayReadSupplier } from "@/lib/rncp/read-access";
import { getAuthenticatedSession } from "@/lib/supabase/auth-session";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isDemoSession } from "@/lib/session-data";
import { canPerformModuleAction } from "@/lib/module-permissions";
import type { AuditSupplier, AuditWorkspace, SupplierAudit, SupplierAuditFile, AuditResult } from "./model";

export class SupplierAuditError extends Error { constructor(message: string, public status = 400) { super(message); } }
export function auditRpcError(error: { code?: string; message?: string } | null) {
  if (!error) return;
  if (["PGRST202", "42P01", "42703", "PGRST204"].includes(error.code ?? "")) throw new SupplierAuditError("Calendario pendiente de activación: falta aplicar la migración específica autorizada. No se modificó ningún registro.", 503);
  const messages: Record<string, string> = {
    AUDIT_WITHDRAWN: "La auditoría está retirada de programación. Sólo puede consultarse hasta su restauración autorizada.",
    AUDIT_BOTH_REQUIRED: "Se necesitan los accesos a Gestión de calidad de proveedores y al Portal de proveedores.",
    AUDIT_RECTIFY_FIRST: "Rectifica la negativa documentada antes de cambiar la visita.",
    AUDIT_VISITED: "La visita ya tiene resultados o está cancelada. Revisa el expediente antes de continuar.",
    AUDIT_USE_CONTROL: "Abre las acciones del expediente para hacer este cambio con historial.",
    AUDIT_SAME_DATE: "Posible duplicado. Ya hay una visita del proveedor en esa fecha. Verifica ambas antes de continuar.",
    AUDIT_DUPLICATE_REQUIRED: "Selecciona el expediente vigente del mismo proveedor.",
    AUDIT_OPEN_ACTIONS: "Quedan acciones abiertas. Ciérralas con evidencia o retíralas por error en el expediente.",
    AUDIT_FILE_SUPPORT: "La evidencia respalda una acción. Sustitúyela o rectifica la acción antes del retiro.",
    AUDIT_FILE_CURRENT: "Retira primero la versión vigente del mismo tipo.",
    AUDIT_UNPUBLISH_FIRST: "Retira su publicación antes de restaurar el archivo como interno.",
    AUDIT_SUPPORT: "Falta la referencia de evidencia o la fecha de cierre.",
    AUDIT_NEW_DATE: "Elige una fecha distinta a la vigente.",
    AUDIT_CONFIRM: "Revisa y confirma el efecto de la operación.",
    AUDIT_FOLLOWUP: "Indica al menos un intento y una fecha posterior de seguimiento.",
    AUDIT_METHOD_LOCKED: "Conserva la metodología y usa el formulario que originó la evaluación.",
    MANUAL_CLASSIFICATION_REQUIRED: "Guarda la clasificación antes de publicar.",
    MANUAL_DOCUMENT_SCOPE: "Revisa los documentos seleccionados. Usa versiones vigentes del mismo expediente.",
    MANUAL_ACTION_EVIDENCE_NOT_APPROVED: "Selecciona la evidencia de las acciones antes de publicar.",
    MANUAL_SCORE_SOURCE_NOT_APPROVED: "Selecciona el informe que respalda la calificación antes de publicar.",
    AUDIT_ADMIN_REQUIRED: "El retiro y la restauración requieren un administrador autorizado.",
    AUDIT_WITHDRAWAL_TRANSITION: "La situación del expediente cambió. Actualiza antes de intentar otra operación.",
    AUDIT_WITHDRAWAL_REASON: "Indica un motivo de 5 a 2000 caracteres.",
    AUDIT_CONFLICT: "El expediente cambió. Actualiza los datos antes de guardar; tu captura permanece abierta.",
    AUDIT_INSPECTOR_REQUIRED: "La programación requiere el permiso Proveedores → Editar vigente en Usuarios y acceso.",
    AUDIT_SUPPLIER_SCOPE_UNVERIFIED: "El proveedor no está disponible dentro del catálogo autorizado de tu organización.",
    AUDIT_REASON_REQUIRED: "Indica un motivo de al menos cinco caracteres.",
    AUDIT_PDF_REQUIRED: "Selecciona el informe PDF vigente del mismo expediente.",
    AUDIT_SCORES_INVALID: "Captura todos los rubros F-CO-05 de 0 a 100.",
    AUDIT_ACTUAL_DATE_INVALID: "Comprueba la fecha de realización. Es obligatoria para evaluar y debe ser de hoy o anterior.",
    AUDIT_ACTUAL_DATE_AND_REPORT_REQUIRED: "Para marcar realizada se necesitan fecha real e informe PDF verificable.",
    AUDIT_INSPECTOR_PERMISSION_REQUIRED: "La cuenta asignada necesita permiso Proveedores → Editar vigente.",
    AUDIT_CANCELLED: "La auditoría está cancelada. Reprogámala con motivo antes de adjuntar resultados.",
    AUDIT_CONTACTS_INVALID: "Revisa los contactos: nombre, correo, campos y propósito de notificación.",
    CONTACT_VISIBILITY_SITES: "Selecciona sucursales activas de este proveedor.",
    CONTACT_VISIBILITY_INVALID: "Revisa el alcance de publicación de los contactos.",
    CONTACT_VISIBILITY_INELIGIBLE: "Sólo se pueden publicar contactos externos activos del proveedor.",
    AUDIT_CONTACTS_DUPLICATE: "Hay identificadores o correos repetidos entre los contactos.",
    AUDIT_CONTACTS_MISSING: "Faltan contactos previamente registrados. Recarga el expediente y conserva todos antes de guardar.",
    AUDIT_CONTACTS_DENIED: "No tienes permiso para editar los contactos de este proveedor.",
    AUDIT_EMAIL_INVALID: "Corrige el correo del contacto indicado.",
  };
  const key = Object.keys(messages).find(k => error.message?.includes(k));
  throw new SupplierAuditError(key ? messages[key] : "La operación no se completó. Verifica permisos, estado, fechas y relaciones del expediente.", error.code === "42501" ? 403 : error.message?.match(/CONFLICT|AUDIT_WITHDRAWN|AUDIT_WITHDRAWAL_TRANSITION/) ? 409 : 400);
}
export async function auditContext(mode: "view" | "manage" | "admin" = "view") {
  const session = await getAuthenticatedSession();
  if (!session?.authUserId) throw new SupplierAuditError("Sesión no válida.", 401);
  if (isDemoSession(session) || !["Administrador", "Usuario interno"].includes(session.userType) || !canPerformModuleAction(session, "suppliers", "view")) throw new SupplierAuditError("No tienes acceso a las auditorías internas de proveedores.", 403);
  const supabase = await createClient();
  const result = await supabase.rpc("iq_supplier_audit_context");
  auditRpcError(result.error);
  const permissions = result.data as { organizationId: string; canManage: boolean; administrator: boolean; withdrawalVersion?: number; canOperate?:boolean; managementVersion?:number } | null;
  const canOperate = permissions?.managementVersion === 1 && permissions.canOperate === true && canPerformModuleAction(session, "supplier-portal", "view");
  if (!permissions?.organizationId || session.organizationId && session.organizationId!==permissions.organizationId || mode === "manage" && !permissions.canManage && !canOperate || mode === "admin" && (!permissions.administrator || !permissions.canManage)) throw new SupplierAuditError(mode === "manage" ? "La programación requiere Proveedores → Editar en Usuarios y acceso." : "Operación no autorizada.", 403);
  return { ...permissions!, canOperate, session, supabase, admin: createAdminClient() };
}
export type AuditContext = Awaited<ReturnType<typeof auditContext>>;
export async function auditPages<T extends { id: string }>(page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { code?: string; message?: string } | null; count: number | null }>) {
  const records: T[] = []; let expected: number | null = null;
  do {
    const result = await page(records.length, records.length + 499); auditRpcError(result.error);
    if (result.count === null || expected !== null && result.count !== expected) throw new SupplierAuditError("El catálogo cambió durante la consulta. Reintenta.", 409);
    expected = result.count;
    const data = (result.data ?? []) as T[];
    if (!data.length && records.length < expected || records.length + data.length > expected) throw new SupplierAuditError("La consulta está incompleta. Reintenta.", 503);
    records.push(...data);
    if (new Set(records.map(r => r.id)).size !== records.length) throw new SupplierAuditError("La paginación contiene registros repetidos. Reintenta.", 503);
  } while (records.length < expected);
  return records;
}
export async function auditSuppliers(context: AuditContext) {
  // Match the database helper: an unowned legacy catalog is readable only while
  // there is exactly one internal organization in the entire catalog, even inactive.
  // No ownership is inferred or written, and a second organization fails closed.
  const owner = await context.admin.from("organizations").select("id", { count: "exact" }).eq("kind", "internal").limit(2);
  auditRpcError(owner.error);
  if (owner.count === null) throw new SupplierAuditError("No se pudo verificar el alcance del catálogo de proveedores. Reintenta.", 503);
  const soleInternalOrganization = owner.count === 1 && owner.data?.[0]?.id === context.organizationId;
  const suppliers = await auditPages<AuditSupplier>((from, to) => context.admin.from("organizations").select("id,code,name,category,active,owning_organization_id,contact_name,contact_email,metadata,updated_at", { count: "exact" }).eq("kind", "supplier").order("id").range(from, to));
  return suppliers.filter(s => s.owning_organization_id === context.organizationId || s.owning_organization_id === null && soleInternalOrganization)
    .map(s => ({ ...s, metadata: { supplierQualityContacts: s.metadata?.supplierQualityContacts ?? null } }));
}
export async function auditEvent(context: AuditContext, id: string) {
  assertAuditDossier(context);
  const result = await context.admin.from("supplier_audit_events").select(auditFields(context)).eq("id", id).eq("organization_id", context.organizationId).maybeSingle();
  auditRpcError(result.error); if (!result.data) throw new SupplierAuditError("Expediente no disponible en tu organización.", 404);
  return result.data as unknown as SupplierAudit;
}
function auditFields(context: AuditContext) {
  return context.canOperate || mayReadSupplier(context.session,"consultar_historicos","consultar_evidencias","consultar_documentos") ? "*" : "id,organization_id,supplier_id,calendar_year,calendar_month,date_precision,planned_date,week_start,actual_date,state,criteria,audit_method,responsible_names,revision,withdrawn_at,created_at,updated_at";
}
export function assertAuditWritable(event: SupplierAudit) {
  if (event.state==="rejected") throw new SupplierAuditError("Rectifica la negativa antes de adjuntar resultados.",409);
  if (isAuditWithdrawn(event)) throw new SupplierAuditError("La auditoría está retirada de programación. Restaúrala con autorización antes de modificarla.", 409);
}
function assertAuditDossier(context: AuditContext) {
  if (!context.canOperate && !mayReadSupplier(context.session,"consultar_expedientes")) throw new SupplierAuditError("No tienes permiso para consultar el expediente de auditoría.",403);
}
export async function loadAuditWorkspace(context: AuditContext): Promise<AuditWorkspace> {
  assertAuditDossier(context);
  const events = await auditPages<SupplierAudit>((from, to) => context.admin.from("supplier_audit_events").select(auditFields(context), { count: "exact" }).eq("organization_id", context.organizationId).order("id").range(from, to));
  const ids = events.map(e => e.id), results: AuditResult[] = [], files: SupplierAuditFile[] = [];
  for (let start = 0; start < ids.length; start += 100) {
    const batch = ids.slice(start, start + 100);
    if (context.canOperate || mayReadSupplier(context.session,"consultar_historicos","consultar_documentos")) results.push(...await auditPages<AuditResult>((from, to) => context.admin.from("supplier_assessments").select("id,audit_event_id,assessment_date,evaluator_name,score,classification,observations,questionnaire,rubric_scores,findings,audit_report_file_id,action_plan_file_id", { count: "exact" }).in("audit_event_id", batch).order("id").range(from, to)));
    if (context.canOperate || mayReadSupplier(context.session,"consultar_documentos")) files.push(...await auditPages<SupplierAuditFile>((from, to) => context.admin.from("file_objects").select("id,resource_id,resource_type,original_name,uploaded_by,version,is_current,created_at,size_bytes", { count: "exact" }).in("resource_type", ["supplier_audit_report", "supplier_audit_action_plan"]).eq("workspace_id", context.organizationId).in("resource_id", batch).is("deleted_at", null).order("id").range(from, to)));
  }
  const history = !context.canOperate && !mayReadSupplier(context.session,"consultar_historicos") ? [] : await auditPages<AuditWorkspace["history"][number]>((from, to) => context.admin.from("audit_log").select(context.canOperate ? "id,resource_id,action,created_at,reason,actor_id,user_name_snapshot,previous_value,new_value" : "id,resource_id,action,created_at,reason,actor_id,user_name_snapshot", { count: "exact" }).eq("organization_id", context.organizationId).eq("resource_type", "supplier_audit_event").order("id").range(from, to));
  const contactsContract = process.env.SUPPLIER_CONTACTS_V2_ENABLED === "true"
    ? await context.supabase.rpc("iq_supplier_contacts_ready")
    : null;
  return { canOperate:context.canOperate, managementVersion:context.managementVersion, events, results, files, suppliers: await auditSuppliers(context), canManage: context.canManage, administrator: context.administrator, contactsPending: process.env.SUPPLIER_CONTACTS_V2_ENABLED === "true" && contactsContract?.data !== true, contactsV2Enabled: contactsContract?.data === true && !contactsContract.error, withdrawalVersion: context.withdrawalVersion ?? 0, history };
}
export function auditFailure(error: unknown) {
  return Response.json({ error: error instanceof Error ? error.message : "La operación de auditoría no se completó." }, { status: error instanceof SupplierAuditError ? error.status : 500 });
}
