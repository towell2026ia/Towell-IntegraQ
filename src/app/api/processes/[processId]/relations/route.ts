import { NextResponse } from "next/server";

import { getProcessRelations, ProcessRelationError } from "@/lib/relations/process-relations";
import { SupabaseProcessRelationsRepository } from "@/lib/relations/supabase-process-relations";
import { canAccessProcess, isAdministrator } from "@/lib/session-data";
import { canPerformModuleAction } from "@/lib/module-permissions";
import { getAuthenticatedSession } from "@/lib/supabase/auth-session";
import { createClient } from "@/lib/supabase/server";

export async function GET(_request: Request, { params }: { params: Promise<{ processId: string }> }) {
  const session = await getAuthenticatedSession();
  if (!session) return NextResponse.json({ error: "Inicia sesión para consultar las relaciones del proceso." }, { status: 401 });
  const { processId } = await params;
  if (!canAccessProcess(session, processId)) return NextResponse.json({ error: "No tienes acceso al proceso solicitado." }, { status: 403 });
  try {
    const relations = await getProcessRelations(processId, new SupabaseProcessRelationsRepository(await createClient()));
    return NextResponse.json({ relations });
  } catch (error) {
    if (error instanceof ProcessRelationError) return NextResponse.json({ error: error.message }, { status: error.code === "PROCESS_NOT_FOUND" ? 404 : 409 });
    console.error("No fue posible consultar las relaciones del proceso.", error);
    return NextResponse.json({ error: "No fue posible consultar las relaciones del proceso." }, { status: 500 });
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ processId: string }> }) {
  const user = await getAuthenticatedSession();
  if (!user?.organizationId || !user.authUserId || user.workspaceMode !== "production" ||
      !isAdministrator(user) || !canPerformModuleAction(user, "processes", "manage"))
    return NextResponse.json({ error: "Acceso denegado." }, { status: 403 });
  const { processId } = await params;
  const body = await request.json().catch(() => null);
  if (typeof body?.included !== "boolean") return NextResponse.json({ error: "Selección inválida." }, { status: 400 });
  const db = await createClient();
  const { data, error } = await db.from("processes").update({ include_in_audit_program: body.included })
    .eq("organization_id",user.organizationId).eq("id",processId).eq("active",true)
    .select("id,include_in_audit_program").single();
  if (error || !data || data.include_in_audit_program !== body.included)
    return NextResponse.json({ error: "No se pudo confirmar el cambio." }, { status: 409 });
  return NextResponse.json({ id: data.id, included: data.include_in_audit_program });
}

