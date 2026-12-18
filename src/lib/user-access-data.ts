import { processCatalog } from "@/lib/configuration-data";
import {
  organizationPositions,
  type OrganizationPosition,
  type ProcessRelationship,
} from "@/lib/organization-data";
import {
  workspaceModuleMeta,
  type WorkspaceModuleId,
} from "@/lib/navigation";
import { editableModulePermissionGroups, hasModuleAction, normalizeModulePermissions } from "@/lib/module-permissions";
import type {
  ActiveSession,
  ContinuousImprovementRole,
  DocumentAccessRole,
  ModuleActionPermission,
  ProcessDocumentAccess,
  UserType,
} from "@/lib/session-data";
import { editableSpecificPermissionGroups, editableSpecificPermissionKeys, type SpecificPermissionKey, type SpecificPermissionState } from "@/lib/specific-permissions";

export type UserAccountStatus = "active" | "inactive";

export interface UserAccessAccount {
  id: string;
  authUserId?: string;
  revision?: string;
  preserveModuleAssignments?: boolean;
  confirmed?: boolean;
  blocked?: boolean;
  stateManaged?: boolean;
  permissionBasis?: Partial<Record<SpecificPermissionKey, { inherited: boolean; available: boolean }>>;
  inheritPermissions?: SpecificPermissionKey[];
  fullName: string;
  email: string;
  userType: UserType;
  positionId?: string;
  positionName?: string;
  branch?: string;
  companyId?: string;
  companyName?: string;
  siteId?: string;
  siteCode?: string;
  siteName?: string;
  status: UserAccountStatus;
  assignedProcessIds: string[];
  assignedModuleIds: WorkspaceModuleId[];
  moduleActionPermissions: ModuleActionPermission[];
  documentAccess: ProcessDocumentAccess[];
  continuousImprovementRole?: ContinuousImprovementRole;
  specificPermissions?: SpecificPermissionState;
  createdAt: string;
}

export interface CreateUserAccessInput {
  id: string;
  fullName: string;
  email: string;
  userType: UserType;
  positionId?: string;
  companyId?: string;
  companyName?: string;
  siteId?: string;
  siteCode?: string;
  siteName?: string;
  continuousImprovementRole?: ContinuousImprovementRole;
  documentAccess?: ProcessDocumentAccess[];
  moduleActionPermissions?: ModuleActionPermission[];
  specificPermissions?: SpecificPermissionState;
  positionCatalog?: OrganizationPosition[];
  createdAt: string;
}

export type AccountOperation = "bloquear" | "desbloquear" | "desactivar" | "reactivar";
export const operationLabels = {
  bloquear: "Bloquear", desbloquear: "Desbloquear", desactivar: "Dar de baja", reactivar: "Reactivar",
} as const;

export function accountOperations(account: UserAccessAccount, session: ActiveSession) {
  if (session.userType !== "Administrador" || !session.authUserId || session.authUserId === account.authUserId ||
      !account.stateManaged || !session.specificPermissions?.["usuarios.ver"] ||
      !session.specificPermissions["usuarios.editar"] || !session.specificPermissions["usuarios.administrar_permisos"]) return [];
  const options: AccountOperation[] = account.status === "active" ? ["bloquear","desactivar"]
    : account.blocked ? ["desbloquear","desactivar"] : ["reactivar"];
  return options.filter(action => session.specificPermissions?.[`usuarios.${action}`] === true);
}

export function accountActions(account?: UserAccessAccount | null) {
  const actions = [...(account?.moduleActionPermissions ?? [])];
  for (const moduleId of account?.assignedModuleIds ?? []) {
    if (!hasModuleAction(actions,moduleId,"view")) actions.push({moduleId,action:"view"});
  }
  return actions;
}

export function changedModules(before: ModuleActionPermission[], after: ModuleActionPermission[]) {
  return [...new Set([...before,...after].filter(({moduleId,action}) =>
    hasModuleAction(before,moduleId,action) !== hasModuleAction(after,moduleId,action)).map(a => a.moduleId))];
}

export function specificChanges(before: SpecificPermissionState, after: SpecificPermissionState) {
  const decisions: SpecificPermissionState = {};
  const inherit: SpecificPermissionKey[] = [];
  for (const key of editableSpecificPermissionKeys) {
    if (before[key] === after[key]) continue;
    if (after[key] === undefined) inherit.push(key);
    else decisions[key] = after[key];
  }
  return { decisions, inherit };
}

