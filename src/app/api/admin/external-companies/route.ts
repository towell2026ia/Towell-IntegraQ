import { NextResponse } from "next/server";

import { validateExternalCompanyDeactivation, type ExternalCompany, type ExternalCompanySite } from "@/lib/external-company-data";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 30;

type Actor = {
  id: string;
  userType: "administrator" | "internal" | "customer" | "supplier";
  organizationId: string | null;
  externalPartyId: string | null;
  externalSiteId: string | null;
  supplierDossier: boolean;
  readableKinds: Array<"customer" | "supplier">;
};

type CompanyRow = {
  id: string;
  code: string;
  name: string;
  kind: "customer" | "supplier";
  active: boolean;
  created_at: string;
  updated_at: string;
  owning_organization_id?: string | null;
  legal_name?: string | null;
  tax_id?: string | null;
  address?: string | null;
  contact_name?: string | null;
  contact_email?: string | null;
};

type SiteRow = {
  id: string;
  company_id: string;
  code: string;
  name: string;
  address: string | null;
  active: boolean;
  created_at: string;
  updated_at: string;
};

async function getActor(): Promise<Actor | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  const profile = await supabase.from("profiles").select("user_type,status,organization_id,external_party_id,external_site_id,overrides:user_permission_overrides!user_permission_overrides_user_id_fkey(allowed,permission:permissions(code))").eq("id", data.user.id).maybeSingle();
  if (!profile.data || profile.data.status !== "active") return null;
  const userType = profile.data.user_type as Actor["userType"];
  let readableKinds: Actor["readableKinds"] = [];
  if (userType === "customer" || userType === "supplier") readableKinds = [userType];
  else {
    const [customers, suppliers] = await Promise.all([
      supabase.rpc("has_module_permission", { requested_module_id: "customers", requested_action: "view" }),
      supabase.rpc("has_module_permission", { requested_module_id: "suppliers", requested_action: "view" }),
    ]);
    const denied = new Set<string>((profile.data.overrides ?? []).flatMap((row: {allowed:boolean;permission:{code:string}|{code:string}[]|null})=>{
      const permission = Array.isArray(row.permission) ? row.permission[0] : row.permission;
      return !row.allowed && permission ? [permission.code] : [];
    }));
    const organizationId = profile.data.organization_id;
    const checks = await Promise.all(["clientes.acceder","clientes.ver","proveedores.acceder","proveedores.ver"].map(code =>
      supabase.rpc("has_permission", { requested_permission: code, requested_organization_id: organizationId })));
    if (customers.data === true && checks[0].data === true && checks[1].data === true && !denied.has("clientes.ver") && !denied.has("clientes.acceder")) readableKinds.push("customer");
    if (suppliers.data === true && checks[2].data === true && checks[3].data === true && !denied.has("proveedores.ver") && !denied.has("proveedores.acceder")) readableKinds.push("supplier");
  }
  return {
    id: data.user.id,
    userType,
    organizationId: profile.data.organization_id,
    externalPartyId: profile.data.external_party_id,
    externalSiteId: profile.data.external_site_id,
    supplierDossier: (userType === "internal" || userType === "administrator") && readableKinds.includes("supplier") ? (await supabase.rpc("iq_supplier_read",{p_action:"consultar_expedientes"})).data === true : false,
    readableKinds,
  };
}

