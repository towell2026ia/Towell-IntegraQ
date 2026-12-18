import { getVerifiedSessionContext } from "@/lib/supabase/auth-session";
import { reportingPermission } from "@/lib/reporting-catalog";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
function deny(status: number) {
  return Response.json(
    {
      error:
        status === 409
          ? "Cambió la integración. Consulta su estado antes de continuar."
          : status === 403
            ? "Acceso denegado."
            : status === 400
              ? "Revisa el alcance y la fecha de vencimiento."
              : "No se pudo confirmar la operación. Consulta el estado antes de reintentar.",
    },
    { status, headers },
  );
}

async function administer(request: Request) {
  const url = new URL(request.url);
  if (url.protocol !== "https:" && process.env.NODE_ENV === "production") return deny(403);
  try {
    const context = await getVerifiedSessionContext();
    if (!context) return deny(403);
    const { session, supabase } = context;
    if (
      session?.userType !== "Administrador" ||
      session.workspaceMode !== "production" ||
      !session.specificPermissions?.["usuarios.ver"] ||
      !session.specificPermissions["usuarios.administrar_permisos"] ||
      session.specificPermissions[reportingPermission] !== true
    )
      return deny(403);
    let op = "list",
      config = {};
    if (request.method === "POST") {
      if (
        request.headers.get("origin") !== url.origin ||
        !request.headers.get("content-type")?.startsWith("application/json")
      )
        return deny(403);
      if (Number(request.headers.get("content-length")) > 24000) return deny(400);
      const body = await request.text();
      if (body.length > 24000) return deny(400);
      try {
        ({ op, config } = JSON.parse(body));
      } catch {
        return deny(400);
      }
      if (!["history", "create", "rotate", "revoke"].includes(op) || !config || typeof config !== "object")
        return deny(400);
    }
    const { data, error } = await supabase.rpc("iq_reporting_admin", { op, config });
    if (error)
      return deny(
        error.code === "42501" ? 403 : error.code === "PT409" ? 409 : error.code.startsWith("22") ? 400 : 503,
      );
    if (!data) return deny(503);
    return Response.json(data, { headers });
  } catch {
    return deny(503);
  }
}
export { administer as GET, administer as POST };
