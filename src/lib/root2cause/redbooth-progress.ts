import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  confirmedTaskUrl,
  ROOT2CAUSE_REDBOOTH_TARGET as target,
} from "./redbooth-target";
import { redboothOperations, subtaskAssignment } from "./redbooth-operations";
import type { LinkedEntity } from "./redbooth-ledger";
import { unlinkedProgress, type PlanProgress } from "./plan-progress";

type Receipt = {
  correlation: string;
  task: LinkedEntity & { verifiedProgress?: number; verifiedAt?: string; progressUnavailable?: boolean };
  updated_at: string;
};
const destination = ":" + target.projectId + ":" + target.listId;

// Older confirmations stored the reading time in updated_at. Preserve that time
// explicitly before recording a failed refresh on the same receipt.
export function receiptProgress(receipt?: Receipt): PlanProgress {
  if (!receipt) return unlinkedProgress;
  const task = receipt.task;
  const value = typeof task.verifiedProgress === "number" && Number.isFinite(task.verifiedProgress)
    && task.verifiedProgress >= 0 && task.verifiedProgress <= 100 ? task.verifiedProgress : null;
  return {
    linked: true, value, verifiedAt: value === null ? null : task.verifiedAt ?? receipt.updated_at,
    unavailable: task.progressUnavailable === true,
  };
}

// Read only the parents of cases already authorized by the calling endpoint.
export async function readPlanProgress(org: string, ids: string[]) {
  const result = new Map<string, PlanProgress>();
  const db = createAdminClient();
  for (let start = 0; start < ids.length; start += 100) {
    const page = ids.slice(start, start + 100);
    const { data, error } = await db.from("root2cause_redbooth_reservations")
      .select("correlation,task,updated_at").eq("state", "done")
      .in("correlation", page.map(id => org + ":" + id + ":principal" + destination));
    if (error) throw new Error("No se pudo consultar el avance confirmado.");
    for (const row of data ?? []) {
      if (row.task?.projectId !== target.projectId || row.task.listId !== target.listId ||
          !Number.isSafeInteger(row.task.id) || row.task.id <= 0) throw new Error("Vínculo no verificable.");
      result.set(row.correlation.split(":")[1], receiptProgress(row));
    }
  }
  return result;
}

// The attachment receipt is committed last, only after the parent and children were read back.
// Subsequent local edits or PDF versions never reopen this initial delivery.
export function readDelivery(rows: Receipt[]) {
  const valid = rows.filter(
    (r) =>
      r.task?.projectId === target.projectId &&
      r.task.listId === target.listId &&
      Number.isSafeInteger(r.task.id) &&
      r.task.id > 0 &&
      r.correlation.endsWith(destination),
  );
  const item = (r: Receipt) => r.correlation.split(":")[2];
  const parent = valid.find((r) => item(r) === "principal");
  if (!parent) return;
  const id = parent.task.id;
  const url = confirmedTaskUrl(String(id), parent.task.url);
  const related = valid.filter((r) => r.task.parentId === id);
  const delivered = related.some(
    (r) =>
      /^attachment-[a-f0-9]{64}$/.test(item(r)) &&
      related.some(
        (f) =>
          item(f) === "pdf-" + item(r).slice(11) && f.task.id === r.task.id,
      ),
  );
  const children = related.filter((r) =>
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(item(r)),
  );
  if (!url || !delivered || !children.length) return;
  const ids = children.map((r) => r.task.id);
  if (new Set(ids).size !== ids.length)
    throw new Error("Hay vínculos de subtareas ambiguos.");
  const progress = receiptProgress(parent).value;
  const unverified=children.filter(child=>!child.task.assignmentVerified &&
    !related.some(r=>item(r)==="assignment-"+item(child) && r.task.id===child.task.id && r.task.assignmentVerified))
    .map(child=>({planId:item(child),task:child.task}));
  return { parent, ids, url, progress, unverified };
}
function percentage(closed: number, total: number) {
  return Math.round((closed * 10000) / total) / 100;
}

export function verifiedPercentage(
  ids: number[],
  parent: number,
  subtasks: Record<string, unknown>[],
) {
  const linked = subtasks.filter(
    (row) => Number(row.task_id) === parent && ids.includes(Number(row.id)),
  );
  if (
    !ids.length ||
    linked.length !== ids.length ||
    new Set(linked.map((row) => Number(row.id))).size !== ids.length ||
    linked.some((row) => typeof row.resolved !== "boolean")
  )
    throw new Error("Lectura incompleta de subtareas.");
  return percentage(linked.filter((row) => row.resolved).length, ids.length);
}

