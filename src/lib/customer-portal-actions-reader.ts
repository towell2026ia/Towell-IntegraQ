import { readPlanProgress } from "./root2cause/redbooth-progress";
import { unlinkedProgress } from "./root2cause/plan-progress";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { PortalReader } from "@/lib/customer-portal-link-server";

export type A3Reader = PortalReader | {kind:"preview";workspaceId:string;companyId:string};
export async function scopeA3Reader(actor:PortalReader, company?:string|null):Promise<A3Reader>{
  if(!company) return actor;
  if(actor?.kind==="customer") return actor.companyId===company ? actor : null;
  if(actor?.kind!=="administrator" || !/^[a-f0-9-]{36}$/i.test(company))return null;
  const result=await createAdminClient().from("organizations").select("id")
    .eq("id",company).eq("kind","customer").eq("active",true).eq("owning_organization_id",actor.workspaceId).maybeSingle();
  if(result.error || result.data?.id!==company)return null;
  return {kind:"preview",workspaceId:actor.workspaceId,companyId:company};
}

export async function publishedActions(actor: A3Reader) {
  if ((actor?.kind !== "customer" && actor?.kind !== "preview") || !actor.companyId) return Response.json({error:"Acceso de cliente no autorizado."},{status:403});
  const admin = createAdminClient();
  const result = await admin.from("corrective_actions")
    .select("id,folio,title,source,status,due_date,external_organization_id,portal_visible,deleted_at")
    .eq("source", "customer")
    .eq("organization_id", actor.workspaceId)
    .eq("external_organization_id", actor.companyId)
    .eq("portal_visible", true)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (result.error) return NextResponse.json({ error: "No fue posible consultar las acciones autorizadas." }, { status: 500 });
  const visible = (result.data ?? [])
    .filter(row => row.source === "customer" && row.portal_visible === true && !row.deleted_at &&
      row.external_organization_id === actor.companyId);
  const readings = await readPlanProgress(actor.workspaceId,visible.map(row => row.id));
  return NextResponse.json({ actions: visible.map(row => {
    const planProgress = readings.get(row.id) ?? unlinkedProgress;
    return {
      id: row.id, folio: row.folio, title: row.title,
      status: row.status, progress: planProgress.value, planProgress, dueDate: row.due_date,
    };
  }) }, {headers: {"Cache-Control":"private, no-store"}});
}
