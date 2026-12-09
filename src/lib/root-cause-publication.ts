import type { PlanProgress } from "./root2cause/plan-progress";
import type { CorrectiveAction } from "@/lib/types";

export interface PublishedCorrectiveAction {
  id: string;
  folio: string;
  title: string;
  status: string;
  progress: number | null;
  planProgress: PlanProgress;
  dueDate: string;
}

async function responseBody<T>(response: Response): Promise<T> {
  const body = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(body.error || "No fue posible completar la operación.");
  return body;
}

export async function loadPublishedCorrectiveActions(companyId?:string): Promise<PublishedCorrectiveAction[]> {
  const response = await fetch("/api/root2cause/published-actions"+(companyId?"?customerId="+encodeURIComponent(companyId):""), { cache: "no-store" });
  if(response.status===401||response.status===403)throw new Error("Sin autorización para consultar estos análisis.");
  const body = await responseBody<{ actions: PublishedCorrectiveAction[] }>(response);
  return body.actions;
}

export async function publishCorrectiveAction(action: CorrectiveAction, portalEvidenceIds: string[] = []): Promise<void> {
  const response = await fetch("/api/root2cause/published-actions", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, publish: true, portalEvidenceIds }),
  });
  const result=await responseBody<{ ok: true; portalVisible?:boolean }>(response);
  if(!result.portalVisible)throw new Error("No se confirmó la publicación.");
}

export async function saveCorrectiveAction(action: CorrectiveAction): Promise<{ folio?: string; title?: string }> {
  const response = await fetch("/api/root2cause/published-actions", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, publish: false }),
  });
  return responseBody<{ ok: true; folio?: string; title?: string }>(response);
}

export async function unpublishCorrectiveAction(id: string): Promise<void> {
  const response = await fetch("/api/root2cause/published-actions", {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }),
  });
  await responseBody<{ ok: true }>(response);
}

export async function softDeleteStoredCorrectiveAction(id: string, reason: string): Promise<boolean> {
  const response = await fetch("/api/root2cause/published-actions", {
    method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, reason }),
  });
  if (response.status === 404) throw new Error("El análisis no existe o no pertenece a tu organización.");
  await responseBody<{ ok: true }>(response);
  return true;
}

export interface RetiredDemoCorrectiveAction {
  id: string;
  folio: string;
  deletedAt: string;
  deletedBy: string;
  reason: string;
}

export async function loadRetiredDemoCorrectiveActions(): Promise<RetiredDemoCorrectiveAction[]> {
  const response = await fetch("/api/root2cause/demo-retirements", { cache: "no-store" });
  const body = await responseBody<{ retirements: RetiredDemoCorrectiveAction[] }>(response);
  return body.retirements;
}

export async function softDeleteDemoCorrectiveAction(id: string, reason: string): Promise<RetiredDemoCorrectiveAction> {
  const response = await fetch("/api/root2cause/demo-retirements", {
    method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, reason }),
  });
  const body = await responseBody<{ retirement: RetiredDemoCorrectiveAction }>(response);
  return body.retirement;
}