type PermissionRow = {
  label: string;
  specific?: SpecificPermissionKey;
  action?: ModuleActionPermission;
  enabled: boolean;
  disabled: boolean;
  hint?: string;
};

const groupModules: Record<string, WorkspaceModuleId> = {
  integraciones:"access", usuarios:"access", proveedores:"suppliers", clientes:"customers", rncp:"suppliers",
  titularidad_proveedores:"suppliers", portal_clientes:"customer-portal", portal_proveedores:"supplier-portal",
  revision_direccion:"management-review", organigrama:"organization",
};
const equivalent: Record<string, ModuleActionPermission["action"]> = {
  "usuarios.ver":"view", "usuarios.crear":"create", "usuarios.editar":"update", "usuarios.administrar_permisos":"manage",
  "proveedores.acceder":"view", "proveedores.crear":"create", "proveedores.editar":"update", "proveedores.administrar":"manage",
  "clientes.acceder":"view", "clientes.crear":"create", "clientes.editar":"update", "clientes.administrar":"manage",
  "portal_clientes.acceder":"view", "portal_proveedores.acceder":"view",
};

// One presentation for the file and the editor. The server supplies inheritance
// and prerequisites. Unsaved module dependencies are previewed separately.
export function accountPermissionGroups(
  account: UserAccessAccount | null, type: UserType, actions: ModuleActionPermission[], choices: SpecificPermissionState,
) {
  const admin = type === "Administrador";
  const active = !account || account.status === "active";
  const base = type === account?.userType ? account.permissionBasis : undefined;
  const has = (id: WorkspaceModuleId, action: ModuleActionPermission["action"]="view") =>
    admin || hasModuleAction(actions,id,action);
  const pending = !account || type !== account.userType ||
    changedModules(accountActions(account),actions).length !== 0 ||
    editableSpecificPermissionKeys.some(key => choices[key] !== account.specificPermissions?.[key]);
  const granted = (key: SpecificPermissionKey) => {
    if (choices[key] !== undefined) return choices[key];
    if (key === "integraciones.administrar") return false;
    if (pending && key === "rncp.crear_rncp") return has("suppliers","create");
    if (pending && key === "rncp.editar_rncp") return has("suppliers","update");
    if (base?.[key]) return base[key].inherited;
    // An administrator being created has no server snapshot yet.
    return admin && (!account || type !== account.userType) &&
      (!key.startsWith("rncp.") || /^rncp\.(consultar_|descargar_|exportar|reabrir_|configurar_)/.test(key));
  };
  const allowed = (key: SpecificPermissionKey, moduleId?: WorkspaceModuleId) => {
    if (key === "integraciones.administrar") return admin && granted("usuarios.ver") && granted("usuarios.administrar_permisos");
    if (key.startsWith("usuarios.") && key !== "usuarios.ver" && !admin) return false;
    if (key === "proveedores.regularizar_titularidad" && !admin) return false;
    if (key.startsWith("usuarios.") && key !== "usuarios.ver" && !granted("usuarios.ver")) return false;
    if (["usuarios.bloquear","usuarios.desbloquear","usuarios.desactivar","usuarios.reactivar"].includes(key) &&
        (!granted("usuarios.editar") || !granted("usuarios.administrar_permisos"))) return false;
    for (const family of ["proveedores","clientes"] as const) {
      if (key.startsWith(family + ".") && key !== family + ".acceder" && !granted(`${family}.acceder`)) return false;
      if (key.startsWith(family + ".") && !key.endsWith(".acceder") && !key.endsWith(".ver") &&
          !granted(`${family}.ver`)) return false;
    }
    if (!pending && base?.[key]) return base[key].available;
    if (key === "organigrama.ver") return has("organization") || choices[key] === true;
    if (key === "evidencias.ver") return true;
    if (moduleId && !has(moduleId) && equivalent[key] !== "view") return false;
    if (key.startsWith("portal_") && !key.endsWith(".acceder")) {
      const supplier = key.startsWith("portal_proveedores.");
      return has(supplier ? "suppliers" : "customers") &&
        granted(supplier ? "portal_proveedores.acceder" : "portal_clientes.acceder") &&
        choices[supplier ? "proveedores.ver" : "clientes.ver"] !== false &&
        choices[supplier ? "proveedores.acceder" : "clientes.acceder"] !== false;
    }
    if (key.startsWith("rncp.")) {
      if (!granted("proveedores.acceder") || !granted("proveedores.ver")) return false;
      if (key === "rncp.consultar_evidencias" && choices["evidencias.ver"] === false) return false;
      if (key === "rncp.crear_rncp") return has("suppliers","create");
      if (key === "rncp.editar_rncp") return has("suppliers","update");
      if (key === "rncp.configurar_modulo" && admin) return true;
      if (!/^rncp\.(consultar_|descargar_|exportar|reabrir_)/.test(key))
        return has("suppliers","update") && account?.confirmed === true;
    }
    return true;
  };
  const groups = new Map<string,{label:string;rows:PermissionRow[]}>();
  for (const group of editableModulePermissionGroups) {
    const rows: PermissionRow[] = [];
    groups.set(group.moduleId,{label:group.label,rows});
    for (const cap of group.capabilities) {
      const moduleId=group.moduleId;
      if (Object.entries(equivalent).some(([key,value]) =>
        groupModules[key.split(".")[0]] === moduleId && value === cap.action)) continue;
      const requiresView = cap.action !== "view" && !has(moduleId);
      const depends = cap.action === "view" && actions.some(a => a.moduleId === moduleId && a.action !== "view");
      rows.push({label:cap.label, action:{moduleId,action:cap.action},
        enabled:active && has(moduleId,cap.action), disabled:!active || admin || requiresView || depends,
        hint:admin ? "Rol de administrador" : depends ? "Retira primero las acciones que requieren consulta." :
          requiresView ? "Requiere consulta" : cap.description});
    }
  }
  for (const group of editableSpecificPermissionGroups) {
    if ((group.id === "integraciones" || group.id === "titularidad_proveedores") && !admin) continue;
    const moduleId=groupModules[group.id];
    const id=moduleId ?? group.id;
    const bucket=groups.get(id) ?? {label:group.label, rows:[] as PermissionRow[]};
    groups.set(id,bucket);
    for (const [key,label] of group.permissions) {
      const paired = equivalent[key];
      const action = paired && moduleId && !admin ? {moduleId, action:paired} : undefined;
      const available = allowed(key,moduleId);
      const enabled = active && available && granted(key) && (!action || has(action.moduleId,action.action));
      const disabled = !active || (!available && key !== "organigrama.ver" && !(action?.action==="view" && !has(action.moduleId))) ||
        (!!action && action.action!=="view" && !has(action.moduleId));
      bucket.rows.push({label:group.id==="rncp" ? "RNCP · "+label : label, specific:key,action,enabled,disabled,
        hint:!active ? "Cuenta sin acceso" : disabled ? "Requiere autorización previa" :
          choices[key] === undefined ? "Rol base" : "Excepción individual"});
    }
  }
  return Array.from(groups,([id,group])=>({id,...group}));
}