async function listCompanies(actor: Actor) {
  if (!actor.readableKinds.length) return [];
  const admin = createAdminClient();
  const select = "id,code,name,kind,active,created_at,updated_at,owning_organization_id,legal_name,tax_id,address,contact_name,contact_email";
  const supplierSelect = actor.supplierDossier ? select : "id,code,name,kind,active,created_at,updated_at,owning_organization_id";
  const externalActor = actor.userType === "customer" || actor.userType === "supplier";
  let companies: CompanyRow[];
  if (externalActor) {
    if (!actor.externalPartyId) return [];
    const result = await admin.from("organizations").select(select).in("kind", actor.readableKinds)
      .eq("id", actor.externalPartyId).order("name");
    if (result.error) throw result.error;
    companies = (result.data ?? []) as CompanyRow[];
  } else {
    if (!actor.organizationId) return [];
    const [active, canReadLegacySuppliers] = await Promise.all([
      isActiveInternalOrganization(admin, actor.organizationId),
      actor.readableKinds.includes("supplier") ? isOnlyActiveInternalOrganization(admin, actor.organizationId) : false,
    ]);
    if (!active) return [];
    const [customersResult, ownedSuppliersResult, legacySuppliersResult] = await Promise.all([
      actor.readableKinds.includes("customer")
        ? admin.from("organizations").select(select).eq("kind", "customer").eq("owning_organization_id", actor.organizationId).order("name")
        : Promise.resolve({ data: [], error: null }),
      actor.readableKinds.includes("supplier")
        ? admin.from("organizations").select(supplierSelect).eq("kind", "supplier").eq("owning_organization_id", actor.organizationId).order("name")
        : Promise.resolve({ data: [], error: null }),
      canReadLegacySuppliers
        ? admin.from("organizations").select(supplierSelect).eq("kind", "supplier").is("owning_organization_id", null).order("name")
        : Promise.resolve({ data: [], error: null }),
    ]);
    const failed = [customersResult, ownedSuppliersResult, legacySuppliersResult].find(result => result.error);
    if (failed?.error) throw failed.error;
    companies = [...new Map([
      ...(customersResult.data ?? []),
      ...(ownedSuppliersResult.data ?? []),
      ...(legacySuppliersResult.data ?? []),
    ].map(company => [(company as CompanyRow).id, company as CompanyRow])).values()];
  }
  const ids = companies.map(company => company.id);
  let sitesQuery = admin
    .from("external_company_sites")
    .select("id,company_id,code,name,address,active,created_at,updated_at")
    .in("company_id", ids)
    .order("name");
  if (externalActor && actor.externalSiteId) sitesQuery = sitesQuery.eq("id", actor.externalSiteId);
  const [sitesResult, profilesResult] = await Promise.all([
    ids.length ? sitesQuery : Promise.resolve({ data: [], error: null }),
    ids.length
      ? admin.from("supplier_quality_profiles").select("organization_id,category").in("organization_id", ids)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (sitesResult.error) throw sitesResult.error;
  if (profilesResult.error) throw profilesResult.error;
  const categories = new Map((profilesResult.data ?? []).map((profile) => [profile.organization_id, profile.category ?? undefined]));
  const sites = (sitesResult.data ?? []) as SiteRow[];
  return companies.map((company) => mapCompany(company, sites.filter((site) => site.company_id === company.id && (externalActor || company.kind !== "supplier" || actor.supplierDossier)), categories.get(company.id)));
}

export async function GET(request?: Request) {
  try {
    const actor = await getActor();
    if (!actor) return NextResponse.json({ error: "Sesión no válida." }, { status: 401 });
    const supplierOnly = request && new URL(request.url).searchParams.get("kind") === "supplier";
    const scope = supplierOnly ? { ...actor, readableKinds: actor.readableKinds.filter(kind => kind === "supplier") } : actor;
    return NextResponse.json({ companies: await listCompanies(scope) });
  } catch (error) {
    console.error("No fue posible consultar el maestro de empresas externas.", error);
    if (hasCode(error, "42703")) return ownershipMigrationRequired();
    return NextResponse.json({ error: "No fue posible consultar las empresas externas." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  return mutate(request, true);
}

export async function PATCH(request: Request) {
  return mutate(request, false);
}

async function mutate(request: Request, create: boolean) {
  try {
    const actor = await getActor();
    if (!actor || !["internal","administrator"].includes(actor.userType)) {
      return NextResponse.json({ error: "Sólo un administrador puede modificar empresas externas." }, { status: 403 });
    }
    if (!actor.organizationId) return NextResponse.json({ error: "La cuenta administrativa no tiene una organización titular verificada." }, { status: 403 });
    const admin = createAdminClient();
    if (!await isActiveInternalOrganization(admin, actor.organizationId)) {
      return NextResponse.json({ error: "La organización titular no existe, está inactiva o no es interna." }, { status: 403 });
    }
    const payload = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!payload || (payload.entity !== "company" && payload.entity !== "site")) {
      return NextResponse.json({ error: "Solicitud no válida." }, { status: 400 });
    }
    if (actor.userType !== "administrator") {
      if (payload.entity !== "company" || payload.kind !== "supplier" || payload.active === false || !actor.readableKinds.includes("supplier")) {
        return NextResponse.json({error:"Operación no autorizada."},{status:403});
      }
      const client = await createClient();
      const checks = await Promise.all([
        client.rpc("has_module_permission",{requested_module_id:"suppliers",requested_action:create ? "create" : "update"}),
        ...["proveedores.acceder","proveedores.ver",create ? "proveedores.crear" : "proveedores.editar"].map(code => client.rpc("has_permission",{requested_permission:code,requested_organization_id:actor.organizationId})),
      ]);
      if (checks.some(result => result.error || result.data !== true)) return NextResponse.json({error:"Operación no autorizada."},{status:403});
      if (!create) {
        const current = await admin.from("organizations").select("active,owning_organization_id").eq("id",payload.id).eq("kind","supplier").maybeSingle();
        if (!current.error && current.data?.active && current.data.owning_organization_id === null && await isOnlyActiveInternalOrganization(admin,actor.organizationId)) return NextResponse.json({error:"Un administrador debe verificar la titularidad de este proveedor antes de editarlo."},{status:409});
        if (current.error || !current.data?.active || current.data.owning_organization_id !== actor.organizationId) return NextResponse.json({error:"Proveedor no disponible para edición."},{status:403});
      }
    }
    const result = payload.entity === "company"
      ? await mutateCompany(payload, actor, create, admin)
      : await mutateSite(payload, actor, create, admin);
    if (result instanceof NextResponse) return result;
    return NextResponse.json({ ...result, companies: await listCompanies(actor) });
  } catch (error) {
    console.error("No fue posible actualizar el maestro de empresas externas.", error);
    if (hasCode(error, "42703")) return ownershipMigrationRequired();
    return NextResponse.json({ error: "No fue posible guardar la empresa o sucursal." }, { status: 500 });
  }
}

async function canManageDirectory(actor: Actor, kind: "supplier" | "customer", operation: "crear" | "editar" | "administrar") {
  if (!actor.readableKinds.includes(kind)) return false;
  const client = await createClient();
  const family = kind === "supplier" ? "proveedores" : "clientes";
  const result = await client.rpc("has_permission",{requested_permission:`${family}.${operation}`,requested_organization_id:actor.organizationId});
  return !result.error && result.data === true;
}

async function mutateCompany(payload: Record<string, unknown>, actor: Actor, create: boolean, admin = createAdminClient()) {
  const code = clean(payload.code).toLocaleUpperCase("es-MX");
  const name = clean(payload.name);
  const kind = payload.kind === "customer" || payload.kind === "supplier" ? payload.kind : null;
  if (!code || !name || !kind) return NextResponse.json({ error: "Código, nombre y tipo de empresa son obligatorios." }, { status: 400 });
  if (!await canManageDirectory(actor, kind, payload.active === false ? "administrar" : create ? "crear" : "editar"))
    return NextResponse.json({error:"Operación no autorizada."},{status:403});
  const reason = clean(payload.reason);
  if (!create && !validateExternalCompanyDeactivation(payload.active === false ? false : true, reason)) {
    return NextResponse.json({ error: "Indica el motivo para desactivar la empresa." }, { status: 400 });
  }
  if (!create && !isUuid(payload.id)) return companyError("INVALID_ID");
  let existingOwner: string | null = null;
  if (!create) {
    const existing = await admin.from("organizations").select("id,kind,owning_organization_id,legal_name,tax_id,address,contact_name,contact_email")
      .eq("id", payload.id).in("kind", ["customer", "supplier"]).maybeSingle();
    if (existing.error?.code === "42703") return ownershipMigrationRequired();
    if (existing.error) throw existing.error;
    if (!existing.data) return NextResponse.json({ error: "La empresa no existe." }, { status: 404 });
    existingOwner = existing.data.owning_organization_id ?? null;
    if (!existingOwner) return NextResponse.json({ error: "La titularidad histórica no está verificada; no se puede modificar ni desactivar." }, { status: 409 });
    if (existingOwner !== actor.organizationId) return NextResponse.json({ error: "La empresa pertenece a otra organización." }, { status: 403 });
    if (existing.data.kind !== kind) return NextResponse.json({ error: "No se puede cambiar el tipo de empresa." }, { status: 409 });
  }
  const deactivating = !create && payload.active === false;
  const values = {
    code, name, kind, active: payload.active !== false,
    ...(create ? { owning_organization_id: actor.organizationId } : {}),
    ...(Object.prototype.hasOwnProperty.call(payload, "legalName") ? { legal_name: clean(payload.legalName) || null } : {}),
    ...(Object.prototype.hasOwnProperty.call(payload, "taxId") ? { tax_id: clean(payload.taxId) || null } : {}),
    ...(Object.prototype.hasOwnProperty.call(payload, "address") ? { address: clean(payload.address) || null } : {}),
    ...(Object.prototype.hasOwnProperty.call(payload, "contactName") ? { contact_name: clean(payload.contactName) || null } : {}),
    ...(Object.prototype.hasOwnProperty.call(payload, "contactEmail") ? { contact_email: clean(payload.contactEmail).toLocaleLowerCase("es-MX") || null } : {}),
    ...(deactivating ? { deleted_at: new Date().toISOString(), deleted_by: actor.id, deletion_reason: reason } : {}),
  };
  if (!create && kind === "supplier" && actor.userType !== "administrator") {
    const permitted = Object.fromEntries(Object.entries(values).filter(([key]) => !["active","kind"].includes(key)));
    const client = await createClient();
    const { data,error } = await client.rpc("iq_supplier_edit_verified",{p_supplier:payload.id,p_values:permitted,p_category:clean(payload.category) || null});
    if (error || !data) return NextResponse.json({error:"No se pudo guardar el proveedor dentro del alcance autorizado."},{status:error?.code === "42501" ? 403 : 409});
    return {company:mapCompany(data as CompanyRow,[],clean(payload.category) || undefined)};
  }
  const saved = create
    ? await admin.from("organizations").insert(values).select("id,code,name,kind,active,created_at,updated_at,owning_organization_id,legal_name,tax_id,address,contact_name,contact_email").single()
    : await admin.from("organizations").update(values).eq("id", payload.id).eq("owning_organization_id", actor.organizationId)
      .in("kind", ["customer", "supplier"]).select("id,code,name,kind,active,created_at,updated_at,owning_organization_id,legal_name,tax_id,address,contact_name,contact_email").single();
  if (saved.error?.code === "42703") return ownershipMigrationRequired();
  if (saved.error || !saved.data) return companyError(saved.error?.message);
  if (kind === "supplier") {
    const profile = await admin.from("supplier_quality_profiles").upsert({ organization_id: saved.data.id, category: clean(payload.category) || null, active: payload.active !== false, updated_by: actor.id }, { onConflict: "organization_id" });
    if (profile.error) throw profile.error;
  }
  await writeAudit(actor.id, create ? "external_company.created" : payload.active === false ? "external_company.deactivated" : "external_company.updated", saved.data.id, payload.active === false ? { ...values, reason } : values);
  return { company: mapCompany(saved.data as CompanyRow, [], clean(payload.category) || undefined) };
}

async function mutateSite(payload: Record<string, unknown>, actor: Actor, create: boolean, admin = createAdminClient()) {
  const companyId = clean(payload.companyId);
  const code = clean(payload.code).toLocaleUpperCase("es-MX");
  const name = clean(payload.name);
  if (!isUuid(companyId) || !code || !name) return NextResponse.json({ error: "Empresa, código y nombre de sucursal son obligatorios." }, { status: 400 });
  const company = await admin.from("organizations").select("id,kind,owning_organization_id").eq("id", companyId).in("kind", ["customer", "supplier"]).maybeSingle();
  if (company.error?.code === "42703") return ownershipMigrationRequired();
  if (company.error) throw company.error;
  if (!company.data) return NextResponse.json({ error: "Empresa no registrada. La empresa seleccionada todavía no está registrada en IntegraQ." }, { status: 400 });
  if (!await canManageDirectory(actor, company.data.kind, "administrar")) return NextResponse.json({error:"Operación no autorizada."},{status:403});
  if (!company.data.owning_organization_id) return NextResponse.json({ error: "La titularidad histórica no está verificada; no se puede modificar la sucursal." }, { status: 409 });
  if (company.data.owning_organization_id !== actor.organizationId) return NextResponse.json({ error: "La empresa pertenece a otra organización." }, { status: 403 });
  const values = { company_id: companyId, code, name, address: clean(payload.address) || null, active: payload.active !== false };
  const saved = create
    ? await admin.from("external_company_sites").insert(values).select("id,company_id,code,name,address,active,created_at,updated_at").single()
    : isUuid(payload.id)
      ? await admin.from("external_company_sites").update(values).eq("id", payload.id).eq("company_id", companyId).select("id,company_id,code,name,address,active,created_at,updated_at").single()
      : { data: null, error: new Error("INVALID_ID") };
  if (saved.error || !saved.data) return siteError(saved.error?.message);
  await writeAudit(actor.id, create ? "external_company_site.created" : "external_company_site.updated", saved.data.id, values);
  return { site: mapSite(saved.data as SiteRow) };
}

async function writeAudit(actorId: string, action: string, resourceId: string, value: object) {
  const admin = createAdminClient();
  const result = await admin.from("audit_log").insert({ actor_id: actorId, module: "access", action, resource_type: "external_company", resource_id: resourceId, new_value: value });
  if (result.error) throw result.error;
}

function mapCompany(company: CompanyRow, sites: SiteRow[], category?: string): ExternalCompany {
  return { id: company.id, code: company.code, name: company.name, kind: company.kind, ownershipVerified: Boolean(company.owning_organization_id), active: company.active, category, legalName: company.legal_name ?? undefined, taxId: company.tax_id ?? undefined, address: company.address ?? undefined, contactName: company.contact_name ?? undefined, contactEmail: company.contact_email ?? undefined, sites: sites.map(mapSite), createdAt: company.created_at, updatedAt: company.updated_at };
}

function mapSite(site: SiteRow): ExternalCompanySite {
  return { id: site.id, companyId: site.company_id, code: site.code, name: site.name, address: site.address ?? undefined, active: site.active, createdAt: site.created_at, updatedAt: site.updated_at };
}

async function isActiveInternalOrganization(admin: ReturnType<typeof createAdminClient>, organizationId: string) {
  const result = await admin.from("organizations").select("id")
    .eq("id", organizationId).eq("kind", "internal").eq("active", true).maybeSingle();
  if (result.error) throw result.error;
  return Boolean(result.data);
}

async function isOnlyActiveInternalOrganization(admin: ReturnType<typeof createAdminClient>, organizationId: string) {
  const result = await admin.from("organizations").select("id").eq("kind", "internal").eq("active", true);
  if (result.error) throw result.error;
  const organizations = result.data ?? [];
  return organizations.length === 1 && organizations[0].id === organizationId;
}

function clean(value: unknown) { return typeof value === "string" ? value.trim() : ""; }
function isUuid(value: unknown): value is string { return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value); }
function hasCode(error: unknown, code: string) { return Boolean(error && typeof error === "object" && "code" in error && error.code === code); }
function companyError(message?: string) { return NextResponse.json({ error: message?.includes("duplicate") ? "Ya existe una empresa con ese código." : "No fue posible guardar la empresa." }, { status: 400 }); }
function siteError(message?: string) { return NextResponse.json({ error: message?.includes("duplicate") ? "Ya existe una sucursal con ese código para la empresa." : "No fue posible guardar la sucursal." }, { status: 400 }); }
function ownershipMigrationRequired() { return NextResponse.json({ error: "El esquema de titularidad aún no está disponible. No se modificó ningún registro." }, { status: 503 }); }
