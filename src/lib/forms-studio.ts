import { createClient } from "@/lib/supabase/client";
import { appFormCatalog, normalizeAppForms, type AppFormDefinition, type AppFormRecord } from "@/lib/form-data";

export type StructureOperation = "structure" | "dashboard" | "retire";
export type CaptureOperation = "draft" | "submit" | "discard";
export type StudioList = { forms: AppFormDefinition[]; designProcesses: string[]; processNames: Record<string,string> };
export type CaptureInput = { recordId: string; version: number; revision: string | null; values: AppFormRecord["values"] };

export const conflictNotice = "Otra sesión guardó una versión más reciente. Tus cambios siguen aquí y no se han guardado. Consulta la versión vigente antes de continuar.";

export class FormsError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
  get conflict() {
    return this.code === "PT409" || this.code === "40001";
  }
}

async function rpc(name: string, args: Record<string, unknown>) {
  const controller = new AbortController();
  const unavailable = new FormsError("NETWORK", name === "iq_forms_write"
    ? "Se perdió la conexión. No se pudo confirmar el guardado. Al reintentar se comprobará el resultado."
    : "No se pudo consultar la versión guardada. Comprueba la conexión.");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(unavailable);
      }, 12000);
    });
    const request = createClient().rpc(name, args).abortSignal(controller.signal);
    const { data, error, status } = await Promise.race([request, deadline]);
    if (error) {
      if (!status && !error.code) throw unavailable;
      throw new FormsError(error.code, error.code === "23505" ? "El código o identificador ya está registrado." : error.message);
    }
    return data;
  } catch (error) {
    throw error instanceof FormsError ? error : unavailable;
  } finally {
    clearTimeout(timer);
  }
}

export async function readForms(id?: string): Promise<StudioList> {
  return await rpc("iq_forms_read", { fid: id ?? null }) as StudioList;
}

export async function readStudioForm(id: string) {
  const result = await readForms(id);
  return result.forms.find(item => item.id === id) as (AppFormDefinition & { lastOperationId?: string }) | undefined;
}

export async function saveStudioForm(op: StructureOperation, form: AppFormDefinition, operationId: string, checkPrevious = false) {
  const { revision, name, registrationNumber, processId, status, fields, dashboard } = form;
  // Lost acknowledgement or confirmation: never resend before checking the operation.
  if (checkPrevious) {
    const current = await readStudioForm(form.id);
    if (current?.lastOperationId === operationId) return current;
    if (current?.revision !== revision) throw new FormsError("PT409", conflictNotice);
  }
  const receipt = await rpc("iq_forms_write", { op, fid: form.id, body: { revision, operationId, name, registrationNumber, processId, status, fields, dashboard } });
  const formRead = await readStudioForm(form.id);
  if (!formRead || receipt?.id !== form.id || formRead.revision !== receipt.revision || !receipt.revision || (formRead.lastOperationId && formRead.lastOperationId !== operationId)) {
    throw new FormsError("UNCONFIRMED", "No se pudo verificar la versión guardada. Consulta el registro antes de reintentar.");
  }
  return formRead;
}

export async function saveCapture(op: CaptureOperation, fid: string, body: CaptureInput, checkPrevious = false) {
  const readRecord = async () => await rpc("iq_forms_read", { fid, rid: body.recordId }) as AppFormRecord | null;
  if (checkPrevious) {
    const current = await readRecord();
    if (current && current.updatedAt !== body.revision) {
      const valuesMatch = current.values && Object.keys(current.values).length === Object.keys(body.values).length
        && Object.entries(body.values).every(([key,value]) => current.values[key] === value);
      const expectedStatus = op === "submit" ? "Registrado" : "Borrador";
      if (current.status === expectedStatus && current.version === body.version && valuesMatch) return current;
      if (current.status === "Registrado") {
        throw new FormsError("REGISTERED", "La respuesta ya está registrada. No se enviaron cambios adicionales.");
      }
      throw new FormsError("PT409", "La captura cambió. Consulta el borrador vigente antes de continuar.");
    }
  }
  const receipt = await rpc("iq_forms_write", { op, fid, body });
  const record = await readRecord();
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