export const documentAccessRoleLabels: Record<DocumentAccessRole, string> = {
  viewer: "Visor",
  modifier: "Modificador",
  authorizer: "Modificador + autorizador",
};

export const relationshipDocumentRole: Record<
  ProcessRelationship,
  DocumentAccessRole
> = {
  owner: "modifier",
  approver: "authorizer",
  participant: "viewer",
  support: "viewer",
};

export const internalAssignableModuleIds: WorkspaceModuleId[] = [
  "home",
  "home-settings",
  "documents",
  "risks",
  "indicators",
  "audits",
  "audit-app",
  "corrective-actions",
  "customers",
  "customer-portal",
  "suppliers",
  "supplier-portal",
  "management-review",
  "continuous-improvement",
  "forms",
  "ai-assistant",
  "calibrations",
];

export function derivePositionAccess(
  positionId: string,
  positionCatalog: OrganizationPosition[] = organizationPositions,
) {
  const position = positionCatalog.find((item) => item.id === positionId);
  if (!position) return null;

  const documentAccess = position.processLinks.map((link) => ({
    processId: link.processId,
    role: relationshipDocumentRole[link.relationship],
    inheritedFromPositionId: position.id,
  }));
  const assignedProcessIds = [...new Set(documentAccess.map((item) => item.processId))];
  const assignedModuleIds = derivePositionModules(position, documentAccess);
  const moduleActionPermissions = derivePositionModuleActions(
    assignedModuleIds,
    documentAccess,
  );

  return {
    position,
    documentAccess,
    assignedProcessIds,
    assignedModuleIds,
    moduleActionPermissions,
  };
}