// Call only after checking the user's scope on the dossier.
export async function delivery(org: string, action: string) {
  const db = createAdminClient();
  const { data, error } = await db
    .from("root2cause_redbooth_reservations")
    .select("correlation,task,updated_at")
    .like("correlation", org + ":" + action + ":%" + destination)
    .eq("state", "done");
  if (error) throw new Error("No fue posible recuperar la vinculación.");
  return readDelivery(data ?? []);
}

export async function includeDeliveries(
  org: string,
  rows: Record<string, unknown>[],
) {
  const cases = rows.filter((r) =>
    Array.isArray(r.corrective_action_a3)
      ? r.corrective_action_a3.length
      : r.corrective_action_a3,
  );
  if (!cases.length) return;
  const readings = await readPlanProgress(org, cases.map(row => String(row.id)));
  for (let start = 0; start < cases.length; start += 50) {
    await Promise.all(cases.slice(start, start + 50).map(async row => {
      const id = String(row.id);
      const reading = readings.get(id) ?? unlinkedProgress;
      row.planProgress = reading;
      row.progress = reading.value;
      if (reading.linked) row.redboothUrl = (await delivery(org, id))?.url;
    }));
  }
}

export async function refreshProgress(
  link: NonNullable<Awaited<ReturnType<typeof delivery>>>,
  access: string | (() => Promise<string>),
) {
  const { parent, ids, url } = link;
  const id = parent.task.id;
  const db = createAdminClient();
  let rows: Record<string, unknown>[];
  let progress: number;
  try {
    const remote = redboothOperations(typeof access === "string" ? access : await access());
    await remote.task(id);
    rows = await remote.list("subtasks", {task_id:id});
    progress = verifiedPercentage(ids,id,rows);
  } catch (error) {
    if (!parent.task.progressUnavailable) {
      const last = receiptProgress(parent);
      const saved = await db.from("root2cause_redbooth_reservations")
        .update({task:{...parent.task, verifiedAt:last.verifiedAt ?? undefined, progressUnavailable:true},
          updated_at:new Date().toISOString()})
        .eq("correlation",parent.correlation).eq("state","done").eq("updated_at",parent.updated_at);
      if (saved.error) throw new Error("No se pudo conservar el estado de la consulta.");
    }
    throw error;
  }
  const pending=link.unverified.some(({task})=>{
    const found=rows.find(r=>Number(r.id)===task.id && Number(r.task_id)===id);
    if(!found || found.resolved!==false)return false;
    const values=subtaskAssignment(found);
    return !values.owners.length || !values.date;
  });
  const linkedRows=rows.filter(r=>ids.includes(Number(r.id)) && Number(r.task_id)===id).map(subtaskAssignment);
  const missingOwners=linkedRows.filter(r=>!r.owners.length).length;
  const missingDates=linkedRows.filter(r=>!r.date).length;
  const limitation=missingOwners || missingDates ? "Redbooth no confirmó "+[
    missingOwners && "responsable en "+missingOwners,missingDates && "fecha en "+missingDates
  ].filter(Boolean).join(" y ")+" de "+ids.length+" subtareas." : undefined;
  const verifiedAt = new Date().toISOString();
  const { error, data } = await db
    .from("root2cause_redbooth_reservations")
    .update({
      task: { ...parent.task, verifiedProgress: progress, verifiedAt, progressUnavailable:false },
      updated_at: verifiedAt,
    })
    .eq("correlation", parent.correlation)
    .eq("state", "done")
    .eq("updated_at", parent.updated_at)
    .select("task")
    .maybeSingle();
  if (error) throw new Error("No se pudo conservar el avance.");
  if (!data) {
    const [org, action] = parent.correlation.split(":");
    const latest = await delivery(org, action);
    if (!latest) throw new Error("Consulta de vínculo incompleta.");
    return { url: latest.url, progress: latest.progress, planProgress: receiptProgress(latest.parent), limitation, pending };
  }
  return { url, progress, planProgress: receiptProgress({...parent, task:data.task, updated_at:verifiedAt}), limitation, pending };
}
