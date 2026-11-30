import { NextResponse } from "next/server";

import { canPerformModuleAction } from "@/lib/module-permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedSession } from "@/lib/supabase/auth-session";
import { createClient } from "@/lib/supabase/server";
import { readMetrologyWorkspace, isMeasurementAsset, type MetrologyActor } from "@/lib/metrology-workspace-server";
import { calculateMetrologyNextDueDate, getMetrologyReportTemplate, isMetrologyDate, type CalibrationValues, type MetrologyReport, type MetrologyAttachment } from "@/lib/metrology-report-data";

export const maxDuration = 30;

async function requireActor(requireWrite = false): Promise<MetrologyActor | null> {
  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) return null;
  const admin = createAdminClient();
  const profile = await admin.from("profiles").select("user_type,status").eq("id", userData.user.id).maybeSingle();
  if (profile.error || !profile.data || profile.data.status !== "active" || !["administrator", "internal"].includes(profile.data.user_type)) return null;
  const actor = { id: userData.user.id, userType: profile.data.user_type as MetrologyActor["userType"] };
  if (!requireWrite || actor.userType === "administrator") return actor;
  const [actions, modulePermission] = await Promise.all([
    admin.from("user_module_action_permissions").select("action").eq("user_id", actor.id).eq("module_id", "calibrations").in("action", ["create", "update", "manage"]).limit(1),
    admin.from("user_module_permissions").select("can_manage").eq("user_id", actor.id).eq("module_id", "calibrations").maybeSingle(),
  ]);
  if (actions.error || modulePermission.error) return null;
  return actions.data?.length || modulePermission.data?.can_manage ? actor : null;
}

export async function GET() {
  try {
    const actor = await requireActor();
    if (!actor) return NextResponse.json({ error: "Acceso interno requerido." }, { status: 403 });
    const record = await readMetrologyWorkspace();
    if (!record) return unavailable();
    return NextResponse.json({ workspace: record.values, updatedAt: record.updated_at, storage: "supabase" });
  } catch (error) {
    console.error("No fue posible cargar el expediente de metrología.", error);
    return unavailable();
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireActor(true);
    if (!actor) return NextResponse.json({ error: "No tienes permiso para guardar verificaciones o calibraciones." }, { status: 403 });
    const session = await getAuthenticatedSession();
    const payload = await request.json().catch(() => null);
    if (!payload || typeof payload !== "object" || !("before" in payload)) return NextResponse.json({ error: "Actualiza la aplicación para guardar con protección de cambios simultáneos." }, { status: 428 });
    const { before, asset } = payload;
    const report = payload.report as MetrologyReport | undefined;
    if (!isMeasurementAsset(asset) || (before !== null && (!isMeasurementAsset(before) || before.id !== asset.id))) {
      return NextResponse.json({ error: "Revisa los datos del equipo antes de guardar." }, { status: 400 });
    }
    if (!session || !canPerformModuleAction(session, "calibrations", report ? "update" : "manage")) {
      return NextResponse.json({ error: "Tu usuario no tiene permiso para esta operación." }, { status: 403 });
    }
    const admin = createAdminClient();
    if (report) {
      if (!before || report.assetId !== asset.id || report.assetCode !== before.code || report.performedByUserId !== actor.id ||
          ![report.id, report.performedBy, report.signedAt, report.createdAt].every(value => typeof value === "string" && value.length > 0) ||
          !["accepted", "conditional", "rejected"].includes(report.result) || !report.values || typeof report.values !== "object" ||
          report.template !== getMetrologyReportTemplate(before) || report.nextDueDate !== calculateMetrologyNextDueDate(before, report.completedAt) ||
          !isMetrologyDate(report.completedAt) || !isMetrologyDate(report.nextDueDate) ||
          asset.lastCompletedAt !== report.completedAt || asset.nextDueDate !== report.nextDueDate) {
        return NextResponse.json({ error: "El informe no coincide con el equipo, las fechas o el usuario." }, { status: 400 });
      }
      if (report.signatureDataUrl && report.signatureDataUrl.length > 250_000) return NextResponse.json({ error: "La firma libre excede el tamaño permitido." }, { status: 413 });
      if (report.template === "CALIBRATION") {
        if (actor.userType !== "administrator") return NextResponse.json({ error: "Solo el administrador puede cerrar la calibración externa." }, { status: 403 });
        const calibration = report.values as CalibrationValues;
        if (calibration.confirmedOk !== true || calibration.reportDeliveryDate !== report.completedAt) return invalidCertificates();
        const files = calibration.certificates;
        if (!Array.isArray(files) || !files.length || files.length > 10 || !files.every(file => file && typeof file.id === "string")) return invalidCertificates();
        const records = await admin.from("file_objects").select("id,object_path").eq("category", before.code)
          .eq("resource_type", "metrology_calibration_certificate").eq("bucket_id", "integraq-private")
          .eq("uploaded_by", actor.id).is("deleted_at", null).in("id", files.map(file => file.id));
        if (records.error) throw records.error;
        const expectedPrefix = `${actor.id}/metrology/${safeObjectName(before.id)}/`;
        if (records.data.length !== files.length || !files.every(file => records.data.some(row =>
          row.id === file.id && row.object_path === file.storageObjectPath && row.object_path.startsWith(expectedPrefix)))) return invalidCertificates();
      }
    }
    const saved = await admin.rpc("iq_metrology_save_asset", { p_actor: actor.id, p_before: before, p_asset: asset, p_report: report ?? null });
    if (!saved.error) return NextResponse.json(saved.data);
    if (saved.error.message === "MET_CONFLICT") {
      const record = await readMetrologyWorkspace();
      return NextResponse.json({ error: "Otra sesión guardó cambios en este equipo. Revisa la versión guardada antes de reintentar.", current: record?.values.assets.find(item => item.id === asset.id) }, { status: 409 });
    }
    if (saved.error.message === "MET_DUPLICATE_CODE") return NextResponse.json({ error: "Ya existe otro equipo con ese código." }, { status: 409 });
    if (saved.error.message === "MET_INVALID") return NextResponse.json({ error: "El ajuste modifica un campo protegido. Revisa el equipo." }, { status: 400 });
    throw saved.error;
  } catch (error) {
    console.error("No fue posible guardar el expediente de metrología.", error);
    return NextResponse.json({ error: "Supabase no confirmó el guardado. Tus cambios siguen en el formulario. Vuelve a intentar." }, { status: 503 });
  }
}

