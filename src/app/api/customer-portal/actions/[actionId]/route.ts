import {scopeA3Reader} from "@/lib/customer-portal-actions-reader";
import { readPortalA3 } from "@/lib/customer-portal-a3-detail";
import { resolveCustomerPortalActor } from "@/lib/customer-portal-server";
import { getAuthenticatedSession } from "@/lib/supabase/auth-session";

export async function GET(request: Request, {params}: {params: Promise<{actionId:string}>}) {
  const {actionId} = await params;
  const paramsQuery=new URL(request.url).searchParams;
  const actor=await scopeA3Reader(await resolveCustomerPortalActor(await getAuthenticatedSession()),paramsQuery.get("customerId"));
  return readPortalA3(actor, actionId, undefined, paramsQuery.get("pdf")==="1");
}
