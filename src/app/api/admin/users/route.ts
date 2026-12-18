import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import { processCatalog } from "@/lib/configuration-data";
import { normalizeModulePermissions } from "@/lib/module-permissions";
import {
  workspaceModuleMeta,
  isWorkspaceModuleId,
  type WorkspaceModuleId,
} from "@/lib/navigation";
import type {
  ModulePermissionAction,
  UserType,
} from "@/lib/session-data";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  editableSpecificPermissionKeys,
  type SpecificPermissionKey,
} from "@/lib/specific-permissions";
import { accountActions, changedModules, operationLabels, type AccountOperation, type UserAccessAccount } from "@/lib/user-access-data";

export const maxDuration = 30;

const userTypeFromDatabase: Record<
  "administrator" | "internal" | "customer" | "supplier",
  UserType
> = {
  administrator: "Administrador",
  internal: "Usuario interno",
  customer: "Cliente",
  supplier: "Proveedor",
};

const userTypeToDatabase: Record<
  UserType,
  "administrator" | "internal" | "customer" | "supplier"
> = {
  Administrador: "administrator",
  "Usuario interno": "internal",
  Cliente: "customer",
  Proveedor: "supplier",
};

type ProfileRow = {
  id: string;
  external_id: string;
  full_name: string;
  position_id: string | null;
  position_name: string | null;
  department: string | null;
  company: string | null;
  user_type: keyof typeof userTypeFromDatabase;
  status: "active" | "inactive";
  access_blocked: boolean;
  workspace_mode: string;
  organization_id: string | null;
  continuous_improvement_role: "submitter" | "manager" | null;
  external_party_id: string | null;
  external_party_name: string | null;
  external_site_id: string | null;
  created_at: string;
  updated_at: string;
};

async function requireUserPermission(...permissions: SpecificPermissionKey[]) {
  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) return null;
  const { data: profile } = await supabase
    .from("profiles")
    .select("user_type,status,organization_id,workspace_mode")
    .eq("id", userData.user.id)
    .maybeSingle();
  if (profile?.status !== "active" || profile.workspace_mode !== "production" || !["internal","administrator"].includes(profile.user_type)) return null;
  const decisions = await Promise.all(permissions.map(permission => supabase.rpc("has_permission", {
    requested_permission: permission, requested_organization_id: profile.organization_id,
  })));
  return decisions.every(result => !result.error && result.data === true)
    ? {id:userData.user.id,global:profile.user_type === "administrator",org:profile.organization_id} : null;
}

// The already published client can display only an error string. Carry a
// short-lived selection across a reload, never a grant, draft or confirmation.
const stateHint = "iq-user-state-review";
const hintOptions = { path:"/api/admin/users",httpOnly:true,sameSite:"strict",secure:process.env.NODE_ENV==="production" } as const;

function legacyAction(account: UserAccessAccount): AccountOperation {
  if (account.status === "active") return "desactivar";
  return account.blocked ? "desbloquear" : "reactivar";
}

function reviewKey(actor: {id:string;org:string}, account: UserAccessAccount) {
  return createHash("sha256").update(JSON.stringify([
    actor.id,actor.org,account.authUserId,account.revision,legacyAction(account),
  ])).digest("hex");
}

export async function GET(request?: NextRequest) {
  try {
    const hint = request?.nextUrl.searchParams.get("resumeState") === "1"
      ? request.cookies.get(stateHint)?.value : undefined;
    return await listAccounts(undefined,hint);
  } catch (error) {
    console.error("No fue posible consultar las cuentas de acceso.", error);
    return NextResponse.json(
      { error: "No fue posible consultar los usuarios." },
      { status: 500 },
    );
  }
}

