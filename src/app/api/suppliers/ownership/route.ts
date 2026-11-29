import { createClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const client = await createClient();
  if (!(await client.auth.getUser()).data.user) return Response.json({ error: "Sesión no válida." }, { status: 401 });
  const input = await request.json().catch(() => null);
  if (!input || typeof input.supplier !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.supplier)
    || typeof input.reference !== "string" || typeof input.reason !== "string") {
    return Response.json({ error: "Indica el proveedor, la referencia y la justificación." }, { status: 400 });
  }
  const { data, error } = await client.rpc("iq_supplier_regularize_owner", {
    p_supplier: input.supplier, p_reference: input.reference, p_reason: input.reason,
  });
  if (error) {
    const errors: Record<string, [number,string]> = {
      OWNERSHIP_ADMIN_REQUIRED: [403,"Se requiere autorización administrativa."],
      OWNERSHIP_CONFLICT: [409,"La documentación relaciona al proveedor con otra organización."],
      OWNERSHIP_ALREADY_SET: [409,"La titularidad ya fue registrada."],
      OWNERSHIP_REASON_REQUIRED: [400,"Escribe una justificación de entre 10 y 1500 caracteres."],
      OWNERSHIP_EVIDENCE_REQUIRED: [422,"La referencia debe identificar un RNCP, una auditoría o un documento vigente que vincule al proveedor con la organización."],
    };
    const [status,message] = errors[error.message] ?? [error.code === "42501" ? 403 : 503,"No fue posible verificar la titularidad."];
    return Response.json({ error: message }, { status });
  }
  return Response.json({ organizationId: data }, { headers: { "Cache-Control": "no-store" } });
}
