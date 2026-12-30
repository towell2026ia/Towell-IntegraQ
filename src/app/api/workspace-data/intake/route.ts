import { NextResponse } from "next/server";
import {
  auditTeam,
  auditTeamFormat,
  auditTypeForEntry,
  isCurrentAuditType,
  withAuditTeam,
  validateTeam,
  normalizeAuditRules,
  validateAuditDraft,
  type AuditDraft,
} from "@/lib/audit-data";
import { loadDirectory, resolveLegacyAuditTeam } from "@/lib/audits/directory";
import { canPerformModuleAction } from "@/lib/module-permissions";
import { isAdministrator } from "@/lib/session-data";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedSession } from "@/lib/supabase/auth-session";

const fields = "id,code,payload,revision,updated_at";
const denied = () =>
  NextResponse.json({ error: "Acceso denegado." }, { status: 403 });
const invalid = () =>
  NextResponse.json(
    { error: "Revisa los datos de la captura." },
    { status: 400 },
  );

async function context(request: Request) {
  const moduleId = new URL(request.url).searchParams.get("module");
  if (moduleId !== "audits" && moduleId !== "continuous-improvement") return;
  const session = await getAuthenticatedSession();
  if (
    !session?.authUserId ||
    !session.organizationId ||
    session.workspaceMode !== "production" ||
    !["Administrador", "Usuario interno"].includes(session.userType)
  )
    return;
  if (
    !canPerformModuleAction(session, moduleId, "create") &&
    !(
      moduleId === "audits" &&
      canPerformModuleAction(session, moduleId, "manage")
    )
  )
    return;
  return { moduleId, session, org: session.organizationId };
}

function visibleImprovement(row: unknown) {
  if (!row || typeof row !== "object" || !("payload" in row) ||
      !row.payload || typeof row.payload !== "object" || !("sponsor" in row.payload))
    return row;
  const payload: Record<string, unknown> = { ...row.payload };
  delete payload.sponsor;
  return { ...row, payload };
}

export async function GET(request: Request) {
  const ctx = await context(request);
  if (!ctx) return denied();
  const query = createAdminClient()
    .from("iq_module_intake")
    .select(ctx.moduleId === "audits" ? "id,code,payload,revision,updated_at,registered_at" : fields)
    .eq("organization_id", ctx.org)
    .eq("module", ctx.moduleId)
    .is("deleted_at", null);
  const visible = ctx.moduleId === "audits" && isAdministrator(ctx.session)
    ? query.or(`actor_id.eq.${ctx.session.authUserId},code.not.is.null`)
    : query.eq("actor_id", ctx.session.authUserId);
  const { data, error } = await visible.order("updated_at", { ascending: false });
  return error
    ? NextResponse.json(
        { error: "No se pudieron consultar las capturas." },
        { status: 503 },
      )
    : NextResponse.json(ctx.moduleId === "continuous-improvement" ? data.map(visibleImprovement) : data, {
        headers: { "Cache-Control": "private, no-store" },
      });
}

