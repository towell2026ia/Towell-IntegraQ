import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  confirmedTaskUrl,
  ROOT2CAUSE_REDBOOTH_TARGET as target,
} from "./redbooth-target";
import { redboothOperations, subtaskAssignment } from "./redbooth-operations";
import type { LinkedEntity } from "./redbooth-ledger";

type Receipt = {
  correlation: string;
  task: LinkedEntity & { verifiedProgress?: number };
  updated_at: string;
};
const destination = ":" + target.projectId + ":" + target.listId;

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
  const progress =
    parent.task.verifiedProgress ??
    percentage(
      children.filter((r) => r.task.status === "resuelta").length,
      ids.length,
    );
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
  const db = createAdminClient();
  for (let i = 0; i < cases.length; i += 50) {
    const page = cases.slice(i, i + 50);
    const { data, error } = await db
      .from("root2cause_redbooth_reservations")
      .select("correlation")
      .in(
        "correlation",
        page.map((r) => org + ":" + r.id + ":principal" + destination),
      )
      .eq("state", "done");
    if (error) throw new Error("Consulta de vínculos incompleta.");
    const ids = new Set(data.map((r) => r.correlation.split(":")[1]));
    await Promise.all(
      page.map(async (row) => {
        const link = ids.has(row.id)
          ? await delivery(org, String(row.id))
          : undefined;
        row.progress = link?.progress ?? 0;
        row.redboothUrl = link?.url;
      }),
    );
  }
}

export async function refreshProgress(
  link: NonNullable<Awaited<ReturnType<typeof delivery>>>,
  access: string,
) {
  const remote = redboothOperations(access);
  const { parent, ids, url } = link;
  const id = parent.task.id;
  await remote.task(id);
  const rows=await remote.list("subtasks",{task_id:id});
  const progress=verifiedPercentage(ids,id,rows);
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
  const db = createAdminClient();
  const { error, data } = await db
    .from("root2cause_redbooth_reservations")
    .update({
      task: { ...parent.task, verifiedProgress: progress },
      updated_at: new Date().toISOString(),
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
    return { url: latest.url, progress: latest.progress, limitation, pending };
  }
  return { url, progress, limitation, pending };
}
