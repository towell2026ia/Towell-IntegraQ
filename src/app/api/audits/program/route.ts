import { NextResponse } from "next/server";
import { validAuditProgram, type AuditProgram } from "@/lib/audit-data";
import { loadDirectory } from "@/lib/audits/directory";
import { canPerformModuleAction } from "@/lib/module-permissions";
import { getAuthenticatedSession } from "@/lib/supabase/auth-session";
import { createClient } from "@/lib/supabase/server";

const fields = "year,revision,risks,resources";
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
const deny = () => json({ error: "Acceso denegado." }, 403);

async function context(action: "read" | "manage" | "directory") {
  const session = await getAuthenticatedSession();
  if (!session?.authUserId || !session.organizationId || session.workspaceMode !== "production" ||
      !["Administrador","Usuario interno"].includes(session.userType)) return;
  if (canPerformModuleAction(session,"audits","manage") ||
      (action === "read" && canPerformModuleAction(session,"audits","view")) ||
      (action === "directory" && canPerformModuleAction(session,"audits","create"))) return session;
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const directory = params.get("directory") === "1";
  const session = await context(directory ? "directory" : "read");
  if (!session) return deny();
  if (directory) {
    try {
      const result = await loadDirectory(session,"audits");
      return json({ users: result.users, processes: result.processes?.filter(p => p.included) });
    } catch {
      return json({ error: "No se pudieron cargar los usuarios y procesos." }, 503);
    }
  }
  const year = Number(params.get("year"));
  if (!Number.isInteger(year) || year < 2020 || year > 2200) return json({error:"Año inválido."},400);
  const db = await createClient();
  const { data, error } = await db.from("audit_program_year_details").select(fields)
    .eq("organization_id",session.organizationId).eq("year",year).maybeSingle();
  if (error) return json({error:"No se pudo consultar el programa anual."},503);
  return json(data ?? { year, revision: 0, risks: [], resources: "" });
}

export async function PUT(request: Request) {
  const session = await context("manage");
  if (!session) return deny();
  const input: AuditProgram = await request.json().catch(() => null);
  if (!validAuditProgram(input)) return json({error:"Revisa los campos del programa anual."},400);
  const { year, revision, resources } = input;
  const risks = input.risks.map(({risk, action}) => ({risk, action}));
  if (new TextEncoder().encode(JSON.stringify(risks)).length > 990000)
    return json({ error:"El contenido de la tabla excede el tamaño permitido." }, 413);
  const db = await createClient();
  const table = db.from("audit_program_year_details");
  const patch = { resources, risks, revision: revision + 1, updated_by: session.authUserId };
  const operation = revision === 0
    ? table.insert({ ...patch, organization_id: session.organizationId, year })
    : table.update(patch).eq("organization_id",session.organizationId).eq("year",year).eq("revision",revision);
  const { data, error } = await operation.select(fields).maybeSingle();
  if (error && !["23505","40001"].includes(error.code)) return json({error:"No se pudo guardar el programa anual."},503);
  if (!data || data.revision !== revision + 1 || data.year !== year)
    return json({error:"El programa cambió en otra sesión. Conserva tus cambios y consulta la versión vigente."},409);
  return json(data);
}
