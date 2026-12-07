import {scopeA3Reader} from "@/lib/customer-portal-actions-reader";
import { readPortalA3 } from "@/lib/customer-portal-a3-detail";
import { resolveCustomerPortalActor } from "@/lib/customer-portal-server";
import { getAuthenticatedSession } from "@/lib/supabase/auth-session";

export async function GET(request: Request, {params}: {params: Promise<{actionId:string;fileId:string}>}) {
  const {actionId,fileId} = await params;
  return readPortalA3(await scopeA3Reader(await resolveCustomerPortalActor(await getAuthenticatedSession()),new URL(request.url).searchParams.get("customerId")), actionId, fileId);
}
