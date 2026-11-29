import type { ActiveSession } from "../session-data";

export type SupplierRead = "consultar_rncp" | "consultar_expedientes" | "consultar_dashboards" | "consultar_historicos" | "consultar_evidencias" | "consultar_documentos" | "descargar_documentos" | "exportar";

export function mayReadSupplier(session: ActiveSession | null | undefined, ...actions: SupplierRead[]): boolean {
  if (!session || (session.userType !== "Administrador" && session.userType !== "Usuario interno")) return false;
  return actions.every(action => session.specificPermissions?.[`rncp.${action}`] === true);
}

export async function supplierSummaryRows(client: import("@supabase/supabase-js").SupabaseClient, supplierId?: string) {
  const rows = [];
  // Ordered keyset pages avoid the API row cap and keep filters server-side.
  let after: string | null = null;
  for (;;) {
    const page = await client.rpc("iq_supplier_rncp_summary", {p_after: after, p_supplier: supplierId ?? null});
    if (page.error || !Array.isArray(page.data)) throw new Error("No fue posible verificar el listado de RNCP.");
    rows.push(...page.data);
    if (page.data.length < 200) return rows;
    const last: unknown = page.data.at(-1)?.id;
    if (typeof last !== "string" || last === after) throw new Error("El listado de RNCP está incompleto.");
    after = last;
  }
}