async function listAccounts(target?: string, hint?: string) {
  const actor = await requireUserPermission("usuarios.ver");
  if (!actor) {
    return NextResponse.json({ error: "Acceso exclusivo para administrador." }, { status: 403 });
  }
  const admin = createAdminClient();
  const profileQuery = admin.from("profiles").select("id,external_id,full_name,position_id,position_name,department,company,user_type,status,access_blocked,organization_id,workspace_mode,continuous_improvement_role,external_party_id,external_party_name,external_site_id,created_at,updated_at").order("full_name");
  if (target) profileQuery.eq("id",target);
  const [
    profilesResult,
    positionsResult,
    processPermissionsResult,
    modulePermissionsResult,
    moduleActionsResult,
    permissionOverridesResult,
    externalSitesResult,
    authUsersResult,
  ] = await Promise.all([
    actor.global ? profileQuery : profileQuery.eq("organization_id",actor.org).eq("user_type","internal"),
    admin.from("positions").select("id,name,branch"),
    admin.from("user_process_permissions").select("user_id,process_id,document_role,inherited_from_position_id"),
    admin.from("user_module_permissions").select("user_id,module_id,can_view"),
    admin.from("user_module_action_permissions").select("user_id,module_id,action"),
    admin.from("user_permission_overrides").select("user_id,allowed,permission:permissions(code)"),
    admin.from("external_company_sites").select("id,code,name,company_id"),
    admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
  ]);

  const firstError = [
    profilesResult.error,
    positionsResult.error,
    processPermissionsResult.error,
    modulePermissionsResult.error,
    moduleActionsResult.error,
    permissionOverridesResult.error,
    externalSitesResult.error,
    authUsersResult.error,
  ].find(Boolean);
  if (firstError) {
    return NextResponse.json({ error: "No fue posible consultar los permisos." }, { status: 500 });
  }

  const subjects = (profilesResult.data ?? []).filter(row => ["administrator","internal"].includes(row.user_type));
  const inheritance = await admin.rpc("iq_account_permission_inheritance", {
    p_users: subjects.map(row => row.id), p_codes: editableSpecificPermissionKeys,
  });
  if (inheritance.error) throw inheritance.error;

  const positions = new Map(
    (positionsResult.data ?? []).map((position) => [position.id, position]),
  );
  const confirmed = new Set(authUsersResult.data.users.filter(u => u.email_confirmed_at).map(u => u.id));
  const emails = new Map(
    (authUsersResult.data.users ?? []).map((user) => [user.id, user.email ?? ""]),
  );
  const allModuleIds = Object.keys(workspaceModuleMeta) as WorkspaceModuleId[];
  const externalSites = new Map((externalSitesResult.data ?? []).map((site) => [site.id, site]));

  const accounts = ((profilesResult.data ?? []) as ProfileRow[]).map((profile) => {
    const position = profile.position_id ? positions.get(profile.position_id) : null;
    const documentAccess = (processPermissionsResult.data ?? [])
      .filter((permission) => permission.user_id === profile.id)
      .map((permission) => ({
        processId: permission.process_id,
        role: permission.document_role as "viewer" | "modifier" | "authorizer",
        inheritedFromPositionId:
          permission.inherited_from_position_id ?? "ASIGNACION-DIRECTA",
      }));
    const moduleActionPermissions = (moduleActionsResult.data ?? [])
      .filter((permission) => permission.user_id === profile.id)
      .flatMap((permission) =>
        isWorkspaceModuleId(permission.module_id)
          ? [{
              moduleId: permission.module_id,
              action: permission.action as ModulePermissionAction,
            }]
          : [],
      );
    const assignedModuleIds = profile.user_type === "administrator"
      ? allModuleIds
      : (modulePermissionsResult.data ?? [])
          .filter(
            (permission) =>
              permission.user_id === profile.id && permission.can_view,
          )
          .map((permission) => permission.module_id)
          .filter(isWorkspaceModuleId);
    const specificPermissions = Object.fromEntries((permissionOverridesResult.data ?? []).flatMap(row => {
      const permission = Array.isArray(row.permission) ? row.permission[0] : row.permission;
      return row.user_id === profile.id && permission && editableSpecificPermissionKeys.includes(permission.code as SpecificPermissionKey)
        ? [[permission.code,row.allowed]] : [];
    }));

    return {
      ...(() => {
        const site = profile.external_site_id ? externalSites.get(profile.external_site_id) : undefined;
        return { siteId: site?.id, siteCode: site?.code, siteName: site?.name };
      })(),
      id: profile.external_id,
      authUserId: profile.id,
      revision: profile.updated_at,
      fullName: profile.full_name,
      email: emails.get(profile.id) ?? "",
      userType: userTypeFromDatabase[profile.user_type],
      positionId: profile.position_id ?? undefined,
      positionName: position?.name ?? profile.position_name ?? undefined,
      branch: position?.branch ?? profile.department ?? undefined,
      companyId: profile.external_party_id ?? undefined,
      companyName: profile.external_party_name ?? profile.company ?? undefined,
      status: profile.status,
      blocked: profile.access_blocked,
      confirmed: confirmed.has(profile.id),
      stateManaged: profile.workspace_mode === "production" && (profile.organization_id === actor.org ||
        (["customer","supplier"].includes(profile.user_type) && !!profile.external_party_id)),
      assignedProcessIds:
        profile.user_type === "administrator"
          ? processCatalog.map((process) => process.id)
          : documentAccess.map((permission) => permission.processId),
      assignedModuleIds,
      moduleActionPermissions,
      documentAccess,
      continuousImprovementRole:
        profile.continuous_improvement_role ?? undefined,
      specificPermissions,
      permissionBasis: inheritance.data?.[profile.id] ?? {},
      createdAt: profile.created_at,
    } satisfies UserAccessAccount;
  });

  const pending = hint && actor.global ? accounts.find(account =>
    account.stateManaged && account.authUserId !== actor.id && reviewKey(actor,account) === hint
  ) : undefined;
  const canResume = pending && await requireUserPermission("usuarios.editar","usuarios.administrar_permisos",`usuarios.${legacyAction(pending)}`);
  const response = NextResponse.json({
    accounts,
    ...(pending && canResume?.id === actor.id && {pendingState:{userId:pending.authUserId,action:legacyAction(pending)}}),
  },{headers:{"Cache-Control":"private, no-store"}});
  if (hint) response.cookies.set(stateHint,"",{...hintOptions,maxAge:0});
  return response;
}

