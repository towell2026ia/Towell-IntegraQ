import { createClient } from "@/lib/supabase/client";
import { appFormCatalog, normalizeAppForms, type AppFormDefinition, type AppFormRecord } from "@/lib/form-data";

export type StructureOperation = "structure" | "dashboard" | "retire";
export type CaptureOperation = "draft" | "submit" | "discard";
export type StudioList = { forms: AppFormDefinition[]; designProcesses: string[]; processNames: Record<string,string> };
export type CaptureInput = { recordId: string; version: number; revision: string | null; values: AppFormRecord["values"] };

async function rpc(name: string, args: Record<string, unknown>) {
  const { data, error } = await createClient().rpc(name, args);
  if (error) throw new Error(error.code === "23505" ? "El código o identificador ya está registrado." : error.message);
  return data;
}

export async function readForms(id?: string): Promise<StudioList> {
  return await rpc("iq_forms_read", { fid: id ?? null }) as StudioList;
}

export async function saveStudioForm(op: StructureOperation, form: AppFormDefinition, operationId: string) {
  const { revision, name, registrationNumber, processId, status, fields, dashboard } = form;
  const receipt = await rpc("iq_forms_write", { op, fid: form.id, body: { revision, operationId, name, registrationNumber, processId, status, fields, dashboard } });
  const formRead = (await readForms(form.id)).forms.find(item => item.id === form.id);
  if (!formRead || receipt.id !== form.id || formRead.revision !== receipt.revision) throw new Error("No se pudo verificar la versión guardada. Consulta el registro antes de reintentar.");
  return formRead;
}

export async function saveCapture(op: CaptureOperation, fid: string, body: CaptureInput) {
  const receipt = await rpc("iq_forms_write", { op, fid, body });
  const record = await rpc("iq_forms_read", { fid, rid: body.recordId }) as AppFormRecord | null;
  if (!record || record.id !== receipt.id || record.updatedAt !== receipt.revision) throw new Error("No se pudo confirmar la lectura de la captura.");
  return record;
}

// The old shared key never recorded an organization or a verified author. Inspect counts only.
export function pendingLegacyForms(raw: string | null) {
  if (!raw) return null;
  try {
    const local: AppFormDefinition[] = JSON.parse(raw);
    const catalog = normalizeAppForms(appFormCatalog.map(form => ({ ...form, records: [] })));
    if (!Array.isArray(local)) return "El contenido local está pendiente de conciliación.";
    let definitions = 0, records = 0;
    for (const row of local) {
      const template = catalog.find(candidate => candidate.id === row.id);
      if (!template || JSON.stringify({ ...row, records: [] }) !== JSON.stringify(template)) definitions++;
      if (!Array.isArray(row.records)) return "El contenido local está pendiente de conciliación.";
      records += row.records.length;
    }
    return definitions || records ? `Pendientes de conciliación en este navegador: ${definitions} definiciones y ${records} capturas.` : null;
  } catch { return "El contenido local está pendiente de conciliación."; }
}
