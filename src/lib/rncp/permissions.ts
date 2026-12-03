import { canPerformModuleAction } from "../module-permissions";
import type { ActiveSession } from "../session-data";
import type { SpecificPermissionKey } from "../specific-permissions";

type RncpPermission = Extract<SpecificPermissionKey,`rncp.${string}`>;
export function canPerformRncp(session: ActiveSession, permission: RncpPermission) {
  if (!canPerformModuleAction(session, "suppliers", "view")) return false;
  if (session.userType !== "Administrador" && session.userType !== "Usuario interno") return false;
  return session.specificPermissions?.[permission] === true;
}