export async function POST(request: Request) {
  return handleAccountRequest(request, true);
}

export async function PATCH(request: Request) {
  return handleAccountRequest(request, false);
}

type StateConfirmation = { reason?: string; stateConfirmed?: boolean };

async function changeAccountState(
  input: StateConfirmation & { action: AccountOperation; authUserId?: string; revision?: string },
  legacy?: { previous: UserAccessAccount; hasEdits: boolean },
) {
  if (typeof input.action !== "string" || !Object.hasOwn(operationLabels,input.action) ||
      !isUuid(input.authUserId) || !input.revision)
    return NextResponse.json({error:"Revisa la cuenta y la operación solicitada."},{status:400});
  const actor = await requireUserPermission("usuarios.ver","usuarios.administrar_permisos","usuarios.editar",`usuarios.${input.action}`);
  if (!actor?.global || !actor.org || actor.id === input.authUserId)
    return NextResponse.json({error:"No tienes permiso para esta operación."},{status:403});

  if (legacy?.hasEdits) {
    return NextResponse.json({
      code:"SAVE_EDITS_FIRST",
      error:"Conserva la captura abierta. Guarda primero los datos y permisos sin cambiar el estado. Después confirma el cambio de estado con un motivo.",
    },{status:409});
  }
  // 'confirmed' on the old account is an email flag, never consent.
  if (input.stateConfirmed !== true || typeof input.reason !== "string" || !input.reason.trim() || input.reason.length > 500) {
    if (!legacy) return NextResponse.json({error:"Confirma la acción y escribe un motivo válido."},{status:400});
    const response = NextResponse.json({
      code:"STATE_CONFIRMATION_REQUIRED",action:input.action,
      error:`«${operationLabels[input.action]}» sigue pendiente. Actualiza la página y abre Usuarios y acceso para escribir el motivo y confirmar. El estado no cambió.`,
    },{status:409,headers:{"Cache-Control":"private, no-store"}});
    response.cookies.set(stateHint,reviewKey(actor,legacy.previous),{...hintOptions,maxAge:600});
    return response;
  }
  // Use the caller's JWT. The database checks the actor, organization and revision under lock.
  const client = await createClient();
  const { data, error } = await client.rpc("iq_change_account_state",{
    p_user:input.authUserId,p_revision:input.revision,p_action:input.action,p_reason:input.reason.trim(),
  });
  if (error || !data) {
    if (error?.code === "42501") return NextResponse.json({error:"Operación no autorizada."},{status:403});
    const message = error?.message === "LAST_ACCESS_ADMIN" ? "Debe quedar un administrador autorizado." :
      error?.code === "40001" ? "La cuenta cambió. Recarga antes de continuar." :
      "No se pudo confirmar el cambio de estado. Revisa la cuenta.";
    return NextResponse.json({error:message},{status:409});
  }
  const {data:stored,error:readError} = await createAdminClient().from("profiles")
    .select("id,status,access_blocked,updated_at").eq("id",input.authUserId).maybeSingle();
  const expected = input.action === "bloquear" || input.action === "desactivar" ? "inactive" : "active";
  if (readError || !stored || stored.id !== input.authUserId || stored.status !== expected ||
      stored.access_blocked !== (input.action === "bloquear") || stored.updated_at !== data || data === input.revision) {
    return NextResponse.json({error:"No se pudo verificar el nuevo estado. Consulta la cuenta antes de repetir la operación."},{status:409});
  }
  return NextResponse.json({ok:true,userId:input.authUserId,revision:data,message:"Estado del usuario actualizado."});
}