function unavailable() {
  return NextResponse.json({ error: "No se pudo leer METROLOGY-WORKSPACE. Vuelve a conectar para editar." }, { status: 503 });
}

function invalidCertificates() {
  return NextResponse.json({ error: "Los certificados no corresponden al cierre de este equipo." }, { status: 400 });
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor(true);
    if (!actor) return NextResponse.json({ error: "No tienes permiso para adjuntar certificados de calibración." }, { status: 403 });
    if (actor.userType !== "administrator") {
      return NextResponse.json({ error: "Solo el administrador puede adjuntar certificados de calibración." }, { status: 403 });
    }
    const session = await getAuthenticatedSession();
    if (!session) return NextResponse.json({ error: "Inicia sesión para registrar certificados." }, { status: 403 });
    const payload = await request.json() as { assetId?: unknown; files?: unknown };
    if (typeof payload.assetId !== "string" || !Array.isArray(payload.files) || !payload.files.length || payload.files.length > 10) {
      return NextResponse.json({ error: "La solicitud de certificados no es válida." }, { status: 400 });
    }
    const record = await readMetrologyWorkspace();
    if (!record) return unavailable();
    const asset = record.values.assets.find((item) => item.id === payload.assetId && (item.activity === "calibration" || item.isReferenceStandard));
    if (!asset) return NextResponse.json({ error: "El equipo no corresponde a una calibración externa." }, { status: 400 });

    const expectedPrefix = `${actor.id}/metrology/${safeObjectName(asset.id)}/`;
    const candidates = payload.files.map((value) => normalizeCertificateCandidate(value, expectedPrefix));
    if (candidates.some((value) => !value)) return NextResponse.json({ error: "Uno o más certificados no son válidos." }, { status: 400 });
    const files = candidates as CertificateCandidate[];
    const admin = createAdminClient();
    const rows = [];
    for (const file of files) {
      const folder = file.objectPath.slice(0, file.objectPath.lastIndexOf("/"));
      const objectName = file.objectPath.slice(file.objectPath.lastIndexOf("/") + 1);
      const stored = await admin.storage.from("integraq-private").list(folder, { search: objectName, limit: 2 });
      if (stored.error || !stored.data.some((item) => item.name === objectName)) throw new Error("No fue posible validar uno de los certificados cargados.");
      rows.push({
        bucket_id: "integraq-private",
        object_path: file.objectPath,
        original_name: file.fileName,
        mime_type: file.mimeType,
        size_bytes: file.sizeBytes,
        sha256: file.sha256,
        module_id: "calibrations",
        audience: "internal",
        resource_type: "metrology_calibration_certificate",
        category: asset.code,
        uploaded_by: actor.id,
      });
    }
    const inserted = await admin.from("file_objects").upsert(rows, { onConflict: "object_path", ignoreDuplicates: true });
    if (inserted.error) throw inserted.error;
    const registered = await admin.from("file_objects").select("id,created_at,object_path,original_name,mime_type,size_bytes,sha256")
      .eq("resource_type", "metrology_calibration_certificate").eq("bucket_id", "integraq-private").eq("uploaded_by", actor.id)
      .eq("category", asset.code).is("deleted_at", null).in("object_path", files.map(file => file.objectPath));
    if (registered.error) throw registered.error;
    const attachments: MetrologyAttachment[] = [];
    for (const file of files) {
      const row = registered.data.find(item => item.object_path === file.objectPath && item.sha256 === file.sha256);
      if (!row) return invalidCertificates();
      attachments.push({ id: row.id, fileName: row.original_name, mimeType: row.mime_type, sizeBytes: row.size_bytes,
        storageBucket: "integraq-private", storageObjectPath: row.object_path, uploadedAt: row.created_at });
    }
    return NextResponse.json({ attachments });
  } catch (error) {
    console.error("No fue posible registrar los certificados de calibración.", error);
    return NextResponse.json({ error: "No fue posible registrar los certificados de calibración." }, { status: 500 });
  }
}

interface CertificateCandidate {
  objectPath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

function normalizeCertificateCandidate(value: unknown, expectedPrefix: string): CertificateCandidate | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<CertificateCandidate>;
  const validMimeTypes = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);
  if (typeof candidate.objectPath !== "string" || !candidate.objectPath.startsWith(expectedPrefix)) return null;
  if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(candidate.objectPath.slice(expectedPrefix.length))) return null;
  if (typeof candidate.fileName !== "string" || !candidate.fileName.trim() || candidate.fileName.length > 255) return null;
  if (typeof candidate.mimeType !== "string" || !validMimeTypes.has(candidate.mimeType)) return null;
  if (typeof candidate.sizeBytes !== "number" || !Number.isInteger(candidate.sizeBytes) || candidate.sizeBytes < 1 || candidate.sizeBytes > 20 * 1024 * 1024) return null;
  if (typeof candidate.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(candidate.sha256)) return null;
  return candidate as CertificateCandidate;
}

function safeObjectName(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(-140);
}