export function createUserAccessAccount(
  input: CreateUserAccessInput,
): UserAccessAccount | null {
  const shared = {
    id: input.id,
    fullName: input.fullName.trim(),
    email: input.email.trim().toLocaleLowerCase("es-MX"),
    userType: input.userType,
    status: "active" as const,
    createdAt: input.createdAt,
  };

  if (!shared.fullName || !shared.email) return null;

  if (input.userType === "Administrador") {
    const position = getPosition(input.positionId, input.positionCatalog);
    if (!position) return null;
    return {
      ...shared,
      positionId: position.id,
      positionName: position.name,
      branch: position.branch,
      assignedProcessIds: processCatalog.map((process) => process.id),
      assignedModuleIds: Object.keys(workspaceModuleMeta) as WorkspaceModuleId[],
      moduleActionPermissions: [],
      documentAccess: [],
      continuousImprovementRole: "manager",
      specificPermissions: input.specificPermissions ?? {},
    };
  }

  if (input.userType === "Usuario interno") {
    const inherited = input.positionId
      ? derivePositionAccess(input.positionId, input.positionCatalog)
      : null;
    if (!inherited) return null;
    const documentAccess = input.documentAccess ?? inherited.documentAccess;
    const moduleActionPermissions = normalizeModulePermissions(
      input.moduleActionPermissions ?? inherited.moduleActionPermissions,
    );
    if ((input.continuousImprovementRole ?? "submitter") === "manager") {
      moduleActionPermissions.push(
        { moduleId: "continuous-improvement", action: "update" },
        { moduleId: "continuous-improvement", action: "manage" },
      );
    }
    const normalizedModulePermissions = normalizeModulePermissions(
      moduleActionPermissions,
    );
    const assignedModuleIds = internalAssignableModuleIds.filter(
      (moduleId) =>
        moduleId === "home" ||
        normalizedModulePermissions.some(
          (permission) =>
            permission.moduleId === moduleId && permission.action === "view",
        ),
    );
    return {
      ...shared,
      positionId: inherited.position.id,
      positionName: inherited.position.name,
      branch: inherited.position.branch,
      assignedProcessIds: [...new Set(documentAccess.map((item) => item.processId))],
      assignedModuleIds,
      moduleActionPermissions: normalizedModulePermissions,
      documentAccess,
      continuousImprovementRole: input.continuousImprovementRole ?? "submitter",
      specificPermissions: input.specificPermissions ?? {},
    };
  }

  if (!input.companyId || !input.companyName?.trim()) return null;
  const portalId =
    input.userType === "Cliente" ? "customer-portal" : "supplier-portal";
  return {
    ...shared,
    companyId: input.companyId,
    companyName: input.companyName.trim(),
    siteId: input.siteId,
    siteCode: input.siteCode,
    siteName: input.siteName,
    assignedProcessIds: [],
    assignedModuleIds: [portalId],
    moduleActionPermissions: [{ moduleId: portalId, action: "view" }],
    documentAccess: [],
    specificPermissions: input.specificPermissions ?? {},
  };
}

export function refreshAccountFromOrganization(
  account: UserAccessAccount,
  positionCatalog: OrganizationPosition[] = organizationPositions,
): UserAccessAccount {
  if (account.userType !== "Usuario interno" || !account.positionId) {
    return account;
  }
  const inherited = derivePositionAccess(account.positionId, positionCatalog);
  if (!inherited) return account;
  return {
    ...account,
    positionName: inherited.position.name,
    branch: inherited.position.branch,
    assignedProcessIds: inherited.assignedProcessIds,
    assignedModuleIds: inherited.assignedModuleIds,
    moduleActionPermissions: inherited.moduleActionPermissions,
    documentAccess: inherited.documentAccess,
  };
}

