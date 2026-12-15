import type { AppFormField, AppFormValue } from "./form-data";

export type GuestAccess = { generation: string; key: string; id: string; proof: string };
export type GuestValues = Record<string,AppFormValue>;
export type GuestForm = {
  id: string; code: string; version: number; name: string; fields: AppFormField[];
  values: GuestValues; revision: string | null; operation: string | null; ticket: string;
};
type Receipt = { id: string; number: string; operation: string; version: number };
type Snapshot = GuestForm | Receipt;
export type GuestWrite = {
  op: "submit" | "draft"; operation: string; revision: string | null;
  version: number; ticket: string; values: GuestValues;
};

const messages: Record<string,string> = {
  access:"Este enlace no es válido o dejó de estar habilitado.",
  invalid:"Revisa los campos, las fechas y las opciones de esta versión.",
  retired:"Esta versión fue retirada. Los datos guardados se conservan, pero ya no se puede registrar la respuesta.",
  conflict:"Otra sesión modificó el borrador. Tus cambios siguen aquí. Revisa el enlace de recuperación antes de continuar.",
  registered:"Esta respuesta ya está registrada y no se puede editar.",
  limit:"Se alcanzó el límite de solicitudes. Espera un minuto antes de volver a intentar.",
  size:"La captura es demasiado extensa. Reduce el texto antes de continuar.",
  network:"No se pudo confirmar la operación. Comprueba la conexión y vuelve a intentar.",
};
export class GuestError extends Error {
  constructor(readonly code: string) { super(messages[code] ?? messages.network); }
}

export function parseGuestLink(hash: string) {
  const [generation,key,id,proof,...extra] = hash.slice(1).split(".");
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
  const hex = /^[a-f0-9]{64}$/;
  if (!uuid.test(generation) || !hex.test(key) || extra.length ||
    (id !== undefined && (!uuid.test(id) || !hex.test(proof)))) throw new GuestError("access");
  return { generation,key,id,proof };
}
export function guestUrl(access: Pick<GuestAccess,"generation"|"key"> & Partial<GuestAccess>) {
  const {generation,key,id,proof}=access;
  return location.origin + "/formularios/captura#" + [generation,key,...(id && proof ? [id,proof] : [])].join(".");
}

async function request(access: GuestAccess, input: GuestWrite | {op:"open"|"read"}) {
  try {
    const response = await fetch("/api/formularios/captura",{
      method:"POST", cache:"no-store", credentials:"omit", referrerPolicy:"no-referrer",
      headers:{"Content-Type":"application/json"}, body:JSON.stringify({...access,...input}),
      signal:AbortSignal.timeout(12000),
    });
    const data = await response.json();
    if (input.op === "read" && response.status === 404 && data.missing) return data;
    if (!response.ok || data.error) throw new GuestError(data.error || "network");
    if (!data.missing && data.id !== access.id) throw new GuestError("network");
    return data;
  } catch (e) { throw e instanceof GuestError ? e : new GuestError("network"); }
}

export async function readGuest(access: GuestAccess, open=false): Promise<Snapshot | null> {
  const data = await request(access,{op:open?"open":"read"});
  if (data.missing) return null;
  if (!data.number && (!data.ticket || !Array.isArray(data.fields))) throw new GuestError("network");
  return data;
}

export async function saveGuest(access: GuestAccess, write: GuestWrite, uncertain: boolean): Promise<Snapshot> {
  const matches = (data: Snapshot | null) => data?.operation === write.operation
    && data.version === write.version && ("number" in data) === (write.op === "submit");
  if (uncertain) {
    const previous = await readGuest(access);
    if (previous && matches(previous)) return previous;
    if (previous && "number" in previous) throw new GuestError("registered");
    if ((previous?.revision ?? null) !== write.revision) throw new GuestError("conflict");
  }
  const receipt = await request(access,write);
  if (receipt.operation !== write.operation) throw new GuestError("network");
  const current = await readGuest(access);
  if (!current || !matches(current)) throw new GuestError("network");
  return current;
}

export function fieldErrors(fields: AppFormField[], values: GuestValues, submit: boolean) {
  const errors: Record<string,string> = Object.create(null);
  for (const field of fields) {
    const value = Object.hasOwn(values,field.id) ? values[field.id] : "";
    const text = String(value);
    if (submit && field.required && !text.trim()) errors[field.id]="Completa este campo.";
    else if (text.length > 12000) errors[field.id]="Escribe como máximo 12 000 caracteres.";
    else if (text && field.type==="number" && !Number.isFinite(value)) errors[field.id]="Escribe un número válido.";
    else if (text && field.type==="select" && !field.options?.includes(text)) errors[field.id]="Selecciona una opción de la lista.";
    else if (text && field.type==="date" && (!/^\d{4}-\d{2}-\d{2}$/.test(text)
      || !Number.isFinite(Date.parse(text)) || new Date(text).toISOString().slice(0,10)!==text || text.startsWith("0000"))) errors[field.id]="Escribe una fecha válida.";
  }
  return errors;
}