async function handleAccountRequest(request: Request, create: boolean) {
  try {
    const input = await request.json();
    if (!create && input && Object.hasOwn(input,"action")) {
      if ("status" in input || "specificPermissions" in input || "documentAccess" in input || "moduleActionPermissions" in input)
        return NextResponse.json({error:"Guarda los cambios de la cuenta por separado."},{status:409});
      return await changeAccountState(input);
    }
    return await saveAccount(request, create, input);
  } catch (error) {
    console.error("No fue posible guardar la cuenta de acceso.", error);
    return NextResponse.json(
      {
        error: "No fue posible confirmar la operación. Revisa la cuenta antes de repetirla.",
      },
      { status: 500 },
    );
  }
}

function processRoles(account: UserAccessAccount) {
  return JSON.stringify(account.documentAccess.map(p=>[p.processId,p.role]).sort());
}

async function saveAccount(request: Request, create: boolean, account: UserAccessAccount & StateConfirmation) {
  const actor = await requireUserPermission(
    "usuarios.administrar_permisos", create ? "usuarios.crear" : "usuarios.editar",
  );
  if (!actor) {
    return NextResponse.json({ error: "Acceso exclusivo para administrador." }, { status: 403 });
  }
  if (!account || !Object.hasOwn(userTypeToDatabase,account.userType) ||
      !Array.isArray(account.moduleActionPermissions) || !Array.isArray(account.assignedModuleIds) || !Array.isArray(account.documentAccess))
    return NextResponse.json({error:"Revisa los datos del usuario."},{status:400});
  if (!account.fullName?.trim() || !account.email?.trim()) {
    return NextResponse.json({ error: "Nombre y correo son obligatorios." }, { status: 400 });
  }
  const admin = createAdminClient();
  if (!actor.global) return NextResponse.json({error:"La configuración integral de una cuenta requiere administración global."},{status:403});
  if (account.authUserId === actor.id) return NextResponse.json({error:"No puedes cambiar tus propias autorizaciones."},{status:403});
  if (!create && !account.revision) return NextResponse.json({error:"Recarga la cuenta para editar su versión vigente."},{status:409});
  if (Object.keys(account.specificPermissions ?? {}).some(code => !editableSpecificPermissionKeys.includes(code as SpecificPermissionKey))) return NextResponse.json({error:"Permiso fuera del catálogo."},{status:400});
  if (account.specificPermissions?.["integraciones.administrar"] && account.userType !== "Administrador")
    return NextResponse.json({error:"Solo un administrador puede gestionar integraciones."},{status:403});
  const inherited = account.inheritPermissions ?? [];
  if (!Array.isArray(inherited) || inherited.some(key => !editableSpecificPermissionKeys.includes(key) || account.specificPermissions?.[key] !== undefined)
      || Object.values(account.specificPermissions ?? {}).some(value => typeof value !== "boolean")) {
    return NextResponse.json({error:"Configuración de permisos no válida."},{status:400});
  }
  let previous: UserAccessAccount | undefined;
  if (!create) {
    if (!isUuid(account.authUserId)) return NextResponse.json({error:"Cuenta no disponible."},{status:400});
    const response = await listAccounts(account.authUserId);
    if (!response.ok) return response;
    previous = (await response.json()).accounts[0];
    if (!previous || previous.revision !== account.revision)
      return NextResponse.json({error:"La cuenta cambió. Recarga antes de guardar."},{status:409});
    if (!previous.stateManaged)
      return NextResponse.json({error:"La cuenta está fuera de tu alcance."},{status:403});
    if (previous.status !== account.status) {
      if (account.status !== "active" && account.status !== "inactive")
        return NextResponse.json({error:"Estado no válido."},{status:400});
      // The legacy power button submits the entire stored account with only
      // status inverted. Never replay that snapshot as a permissions update.
      const hasEdits = previous.fullName !== account.fullName || previous.email !== account.email ||
        previous.userType !== account.userType || previous.positionId !== account.positionId ||
        previous.companyId !== account.companyId || previous.siteId !== account.siteId ||
        changedModules(accountActions(previous),accountActions(account)).length > 0 ||
        processRoles(previous) !== processRoles(account) || inherited.length > 0 ||
        Object.entries(account.specificPermissions ?? {}).some(([key,value]) =>
          previous?.specificPermissions?.[key as SpecificPermissionKey] !== value);
      return changeAccountState({
        authUserId:previous.authUserId,revision:previous.revision,action:legacyAction(previous),
        reason:account.reason,stateConfirmed:account.stateConfirmed,
      },{previous,hasEdits});
    }
    if (previous.status !== "active")
      return NextResponse.json({error:"Utiliza la acción de estado correspondiente."},{status:403});
  } else if (account.status !== "active" || account.authUserId) {
    return NextResponse.json({error:"Alta de usuario inválida."},{status:400});
  }
  const external = account.userType === "Cliente" || account.userType === "Proveedor";
  if (external && !isUuid(account.companyId)) {
    return NextResponse.json(
      { error: "Empresa no registrada. La empresa seleccionada todavía no está registrada en IntegraQ.", code: "COMPANY_NOT_REGISTERED" },
      { status: 400 },
    );
  }
  if (external) {
    const expectedKind = account.userType === "Cliente" ? "customer" : "supplier";
    const companyResult = await admin.from("organizations").select("id,name,kind,active").eq("owning_organization_id",actor.org).eq("id", account.companyId).maybeSingle();
    if (companyResult.error) throw companyResult.error;
    if (!companyResult.data || companyResult.data.kind !== expectedKind || !companyResult.data.active) {
      return NextResponse.json(
        { error: "Empresa no registrada. La empresa seleccionada todavía no está registrada en IntegraQ.", code: "COMPANY_NOT_REGISTERED" },
        { status: 400 },
      );
    }
    account.companyName = companyResult.data.name;
    if (account.siteId) {
      const siteResult = await admin.from("external_company_sites").select("id,code,name,active").eq("id", account.siteId).eq("company_id", account.companyId).maybeSingle();
      if (siteResult.error) throw siteResult.error;
      if (!siteResult.data || !siteResult.data.active) {
        return NextResponse.json({ error: "La sucursal seleccionada no pertenece a la empresa o está inactiva." }, { status: 400 });
      }
      account.siteCode = siteResult.data.code;
      account.siteName = siteResult.data.name;
    }
  }
  const databaseUserType = userTypeToDatabase[account.userType];
  const { data: position, error: positionError } = account.positionId
    ? await admin.from("positions").select("name,branch,organization_id").eq("id", account.positionId).maybeSingle()
    : { data: null, error: null };
  if (!external && (!position?.organization_id || position.organization_id !== actor.org || positionError)) return NextResponse.json({error:"El puesto no tiene organización vigente."},{status:400});
  let userId = account.authUserId;
  if (create) {
    const siteUrl = getPublicSiteUrl(request);
    const { data, error } = await admin.auth.admin.inviteUserByEmail(
      account.email.trim().toLocaleLowerCase("es-MX"),
      {
        data: { full_name: account.fullName.trim() },
        redirectTo: `${siteUrl}/update-password`,
      },
    );
    if (error || !data.user) {
      return NextResponse.json({ error: error?.message ?? "No fue posible invitar al usuario." }, { status: 400 });
    }
    userId = data.user.id;
  }
  if (!userId) {
    return NextResponse.json({ error: "Usuario de autenticación inválido." }, { status: 400 });
  }

  const identity = await admin.auth.admin.getUserById(userId);
  if (identity.error || !identity.data.user) return NextResponse.json({error:"Cuenta de autenticación no disponible."},{status:409});
  // Permission-only saves do not touch Auth or replace the active session.
  const emailChanged = identity.data.user.email?.toLowerCase() !== account.email.trim().toLowerCase();
  const names = account.fullName.trim().split(/\s+/).filter(Boolean);
  const profile = {
      full_name: account.fullName.trim(),
      short_name: names.length > 1 ? `${names[0]} ${names[1][0]}.` : names[0],
      initials: names.slice(0, 2).map((name) => name[0]).join("").toLocaleUpperCase("es-MX"),
      organization_id: external ? null : position?.organization_id ?? null,
      position_id: external ? null : account.positionId ?? null,
      position_name: external ? null : position?.name ?? account.positionName ?? null,
      department: external ? null : position?.branch ?? account.branch ?? null,
      company: external ? account.companyName ?? null : "Towell",
      user_type: databaseUserType,
      status: account.status,
      continuous_improvement_role:
        databaseUserType === "administrator"
          ? "manager"
          : databaseUserType === "internal"
            ? account.continuousImprovementRole ?? "submitter"
            : null,
      external_party_kind:
        account.userType === "Cliente"
          ? "customer"
          : account.userType === "Proveedor"
            ? "supplier"
            : null,
      external_party_id: external ? account.companyId : null,
      external_party_name: external ? account.companyName ?? null : null,
      external_site_id: external ? account.siteId ?? null : null,
      site: external ? account.siteName ?? null : null,
  };
  const internal = databaseUserType === "internal";
  const reassigned = !previous || previous.userType !== account.userType || previous.positionId !== account.positionId;
  const actions = internal ? (reassigned ? normalizeModulePermissions(account.moduleActionPermissions) : account.moduleActionPermissions) : [];
  const changed = previous && !reassigned && !account.preserveModuleAssignments
    ? changedModules(accountActions(previous),accountActions(account)) : [];
  const writeModules = reassigned || changed.length > 0;
  const modules = internal ? [...new Set([...(reassigned ? ["home"] : []),...account.assignedModuleIds,
    ...actions.filter(a => a.action==="view").map(a => a.moduleId)])] : [];
  if (writeModules && actions.some(a=>!modules.includes(a.moduleId)))
    return NextResponse.json({error:"Habilita primero la consulta del módulo."},{status:400});
  const specific: Record<string,boolean | null> = Object.fromEntries(Object.entries(account.specificPermissions ?? {})
    .filter(([key,value])=>previous?.specificPermissions?.[key as SpecificPermissionKey]!==value));
  for (const key of inherited) if (previous?.specificPermissions?.[key] !== undefined) specific[key]=null;
  const writeProcesses = reassigned || !previous || processRoles(previous)!==processRoles(account);
  const writeProfile = reassigned || previous?.fullName !== profile.full_name || previous?.siteId !== account.siteId ||
    previous?.companyId !== account.companyId;
  // A legacy name edit also sends derived position and role defaults.
  // Keep those assignments untouched unless the administrator changed them.
  const profileChanges = reassigned || (external && writeProfile) ? profile : {
    ...(previous?.fullName !== profile.full_name && {
      full_name:profile.full_name,short_name:profile.short_name,initials:profile.initials,
    }),
    ...(changed.includes("continuous-improvement") && {continuous_improvement_role:profile.continuous_improvement_role}),
  };
  if (previous && !writeProfile && !writeModules && !writeProcesses && !emailChanged && !Object.keys(specific).length)
    return NextResponse.json({ok:true,userId,revision:previous.revision,message:"Sin cambios."});
  const result = await admin.rpc("iq_save_account_permissions",{
    p_actor:actor.id,p_user:userId,p_revision:account.revision ?? null,
    p_profile:{...profileChanges,...(!reassigned ? {changed_modules:changed}: {})},
    p_processes:writeProcesses ? (internal ? account.documentAccess : []) : null,
    p_modules:writeModules ? modules : null,p_actions:writeModules ? actions : null,
    p_specific:specific,p_create:create,
  });
  if (result.error || !result.data) {
    const conflict = result.error?.code === "40001";
    return NextResponse.json({error: conflict ? "La cuenta cambió. Recarga antes de guardar." : "No se pudieron confirmar los permisos."},{status:conflict ? 409 : 400});
  }
  const nameChanged = writeProfile && identity.data.user.user_metadata?.full_name !== account.fullName.trim();
  const typeChanged = reassigned && identity.data.user.app_metadata?.user_type !== databaseUserType;
  if (emailChanged || nameChanged || typeChanged) {
    const changed = await admin.auth.admin.updateUserById(userId,{
      ...(emailChanged && {email:account.email.trim().toLowerCase()}),
      ...(nameChanged && {user_metadata:{full_name:account.fullName.trim()}}),
      ...(typeChanged && {app_metadata:{user_type:databaseUserType}}),
    });
    if (changed.error) return NextResponse.json({error:"Los permisos se guardaron. La identidad de acceso requiere sincronización. Recarga la cuenta."},{status:409});
  }

  return NextResponse.json({
    ok: true,
    userId,
    revision: result.data,
    message: create
      ? `Invitación enviada a ${account.email.trim().toLocaleLowerCase("es-MX")}.`
      : "Usuario actualizado.",
  });
}

function getPublicSiteUrl(request: Request) {
  const forwardedHost = request.headers.get("x-forwarded-host");
  const forwardedProtocol = request.headers.get("x-forwarded-proto");
  if (forwardedHost) return `${forwardedProtocol ?? "https"}://${forwardedHost}`;

  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/$/, "");
  if (configured && /^https?:\/\//i.test(configured)) return configured;

  const host = request.headers.get("host");
  if (host) return `${forwardedProtocol ?? (host.includes("localhost") ? "http" : "https")}://${host}`;

  return new URL(request.url).origin;
}

function isUuid(value: string | undefined) {
  return Boolean(
    value &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value),
  );
}