export async function POST(request: Request) {
  const ctx = await context(request);
  if (!ctx) return denied();
  const { moduleId, session, org } = ctx;
  const { id, command, revision, payload } =
    (await request.json().catch(() => null)) ?? {};
  const registeredAudit = command === "update" || command === "retire";
  const removing = command === "delete" || command === "retire";
  const confirming = command === "register" || command === "update";
  if (registeredAudit && (moduleId !== "audits" || !isAdministrator(session))) return denied();
  if (
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id) ||
    !Number.isInteger(revision) ||
    revision < 0 ||
    (registeredAudit ? revision === 0 : !["save", "register", "delete"].includes(command)) ||
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload)
  )
    return invalid();
  if (removing && !isAdministrator(session)) return denied();
  let legacySelection: Pick<AuditDraft, "responsibleUserId" | "participantIds"> | undefined;
  if (!removing) {
    const processes =
      moduleId === "audits" ? payload.processIds : [payload.processId];
    if (
      !Array.isArray(processes) ||
      (session.userType !== "Administrador" &&
        processes.some((p) => p && !session.assignedProcessIds.includes(p)))
    )
      return denied();
    if (moduleId === "audits") {
      try {
        const current = normalizeAuditRules(payload as AuditDraft);
        if (!registeredAudit) current.auditType = auditTypeForEntry(current.auditType);
        // Al guardar un borrador anterior se permite conservar su tipo retirado.
        if (command === "save" && current.auditType && !isCurrentAuditType(current.auditType) &&
            !(revision > 0 && (current.auditType === "standard" || current.auditType === "other_external"))) {
          return invalid();
        }
        if (!Array.isArray(current.participantIds) || !Array.isArray(current.participantNames) ||
            !Array.isArray(current.standards) || !Array.isArray(current.attachments) ||
            new Set(processes).size !== processes.length || processes.some(p => typeof p !== "string" || !p)) return invalid();
        const format = auditTeamFormat(current);
        if (format === "invalid") return invalid();
        const { users, processes: directory } = await loadDirectory(session,"audits");
        if (!users || !directory || processes.some(id => !directory.some(p => p.id === id))) return denied();
        // Bind the snapshots to the actual profile, never to a name or a declared email.
        const resolved = format === "legacy" ? await resolveLegacyAuditTeam(current, org, users) : current;
        if (!resolved) return denied();
        const team = auditTeam(resolved);
        const errors = validateTeam(resolved, confirming, users);
        const message = Object.values(errors)[0];
        if (message) return NextResponse.json({error: message}, {status:400});
        const snapshot = (p: typeof team.responsible) => ({
          mode: p.mode, userId: p.userId, name: p.name, position: p.position,
          ...(p.unresolvedId !== undefined ? { unresolvedId: p.unresolvedId } : {}),
          role: p.role, organization: p.organization, email: p.email,
        });
        const draft = withAuditTeam(current,snapshot(team.responsible),team.participants.map(snapshot));
        if (confirming && Object.keys(validateAuditDraft(draft,true,registeredAudit)).length) return invalid();
        if (format === "legacy" && command === "save") {
          legacySelection = { responsibleUserId: current.responsibleUserId, participantIds: current.participantIds };
        }
        Object.assign(payload, draft);
        // El folio, la revisión y la identidad pertenecen a la fila, no al formulario.
        for (const key of ["id", "code", "status", "seriesId", "createdAt", "createdBy", "updatedAt",
          "deletedAt", "revision", "actor_id", "organization_id", "registered_at", "deleted_at", "updated_at"]) {
          delete payload[key];
        }
      } catch {
        return invalid();
      }
    } else if (command === "register") {
      const required = [
        "title",
        "processId",
        "problem",
        "objective",
        "startDate",
        "targetDate",
      ];
      if (payload.mode === "project")
        required.push(
          "leader",
          "customer",
          "scope",
          "metric",
          "baseline",
          "target",
        );
      if (
        !["idea", "project"].includes(payload.mode) ||
        required.some(
          (key) => typeof payload[key] !== "string" || !payload[key].trim(),
        ) ||
        !Number.isFinite(Date.parse(payload.startDate)) ||
        !Number.isFinite(Date.parse(payload.targetDate)) ||
        payload.targetDate < payload.startDate ||
        payload.estimatedInvestment < 0 ||
        payload.estimatedSavings < 0
      )
        return invalid();
    }
  }
  const db = createAdminClient();
  if (moduleId === "continuous-improvement" && command !== "delete") {
    // The RPC replaces the entire JSON payload. Only the saved row may supply
    // historical metadata. The RPC still checks the revision under its lock.
    delete payload.sponsor;
    if (revision > 0) {
      const { data: previous, error: readError } = await db
        .from("iq_module_intake")
        .select("payload")
        .eq("id", id)
        .eq("organization_id", org)
        .eq("actor_id", session.authUserId)
        .eq("module", moduleId)
        .is("deleted_at", null)
        .single();
      if (readError || !previous)
        return NextResponse.json(
          { error: "No se pudo verificar la captura anterior. Intenta de nuevo." },
          { status: 409 },
        );
      if (Object.hasOwn(previous.payload, "sponsor"))
        payload.sponsor = previous.payload.sponsor;
    }
  }
  const args = {
    p_org: org, p_actor: session.authUserId, p_id: id, p_command: command,
    p_revision: revision, p_payload: command === "retire" ? {} : payload,
  };
  const { data, error } = await (registeredAudit
    ? db.rpc("iq_admin_registered_audit", args)
    : db.rpc("iq_save_intake", { ...args, p_module: moduleId })
  ).single();
  if (registeredAudit && error?.code === "42501") return denied();
  if (moduleId === "audits" && error?.message?.includes("AUDIT_PROCESS_UNAVAILABLE"))
    return NextResponse.json({error:"Un proceso dejó de estar disponible. Revisa la selección."}, {status:409});
  if (error || !data || (!removing && typeof data === "object" && "deleted_at" in data && data.deleted_at))
    return NextResponse.json(
      { error: "No se pudo guardar. Revisa si la captura ya cambió." },
      { status: 409 },
    );
  // A still-open old editor reuses the saved response on its next edit.
  // Keep its selector keys in that response only. The database uses canonical IDs.
  if (legacySelection && typeof data === "object" && "payload" in data && data.payload && typeof data.payload === "object") {
    const previous: Record<string, unknown> = { ...data.payload, ...legacySelection };
    delete previous.responsible;
    delete previous.participants;
    return NextResponse.json({ ...data, payload: previous });
  }
  return NextResponse.json(moduleId === "continuous-improvement" ? visibleImprovement(data) : data);
}
