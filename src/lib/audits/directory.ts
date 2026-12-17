import type { ActiveSession } from "@/lib/session-data";
import { canAccessProcess } from "@/lib/session-data";
import { createAdminClient } from "@/lib/supabase/admin";
import { auditPerson, withAuditTeam, type AuditAccount, type AuditDraft, type AuditPerson } from "@/lib/audit-data";
import { processScope, type ProcessEntry, type OrganizationPosition, type ProcessRelationship } from "@/lib/organization-data";
import { processCatalog } from "@/lib/configuration-data";

// These five values were controls in the old form, never login identities.
const legacyGroups = new Set(["team-quality", "team-production", "team-hr", "team-maintenance", "team-safety"]);

export async function resolveLegacyAuditTeam(draft: AuditDraft, org: string, users: AuditAccount[]) {
  const db = createAdminClient();
  const keys = [...new Set([draft.responsibleUserId, ...draft.participantIds])]
    .filter(id => id && !legacyGroups.has(id));
  const matches = new Map<string, Set<string>>();
  // Exact references only. No directory search by name. Check ownership before
  // using any match, and never return identifiers from the lookup to the client.
  for (const column of ["external_id", "id"] as const) {
    const ids = column === "id" ? keys.filter(id =>
      /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) : keys;
    for (let i = 0; i < ids.length; i += 50) {
      const { data, error } = await db.from("profiles").select("id,external_id,organization_id")
        .in(column, ids.slice(i, i + 50));
      if (error || !data) throw Error("No se pudieron verificar las asignaciones.");
      for (const profile of data) {
        if (profile.organization_id !== org) return null;
        // PostgreSQL normalizes UUIDs to lowercase but external IDs are case-sensitive.
        const references = column === "id" ? ids.filter(id => id.toLowerCase() === profile.id) : [profile.external_id];
        for (const key of references) {
          const set = matches.get(key) ?? new Set<string>();
          set.add(profile.id);
          matches.set(key, set);
        }
      }
    }
  }
  function person(id: string, name: string, participant: boolean): AuditPerson {
    const candidates = matches.get(id);
    const account = candidates?.size === 1 ? users.find(user => candidates.has(user.id)) : undefined;
    if (account && (!participant || name.trim())) return auditPerson(account);
    if (participant && !candidates && name.trim()) return { ...auditPerson(), mode: "manual", name };
    if (!participant && !id && !name) return auditPerson();
    return { ...auditPerson(), name, unresolvedId: id };
  }
  return withAuditTeam(draft, person(draft.responsibleUserId, draft.responsibleName, false),
    draft.participantIds.map((id, index) => person(id, draft.participantNames[index], true)));
}

// Callers authorize a specific view before loading any directory. Only the
// audit editor receives account IDs. Organization views need names, not logins.
export async function loadDirectory(session: ActiveSession, view: "audits" | "processes" | "organization", showChart = true) {
  const org = session.organizationId;
  if (!org || !session.authUserId || session.workspaceMode !== "production" ||
      !["Administrador", "Usuario interno"].includes(session.userType)) throw Error("Acceso interno requerido.");
  const db = createAdminClient();
  const [processes, profiles, positions, company, areas] = await Promise.all([
    db.from("processes")
      .select("id,name,level,parent_id,source_label,representation,scope,validation_status,active,include_in_audit_program,process_owner_user_id,area_id")
      .eq("organization_id", org).order("id"),
    db.from("profiles").select("id,full_name,position_id").eq("organization_id", org)
      .eq("status","active").eq("workspace_mode","production").in("user_type",["administrator","internal"]).order("full_name"),
    db.from("positions").select("id,name,level,parent_id,branch").eq("organization_id", org).eq("active",true).order("id"),
    db.from("organizations").select("name").eq("id",org).single(),
    view === "processes" ? db.from("areas").select("id,name").eq("organization_id",org) : null,
  ]);
  if (processes.error || profiles.error || positions.error || company.error || areas?.error) throw Error("Directorio no disponible.");
  const jobs = new Map<string,string>(positions.data.map(p => [p.id,p.name]));
  const users: AuditAccount[] = profiles.data.filter(p => p.full_name?.trim()).map(p => ({
    id: p.id, name: p.full_name, position: jobs.get(p.position_id) ?? "", organization: company.data.name,
  }));
  const allowed = processes.data.filter(p => canAccessProcess(session, p.id));
  const options = allowed.map(p => ({ id: String(p.id), name: String(p.name), level: p.level, parentId: p.parent_id ?? undefined,
    included: Boolean(p.active && p.include_in_audit_program) }));
  if (view === "audits") return { processes: options, users };

  const links = showChart && jobs.size
    ? await db.from("position_process_permissions").select("position_id,process_id,relationship").in("position_id",[...jobs.keys()])
    : { data: [], error: null };
  if (links.error) throw Error("Puestos no disponibles.");
  const named = new Map(processes.data.map(p => [p.id, p.name]));
  const chart: OrganizationPosition[] = (showChart ? positions.data : []).map(p => ({
    id: p.id, name: p.name, parentId: p.parent_id ?? undefined, level: p.level, branch: p.branch,
    holders: profiles.data.filter(person => person.position_id === p.id).map(person => person.full_name?.trim() || "Titular sin nombre"),
    processLinks: links.data.filter(l => l.position_id === p.id && named.has(l.process_id) &&
      (view === "organization" || canAccessProcess(session,l.process_id))).map(l => ({
        processId: l.process_id, processName: named.get(l.process_id), relationship: l.relationship as ProcessRelationship,
      })),
  }));
  if (view === "organization") return { positions: chart };

  const entries: ProcessEntry[] = allowed.filter(p => p.active).map(p => {
    const display = processCatalog.find(item => item.id === p.id);
    const owners = chart.filter(job => job.processLinks.some(l => l.processId === p.id && l.relationship === "owner"));
    const linked = profiles.data.filter(person => owners.some(job => job.id === person.position_id));
    const direct = users.find(user => user.id === p.process_owner_user_id);
    return {
      id: p.id, name: p.name, level: p.level, parentId: p.parent_id ?? undefined,
      sourceLabel: p.source_label || display?.sourceLabel || p.name,
      representation: p.representation || display?.representation || "Por definir",
      area: areas?.data?.find(a => a.id === p.area_id)?.name,
      owner: linked.map(person => person.full_name).filter(Boolean).join(" · ") || (owners.length ? "Vacante" : direct?.name),
      status: p.validation_status === "approved" ? "Aprobado" : p.validation_status === "validated" ? "Validado" : "Borrador",
      scope: processScope(p.scope), included: p.include_in_audit_program,
    };
  });
  const required = new Set(chart.filter(p => p.processLinks.length).map(p => p.id));
  for (const id of required) {
    const parent = chart.find(p => p.id === id)?.parentId;
    if (parent) required.add(parent);
  }
  return { processes: entries, positions: chart.filter(p => required.has(p.id)) };
}