export function buildSessionFromAccount(
  account: UserAccessAccount,
): ActiveSession {
  const names = account.fullName.split(/\s+/).filter(Boolean);
  const initials = names.slice(0, 2).map((name) => name[0]).join("").toLocaleUpperCase("es-MX");
  const externalKind =
    account.userType === "Cliente"
      ? "customer"
      : account.userType === "Proveedor"
        ? "supplier"
        : null;

  return {
    userId: account.id,
    name: account.fullName,
    shortName: names.length > 1 ? `${names[0]} ${names[1][0]}.` : account.fullName,
    initials,
    position: account.positionName ?? account.userType,
    positionId: account.positionId,
    department: account.branch ?? "Externo",
    company: account.companyName ?? "Towell",
    userType: account.userType,
    assignedProcessIds: account.assignedProcessIds,
    assignedModuleIds: account.assignedModuleIds,
    moduleActionPermissions: account.moduleActionPermissions,
    documentAccess: account.documentAccess,
    continuousImprovementRole: account.continuousImprovementRole,
    externalParty:
      externalKind && account.companyId && account.companyName
        ? {
            kind: externalKind,
            companyId: account.companyId,
            companyName: account.companyName,
            siteId: account.siteId,
            siteCode: account.siteCode,
            siteName: account.siteName,
          }
        : undefined,
  };
}

export function getPositionDocumentAccess(
  positionId: string | undefined,
  processId: string,
) {
  if (!positionId) return undefined;
  return derivePositionAccess(positionId)?.documentAccess.find(
    (item) => item.processId === processId,
  );
}

export function getAccountScopeLabel(account: UserAccessAccount) {
  if (account.userType === "Administrador") return "Acceso total";
  if (account.userType === "Usuario interno") {
    return `${account.assignedProcessIds.length} procesos · ${account.assignedModuleIds.length} menús`;
  }
  return account.companyName ?? "Empresa pendiente";
}

export const initialUserAccessAccounts: UserAccessAccount[] = [
  {
    id: "USR-FJHR-001",
    fullName: "Francisco Javier Hernández Retana",
    email: "",
    userType: "Administrador",
    positionId: "PU-07",
    positionName: "Gerente de Calidad",
    branch: "Calidad",
    status: "active",
    assignedProcessIds: processCatalog.map((process) => process.id),
    assignedModuleIds: Object.keys(workspaceModuleMeta) as WorkspaceModuleId[],
    moduleActionPermissions: [],
    documentAccess: [],
    continuousImprovementRole: "manager",
    createdAt: "2026-08-17T12:00:00.000Z",
  },
];

function getPosition(
  positionId: string | undefined,
  positionCatalog: OrganizationPosition[] = organizationPositions,
) {
  return positionId
    ? positionCatalog.find((position) => position.id === positionId)
    : undefined;
}

function derivePositionModules(
  position: OrganizationPosition,
  documentAccess: ProcessDocumentAccess[],
) {
  const modules = new Set<WorkspaceModuleId>(["home", "documents", "continuous-improvement"]);
  if (documentAccess.length) modules.add("indicators");
  if (documentAccess.some((item) => item.role === "modifier")) {
    modules.add("risks");
    modules.add("corrective-actions");
    modules.add("forms");
  }
  if (documentAccess.some((item) => item.role === "authorizer")) {
    modules.add("audits");
  }
  if (position.branch === "Calidad") {
    modules.add("audits");
    modules.add("corrective-actions");
    modules.add("customers");
    modules.add("suppliers");
    modules.add("calibrations");
    modules.add("continuous-improvement");
  }
  if (["PU-01", "PU-02"].includes(position.id)) {
    modules.add("management-review");
  }
  return internalAssignableModuleIds.filter((module) => modules.has(module));
}

function derivePositionModuleActions(
  assignedModuleIds: WorkspaceModuleId[],
  documentAccess: ProcessDocumentAccess[],
) {
  const permissions: ModuleActionPermission[] = assignedModuleIds.map(
    (moduleId) => ({ moduleId, action: "view" }),
  );
  const canModify = documentAccess.some((access) => access.role !== "viewer");
  const canAuthorize = documentAccess.some(
    (access) => access.role === "authorizer",
  );

  permissions.push({ moduleId: "continuous-improvement", action: "create" });
  if (canModify) {
    permissions.push(
      { moduleId: "documents", action: "update" },
      { moduleId: "indicators", action: "update" },
      { moduleId: "risks", action: "update" },
      { moduleId: "forms", action: "create" },
      { moduleId: "forms", action: "update" },
      { moduleId: "corrective-actions", action: "update" },
    );
  }
  if (canAuthorize) {
    permissions.push(
      { moduleId: "documents", action: "approve" },
      { moduleId: "audits", action: "update" },
    );
  }
  return normalizeModulePermissions(permissions);
}
