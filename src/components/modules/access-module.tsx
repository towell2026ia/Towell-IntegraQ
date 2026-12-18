"use client";

import "./user-access.css";
import { ReportingIntegrations } from "./reporting-integrations";
import { applySupplierLevel, supplierLevels } from "@/lib/rncp/permission-presets";

import {
  Building2,
  CheckCircle2,
  ChevronRight,
  Eye,
  KeyRound,
  LockKeyhole,
  Mail,
  Pencil,
  Plus,
  Power,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
  TrendingUp,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import {
  accessRuleCatalog,
  permissionAreaCatalog,
  processCatalog,
  userTypeCatalog,
} from "@/lib/configuration-data";
import { organizationPositions as fallbackPositions, type OrganizationPosition } from "@/lib/organization-data";
import { loadOrganizationPositions, positionsChangedEvent, notifyPositionsChanged } from "@/lib/organization-position-client";
import { useExternalCompanies } from "@/hooks/use-external-companies";
import {
  saveExternalCompany,
  saveExternalCompanySite,
  type ExternalCompany,
  type ExternalCompanyKind,
  type ExternalCompanySite,
} from "@/lib/external-company-data";
import { workspaceModuleMeta } from "@/lib/navigation";
import {
  editableSpecificPermissionGroups,
  type SpecificPermissionKey,
  type SpecificPermissionState,
} from "@/lib/specific-permissions";
import {
  editableModulePermissionGroups,
  hasModuleAction,
} from "@/lib/module-permissions";
import type {
  ActiveSession,
  ContinuousImprovementRole,
  DocumentAccessRole,
  ModuleActionPermission,
  ProcessDocumentAccess,
  UserType,
} from "@/lib/session-data";
import {
  createUserAccessAccount,
  accountActions, accountOperations, accountPermissionGroups, changedModules, operationLabels, specificChanges,
  type AccountOperation,
  derivePositionAccess,
  documentAccessRoleLabels,
  getAccountScopeLabel,
  refreshAccountFromOrganization,
  type UserAccessAccount,
} from "@/lib/user-access-data";

type AccessTab = "types" | "permissions" | "rules" | "companies" | "users" | "integrations";

export function AccessModule({session}:{session:ActiveSession}) {
  const canAdminister = session.userType === "Administrador" && session.specificPermissions?.["usuarios.administrar_permisos"] === true;
  const canIntegrate = canAdminister && session.workspaceMode === "production" &&
    session.specificPermissions?.["usuarios.ver"] === true && session.specificPermissions["integraciones.administrar"] === true;
  const [activeTab, setActiveTab] = useState<AccessTab>("types");
  const [query, setQuery] = useState("");
  const [accounts, setAccounts] = useState<UserAccessAccount[]>([]);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [editingAccount, setEditingAccount] = useState<(UserAccessAccount & { pendingState?: AccountOperation }) | null | undefined>(undefined);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [positions, setPositions] = useState<OrganizationPosition[]>(fallbackPositions);
  const companyDirectory = useExternalCompanies();

  useEffect(() => {
    void loadAccounts(undefined,undefined,true);
  }, []);

  const refreshPositions = useCallback(async () => {
    try {
      const loaded = await loadOrganizationPositions();
      setPositions(loaded);
    } catch {
      setPositions((current) => current.length ? current : fallbackPositions);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(refreshPositions);
    const refresh = () => { void refreshPositions(); };
    window.addEventListener(positionsChangedEvent, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener(positionsChangedEvent, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [refreshPositions]);

  async function loadAccounts(preferredUserId?: string, revision?: string, resumeState = false) {
    setLoadingAccounts(true);
    setLoadError("");
    try {
      const response = await fetch(resumeState ? "/api/admin/users?resumeState=1" : "/api/admin/users", { cache: "no-store", signal: AbortSignal.timeout(25000) });
      const payload = await readApiPayload<{
        accounts?: UserAccessAccount[];
        pendingState?: { userId:string; action:AccountOperation };
        error?: string;
      }>(response);
      if (!response.ok || !payload.accounts) {
        throw new Error(payload.error ?? "No fue posible cargar los usuarios.");
      }
      if (revision && !payload.accounts.some(item => item.authUserId === preferredUserId && item.revision === revision)) throw new Error("El servidor guardó la solicitud pero no se pudo verificar la cuenta. Recarga antes de repetirla.");
      setAccounts(payload.accounts);
      const pending = resumeState && payload.pendingState;
      if (pending) {
        const target = payload.accounts.find(item => item.authUserId === pending.userId);
        if (target) {
          setActiveTab("users");
          setSelectedUserId(target.id);
          setEditingAccount(current => current === undefined ? {...target,pendingState:pending.action} : current);
          return;
        }
      }
      setSelectedUserId((current) =>
        preferredUserId && payload.accounts?.some((item) => item.id === preferredUserId || item.authUserId === preferredUserId)
          ? payload.accounts.find(item => item.id === preferredUserId || item.authUserId === preferredUserId)!.id
          : payload.accounts?.some((item) => item.id === current)
            ? current
            : payload.accounts?.[0]?.id ?? "",
      );
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "No fue posible cargar los usuarios.");
      if (revision) throw error;
    } finally {
      setLoadingAccounts(false);
    }
  }

  const normalized = query.trim().toLocaleLowerCase("es");
  const visibleTypes = userTypeCatalog.filter((item) =>
    [item.id, item.name, item.initialCount, item.defaultAccess, item.processScope, item.description].some(
      (value) => value.toLocaleLowerCase("es").includes(normalized),
    ),
  );
  const visiblePermissionAreas = permissionAreaCatalog.filter((item) =>
    [item.id, item.name, item.administrator, item.internalUser, item.customer, item.supplier].some((value) =>
      value.toLocaleLowerCase("es").includes(normalized),
    ),
  );
  const visibleRules = accessRuleCatalog.filter((item) =>
    [item.id, item.rule].some((value) =>
      value.toLocaleLowerCase("es").includes(normalized),
    ),
  );
  const visibleAccounts = accounts.filter((account) =>
    [account.id, account.fullName, account.email, account.userType, account.positionName ?? "", account.companyName ?? ""].some((value) =>
      value.toLocaleLowerCase("es").includes(normalized),
    ),
  );
  const activeAccounts = accounts.filter((account) => account.status === "active").length;

  async function saveAccount(account: UserAccessAccount, action?: AccountOperation, reason?: string) {
    const creating = !account.authUserId;
    setActionNotice("");
    const response = await fetch("/api/admin/users", {
      method: account.authUserId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(action ? {action,reason,stateConfirmed:true,authUserId:account.authUserId,revision:account.revision} : account),
      signal: AbortSignal.timeout(35000),
    });
    const payload = await readApiPayload<{ ok?: boolean; userId?: string; revision?: string; error?: string; message?: string }>(response);
    if (!response.ok || payload.ok !== true || !payload.userId || !payload.revision) {
      throw new Error(payload.error ?? "No fue posible confirmar el guardado del usuario.");
    }
    if (!action) notifyPositionsChanged();
    await loadAccounts(payload.userId, payload.revision);
    setActionNotice(
      payload.message ??
        (creating
          ? `Usuario creado. Se envió la invitación a ${account.email}.`
          : "Usuario actualizado correctamente."),
    );
    setActiveTab("users");
    setEditingAccount(undefined);
  }

  return (
    <>
      <section className="module-heading">
        <div>
          <p className="module-kicker">Configuración base</p>
          <h2>Usuarios y acceso</h2>
          <p>El puesto del organigrama determina procesos, menús y permisos documentales.</p>
        </div>
        <button disabled={!canAdminister || session.specificPermissions?.["usuarios.crear"] !== true} className="button button-primary" type="button" onClick={() => { setEditingAccount(null); setActiveTab("users"); }}>
          <UserPlus size={17} /> Nuevo usuario
        </button>
      </section>

      <section className="metric-grid" aria-label="Resumen de acceso">
        <AccessMetric icon={<Users size={18} />} label="Usuarios configurados" value={String(accounts.length)} tone="neutral" />
        <AccessMetric icon={<CheckCircle2 size={18} />} label="Usuarios activos" value={String(activeAccounts)} tone="success" />
        <AccessMetric icon={<Building2 size={18} />} label="Puestos disponibles" value={String(positions.length)} tone="warning" />
        <AccessMetric icon={<KeyRound size={18} />} label="Permisos definidos" value={String(permissionAreaCatalog.length)} tone="danger" />
      </section>

      {actionNotice ? <div className="form-success" role="status"><Mail size={16} /> {actionNotice}</div> : null}

      <section className="access-panel">
        <div className="access-panel-header">
          <div className="segmented-control" aria-label="Vistas de acceso" style={canIntegrate ? {flexWrap:"wrap"} : undefined}>
            <button className={activeTab === "types" ? "segment-active" : ""} type="button" onClick={() => setActiveTab("types")}>Tipos de usuario</button>
            <button className={activeTab === "permissions" ? "segment-active" : ""} type="button" onClick={() => setActiveTab("permissions")}>Permisos</button>
            <button className={activeTab === "rules" ? "segment-active" : ""} type="button" onClick={() => setActiveTab("rules")}>Reglas</button>
            <button className={activeTab === "companies" ? "segment-active" : ""} type="button" onClick={() => setActiveTab("companies")}>Empresas externas</button>
            <button className={activeTab === "users" ? "segment-active" : ""} type="button" onClick={() => setActiveTab("users")}>Usuarios</button>
            {canIntegrate && <button className={activeTab === "integrations" ? "segment-active" : ""} type="button" onClick={() => setActiveTab("integrations")}>Integraciones y API</button>}
          </div>
          <label className="panel-search wide">
            <Search size={16} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar" aria-label="Buscar configuración de acceso" />
          </label>
        </div>

        {canIntegrate && activeTab === "integrations" && <ReportingIntegrations query={query} />}
        {activeTab === "types" ? <UserTypesTable items={visibleTypes} /> : null}
        {activeTab === "permissions" ? <PermissionMatrix items={visiblePermissionAreas} /> : null}
        {activeTab === "rules" ? <AccessRules items={visibleRules} /> : null}
        {activeTab === "companies" ? <ExternalCompaniesMaster directory={companyDirectory} /> : null}
        {activeTab === "users" ? (
          loadingAccounts ? <div className="access-empty"><RefreshCw className="spin" size={24} /><p>Cargando usuarios y permisos...</p></div>
            : loadError ? <div className="access-empty"><LockKeyhole size={24} /><h3>No fue posible consultar los usuarios</h3><p>{loadError}</p><button className="button button-secondary" type="button" onClick={() => void loadAccounts()}><RefreshCw size={15} /> Reintentar</button></div>
              : <UserAccountsWorkspace
                  accounts={visibleAccounts}
                  selectedUserId={selectedUserId}
                  onSelect={setSelectedUserId}
                  canEdit={account=>account.stateManaged === true && canAdminister && session.specificPermissions?.["usuarios.editar"] === true && account.authUserId!==session.authUserId}
                  onEdit={(account) => setEditingAccount(account)}
                  onChange={async account=>{try{await saveAccount(account);}catch(cause){setLoadError(cause instanceof Error ? cause.message : "No se pudo guardar el cambio.");}}}
                  positions={positions}
                />
        ) : null}
      </section>

      {editingAccount !== undefined ? (
        <UserAccountModal
          account={editingAccount}
          initialOperation={editingAccount?.pendingState}
          session={session}
          onState={saveAccount}
          companies={companyDirectory.companies}
          onCompaniesChange={companyDirectory.refresh}
          positions={positions}
          onClose={() => setEditingAccount(undefined)}
          onSave={saveAccount}
        />
      ) : null}
    </>
  );
}

async function readApiPayload<T extends { error?: string }>(response: Response): Promise<T> {
  const body = await response.text();
  if (!body.trim()) {
    throw new Error(
      response.ok
        ? "El servidor no confirmó la operación. Intenta nuevamente."
        : `El servidor no pudo completar la operación (${response.status}).`,
    );
  }
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new Error(
      response.ok
        ? "El servidor devolvió una respuesta inválida."
        : `No fue posible completar la operación (${response.status}).`,
    );
  }
}

function accountStatus(account: UserAccessAccount) {
  return account.status==="active" ? "Activo" : account.blocked ? "Bloqueado" : "Baja";
}

function UserAccountsWorkspace({
  accounts,
  canEdit,
  selectedUserId,
  onSelect,
  onEdit,
  onChange,
  positions,
}: {
  accounts: UserAccessAccount[];
  canEdit:(account:UserAccessAccount)=>boolean;
  selectedUserId: string;
  onSelect: (id: string) => void;
  onEdit: (account: UserAccessAccount) => void;
  onChange: (account: UserAccessAccount) => Promise<void>;
  positions: OrganizationPosition[];
}) {
  const selected = accounts.find((account) => account.id === selectedUserId) ?? accounts[0] ?? null;
  return (
    <div className="user-access-layout">
      <div className="user-account-list">
        <div className="user-account-list-heading"><strong>{accounts.length} usuarios</strong><span>Selecciona un usuario</span></div>
        {accounts.map((account) => (
          <button className={account.id === selected?.id ? "selected" : ""} key={account.id} type="button" onClick={() => onSelect(account.id)}>
            <span className="user-account-avatar">{getInitials(account.fullName)}</span>
            <span><strong>{account.fullName}</strong><small>{account.positionName ?? account.companyName ?? account.userType}</small></span>
            <span className={`user-account-state ${account.status}`}>{accountStatus(account)}</span>
            <ChevronRight size={15} />
          </button>
        ))}
        {accounts.length === 0 ? <div className="access-empty compact"><Users size={22} /><p>No hay usuarios que coincidan con la búsqueda.</p></div> : null}
      </div>
      {selected ? (
        <UserAccessDetail key={selected.id} editable={canEdit(selected)} account={selected} positions={positions} onEdit={() => onEdit(selected)} onChange={onChange} />
      ) : (
        <div className="access-empty"><Users size={24} /><h3>Sin usuarios configurados</h3><p>Utiliza Nuevo usuario para iniciar la carga.</p></div>
      )}
    </div>
  );
}

function UserAccessDetail({ account, positions, onEdit, onChange, editable }: { editable:boolean; account: UserAccessAccount; positions: OrganizationPosition[]; onEdit: () => void; onChange: (account: UserAccessAccount) => Promise<void> }) {
  const position = positions.find((item) => item.id === account.positionId);
  const parent = position?.parentId ? positions.find((item) => item.id === position.parentId) : undefined;
  return (
    <div className="user-access-detail">
      <header>
        <span className="detail-eyebrow"><Users size={14} /> {account.id}</span>
        <h3>{account.fullName}</h3>
        <p><Mail size={13} /> {account.email || "Correo pendiente"}</p>
        <div className="user-detail-actions">
          <button disabled={!editable} className="icon-button" type="button" title="Editar usuario" aria-label="Editar usuario" onClick={onEdit}><Pencil size={16} /></button>
        </div>
      </header>
      <div className="user-access-facts">
        <div><small>Tipo</small><strong>{account.userType}</strong></div>
        <div><small>Puesto / empresa</small><strong>{account.positionName ?? account.companyName ?? "Pendiente"}</strong></div>
        <div><small>Reporta a</small><strong>{parent?.name ?? (position ? "Máxima autoridad" : "No aplica")}</strong></div>
        <div><small>Alcance</small><strong>{getAccountScopeLabel(account)}</strong></div>
      </div>

      {account.userType === "Usuario interno" ? (
        <button disabled={!editable || account.status!=="active"} className="organization-refresh" type="button" onClick={() => void onChange(refreshAccountFromOrganization(account, positions))}>
          <RefreshCw size={15} /><span><strong>Restablecer desde organigrama</strong><small>Vuelve a aplicar la propuesta de procesos y permisos del puesto {account.positionId}.</small></span>
        </button>
      ) : null}

      <section className="user-access-section">
        <div className="section-title-row"><h4>Información documentada por proceso</h4><span className="count-badge">{account.documentAccess.length || (account.userType === "Administrador" ? "Todos" : 0)}</span></div>
        {account.userType === "Administrador" ? <div className="user-full-access"><ShieldCheck size={17} /> Control total: visor, modificador, autorizador e historial.</div> : null}
        <div className="user-document-access-list">
          {account.documentAccess.map((access) => {
            const process = processCatalog.find((item) => item.id === access.processId);
            return <div key={access.processId}><span><strong>{access.processId}</strong><small>{process?.name ?? "Proceso"}</small></span><span className={`document-role ${access.role}`}>{documentAccessRoleLabels[access.role]}</span></div>;
          })}
        </div>
        {!account.documentAccess.length && account.userType !== "Administrador" ? <div className="user-access-empty"><LockKeyhole size={16} /> Sin acceso a documentación interna.</div> : null}
      </section>

      {(account.userType === "Administrador" || account.userType === "Usuario interno") &&
        <div className="user-permission-editor only-permissions">
          <AccountPermissions account={account} type={account.userType} actions={accountActions(account)}
            decisions={account.specificPermissions ?? {}} />
        </div>}

      <section className="user-access-section">
        <div className="section-title-row"><h4>Menús visibles</h4><span className="count-badge">{account.assignedModuleIds.length}</span></div>
        <div className="user-module-list">{account.assignedModuleIds.map((module) => <span key={module}>{workspaceModuleMeta[module].label}</span>)}</div>
      </section>

      {(account.userType === "Administrador" || account.userType === "Usuario interno") ? (
        <section className="user-access-section">
          <div className="section-title-row"><h4>Mejora continua</h4><span className="count-badge">{account.continuousImprovementRole === "manager" || account.userType === "Administrador" ? "Encargado" : "Solicitante"}</span></div>
          <div className="user-full-access"><TrendingUp size={17} /> {account.continuousImprovementRole === "manager" || account.userType === "Administrador" ? "Clasifica, pondera, autoriza fases y cierra proyectos." : "Registra proyectos y consulta los propios o asignados."}</div>
        </section>
      ) : null}
    </div>
  );
}

function AccountPermissions({account, type, actions, decisions, onChange}: {
  account: UserAccessAccount | null;
  type: UserType;
  actions: ModuleActionPermission[];
  decisions: SpecificPermissionState;
  onChange?: (specific?: SpecificPermissionKey, action?: ModuleActionPermission, enabled?: boolean) => void;
}) {
  const groups = accountPermissionGroups(account,type,actions,decisions);
  return <section className="module-permission-editor">
    <header><h4>Permisos por módulo</h4></header>
    <div className="module-permission-groups">
      {groups.map(group=><details key={group.id}>
        <summary>{group.label} <span className="count-badge">{group.rows.filter(r=>r.enabled).length} / {group.rows.length}</span></summary>
        {group.rows.map(row=><div key={row.specific ?? row.action?.action} className="access-choice">
          <label className={row.enabled ? "enabled" : ""}>
            <input type="checkbox" aria-label={row.label} checked={row.enabled} disabled={!onChange || row.disabled}
              onChange={e=>onChange?.(row.specific,row.action,e.target.checked)} />
            <span><strong>{row.label}</strong>{row.hint && <small>{row.hint}</small>}</span>
          </label>
          {onChange && row.specific && decisions[row.specific] !== undefined && <button type="button" className="button button-secondary"
            title="Restablecer al rol base" aria-label={"Restablecer al rol base · "+row.label}
            onClick={()=>onChange(row.specific,row.action)}><RefreshCw size={13}/> Rol base</button>}
        </div>)}
      </details>)}
    </div>
  </section>;
}

function UserAccountModal({ account, initialOperation, companies, onCompaniesChange, positions, session, onState, onClose, onSave }: {
  session: ActiveSession;
  initialOperation?: AccountOperation;
  onState: (account: UserAccessAccount, action: AccountOperation, reason: string) => Promise<void>;
  account: UserAccessAccount | null; companies: ExternalCompany[]; onCompaniesChange: () => Promise<ExternalCompany[]>; positions: OrganizationPosition[]; onClose: () => void; onSave: (account: UserAccessAccount) => Promise<void> }) {
  const [fullName, setFullName] = useState(account?.fullName ?? "");
  const [email, setEmail] = useState(account?.email ?? "");
  const [userType, setUserType] = useState<UserType>(account?.userType ?? "Usuario interno");
  const [positionId, setPositionId] = useState(account?.positionId ?? "");
  const [companyId, setCompanyId] = useState(account?.companyId ?? "");
  const [siteId, setSiteId] = useState(account?.siteId ?? "");
  const [showCompanyCreator, setShowCompanyCreator] = useState(false);
  const [companyCreatorError, setCompanyCreatorError] = useState("");
  const [documentAccess, setDocumentAccess] = useState<ProcessDocumentAccess[]>(account?.documentAccess ?? []);
  const [moduleActionPermissions, setModuleActionPermissions] = useState(() => accountActions(account));
  const [moduleAssignmentsTouched, setModuleAssignmentsTouched] = useState(false);
  const [specificPermissions, setSpecificPermissions] = useState<SpecificPermissionState>(account?.specificPermissions ?? {});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const internal = userType === "Administrador" || userType === "Usuario interno";
  const companyKind: ExternalCompanyKind = userType === "Cliente" ? "customer" : "supplier";
  const companyCatalog = companies.filter((company) => company.kind === companyKind && company.active);
  const selectedCompany = companyCatalog.find((company) => company.id === companyId);
  const siteCatalog = selectedCompany?.sites.filter((site) => site.active) ?? [];
  const continuousImprovementRole: ContinuousImprovementRole = hasModuleAction(
    moduleActionPermissions,
    "continuous-improvement",
    "manage",
  ) ? "manager" : "submitter";

  function selectPosition(nextPositionId: string) {
    setPositionId(nextPositionId);
    setModuleAssignmentsTouched(true);
    const suggested = derivePositionAccess(nextPositionId, positions);
    setDocumentAccess(suggested?.documentAccess ?? []);
    setModuleActionPermissions(suggested?.moduleActionPermissions ?? []);
  }

  function changeUserType(nextType: UserType) {
    setUserType(nextType);
    setModuleAssignmentsTouched(true);
    setPositionId("");
    setCompanyId("");
    setSiteId("");
    setDocumentAccess([]);
    setModuleActionPermissions([]);
    setSpecificPermissions({});
  }

  function toggleProcess(processId: string) {
    setDocumentAccess((current) => {
      const exists = current.some((permission) => permission.processId === processId);
      return exists
        ? current.filter((permission) => permission.processId !== processId)
        : [...current, {
            processId,
            role: "viewer",
            inheritedFromPositionId: "ASIGNACION-DIRECTA",
          }];
    });
  }

  function setProcessRole(processId: string, role: DocumentAccessRole) {
    setDocumentAccess((current) => current.map((permission) =>
      permission.processId === processId
        ? { ...permission, role, inheritedFromPositionId: "ASIGNACION-DIRECTA" }
        : permission,
    ));
  }

  const [template,setTemplate] = useState("");
  const operations = account ? accountOperations(account,session) : [];
  const [operation,setOperation] = useState<AccountOperation | undefined>(
    initialOperation && operations.includes(initialOperation) ? initialOperation : undefined,
  );
  const [reason,setReason] = useState("");
  const initialActions = accountActions(account);
  const profileChanged = !account || account.userType!==userType || account.positionId!==(positionId||undefined) ||
    account.companyId!==(companyId||undefined) || account.siteId!==(siteId||undefined) ||
    account.fullName!==fullName.trim() || account.email.toLowerCase()!==email.trim().toLowerCase();
  const changes = specificChanges(account?.specificPermissions ?? {},specificPermissions);
  const actionChanges = changedModules(initialActions,moduleActionPermissions);
  const dirty = profileChanged || !!changes.inherit.length || !!Object.keys(changes.decisions).length ||
    !!actionChanges.length || JSON.stringify(account?.documentAccess)!==JSON.stringify(documentAccess);

  function changePermission(key?: SpecificPermissionKey, action?: ModuleActionPermission, enabled?: boolean) {
    setTemplate("");
    setSaveError("");
    // A specific denial must not erase an existing module assignment. Undo
    // only the prerequisite just added by this editor.
    const addedHere = action && !hasModuleAction(initialActions,action.moduleId,action.action);
    const hasDependents = action?.action === "view" &&
      moduleActionPermissions.some(a=>a.moduleId===action.moduleId && a.action!=="view");
    if (action && enabled !== undefined && (!key || enabled || (addedHere && !hasDependents))) {
      const current = hasModuleAction(moduleActionPermissions,action.moduleId,action.action);
      if (current !== enabled) {
        setModuleAssignmentsTouched(true);
        setModuleActionPermissions(enabled ? [...moduleActionPermissions,action] :
          moduleActionPermissions.filter(item=>item.moduleId!==action.moduleId || item.action!==action.action));
      }
    }
    if (key) {
      const next = {...specificPermissions};
      if (enabled===undefined || (enabled===false && addedHere && !hasDependents && account?.specificPermissions?.[key] === undefined) ||
          (key !== "integraciones.administrar" && account?.permissionBasis?.[key]?.inherited === enabled &&
          account.specificPermissions?.[key] === undefined)) delete next[key];
      else next[key]=enabled;
      setSpecificPermissions(next);
    }
  }

  function supplierPreview() {
    const level = supplierLevels.find(item => item === template);
    if (!level) return;
    const updated = applySupplierLevel(level,specificPermissions,moduleActionPermissions);
    const lines: string[] = [];
    for (const group of editableSpecificPermissionGroups) for (const [key,label] of group.permissions) {
      const value = updated.permissions[key];
      if (specificPermissions[key]===value) continue;
      if (specificPermissions[key]===undefined && account?.permissionBasis?.[key]?.inherited===value) {
        delete updated.permissions[key];
      } else lines.push((value ? "Permitir · " : "Denegar · ")+group.label+" · "+label);
    }
    for (const group of editableModulePermissionGroups) for (const cap of group.capabilities) {
      const enabled = hasModuleAction(updated.modules,group.moduleId,cap.action);
      if (enabled!==hasModuleAction(moduleActionPermissions,group.moduleId,cap.action))
        lines.push((enabled ? "Activar · " : "Retirar · ")+group.label+" · "+cap.label);
    }
    return {...updated,lines};
  }
  const preview = supplierPreview();
  async function confirmState() {
    if (!account || !operation || dirty || !reason.trim() || saving) return;
    setSaveError("");
    setSaving(true);
    try { await onState(account,operation,reason.trim()); }
    catch (err) { setSaveError(err instanceof Error ? err.message : "No se pudo confirmar la operación."); }
    finally { setSaving(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (operation || saving || !dirty || account?.status==="inactive") return;
    setSaveError("");
    const company = companyCatalog.find((item) => item.id === companyId);
    const site = company?.sites.find((item) => item.id === siteId);
    const built = createUserAccessAccount({
      id: account?.id ?? "USR-NUEVO",
      fullName,
      email,
      userType,
      positionId: internal ? positionId : undefined,
      companyId: internal ? undefined : company?.id,
      companyName: internal ? undefined : company?.name,
      siteId: internal ? undefined : site?.id,
      siteCode: internal ? undefined : site?.code,
      siteName: internal ? undefined : site?.name,
      continuousImprovementRole: userType === "Usuario interno" ? continuousImprovementRole : undefined,
      documentAccess: userType === "Usuario interno" ? documentAccess : undefined,
      moduleActionPermissions: userType === "Usuario interno" ? moduleActionPermissions : undefined,
      specificPermissions,
      positionCatalog: positions,
      createdAt: account?.createdAt ?? new Date().toISOString(),
    });
    if (!built) {
      setSaveError("Completa el puesto o la empresa vinculada.");
      return;
    }
    setSaving(true);
    try {
      await onSave(account ? {
        ...built,
        ...(userType === "Usuario interno" ? {
          moduleActionPermissions,
          assignedModuleIds: moduleActionPermissions.filter(a=>a.action==="view").map(a=>a.moduleId),
        } : {}),
        specificPermissions: changes.decisions,
        id: account.id,
        authUserId: account.authUserId,
        revision: account.revision,
        preserveModuleAssignments: !moduleAssignmentsTouched,
        inheritPermissions: changes.inherit,
        status: account.status,
      } : built);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "No fue posible guardar el usuario.");
      setSaving(false);
    }
  }

  return (
    <div className="quality-modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="quality-modal user-account-modal" role="dialog" aria-modal="true" aria-labelledby="user-account-title" onMouseDown={(event) => event.stopPropagation()}>
        <header><div><span>Usuario · Puesto · Permisos</span><h3 id="user-account-title">{account ? "Editar usuario" : "Nuevo usuario"}</h3></div><button className="icon-button" type="button" title="Cerrar" aria-label="Cerrar" onClick={onClose}><X size={17} /></button></header>
        <form onSubmit={submit}>
          <div className="user-account-scroll">
          {account && operations.length>0 && <section className="user-inheritance-preview account-state-actions">
            <div><ShieldCheck size={16}/><strong>Estado · {accountStatus(account)}</strong></div>
            {!operation ? <div className="module-heading-actions">{operations.map(action=>
              <button type="button" className="button button-secondary" key={action} disabled={dirty || saving}
                onClick={()=>{setOperation(action);setReason("");setSaveError("");}}>{operationLabels[action]}</button>)}</div> :
              <div className="user-account-form-grid">
                <label className="wide">{operationLabels[operation]} a {account.fullName} · Motivo
                  <textarea autoFocus value={reason} maxLength={500} onChange={e=>setReason(e.target.value)} disabled={saving} /></label>
                <button type="button" disabled={saving} className="button button-secondary" onClick={()=>setOperation(undefined)}>Volver</button>
                <button type="button" className="button button-primary" disabled={!reason.trim() || saving}
                  onClick={()=>void confirmState()}>Confirmar · {operationLabels[operation]}</button>
              </div>}
            {dirty && <small>Guarda o descarta los cambios antes de cambiar el estado.</small>}
          </section>}
          <fieldset className="account-settings" disabled={!!operation || saving || account?.status==="inactive"}>
          <div className="user-account-form-grid">
            <label className="wide">Nombre completo<input required value={fullName} onChange={(event) => setFullName(event.target.value)} /></label>
            <label className="wide">Correo de acceso<input required type="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
            <label>Tipo de usuario<select value={userType} onChange={(event) => changeUserType(event.target.value as UserType)}><option>Administrador</option><option>Usuario interno</option><option>Cliente</option><option>Proveedor</option></select></label>
            {internal ? <label>Puesto del organigrama<select required value={positionId} onChange={(event) => selectPosition(event.target.value)}><option value="">Seleccionar puesto</option>{positions.map((position) => <option key={position.id} value={position.id}>{position.id} · {position.name}</option>)}</select></label> : null}
            {!internal ? <label>Empresa vinculada<select required value={companyId} onChange={(event) => { setCompanyId(event.target.value); setSiteId(""); }}><option value="">Seleccionar empresa</option>{companyCatalog.map((company) => <option key={company.id} value={company.id}>{company.code} · {company.name}</option>)}</select></label> : null}
            {!internal ? <label>Sucursal (opcional)<select disabled={!companyId || !siteCatalog.length} value={siteId} onChange={(event) => setSiteId(event.target.value)}><option value="">Toda la empresa</option>{siteCatalog.map((site) => <option key={site.id} value={site.id}>{site.code} · {site.name}</option>)}</select></label> : null}
            {!internal ? <div className="wide external-company-create-toggle"><button className="button button-secondary" type="button" onClick={() => setShowCompanyCreator((current) => !current)}><Plus size={14} /> Crear empresa</button><small>Registra la empresa sin salir del alta de usuario.</small></div> : null}
          </div>

          {!internal && showCompanyCreator ? <QuickCompanyCreator kind={companyKind} onCancel={() => setShowCompanyCreator(false)} onError={setCompanyCreatorError} onSaved={async (company) => { await onCompaniesChange(); setCompanyId(company.id); setSiteId(company.sites[0]?.id ?? ""); setShowCompanyCreator(false); }} /> : null}
          {companyCreatorError ? <div className="form-error" role="alert">{companyCreatorError}</div> : null}

          {userType === "Administrador" ? <div className="user-inheritance-preview"><div><ShieldCheck size={18} /><span><strong>Administrador global</strong><small>Visibilidad global y configuración de accesos.</small></span></div></div> : null}

          {userType === "Usuario interno" ? (
            <div className="user-permission-editor">
              <section className="process-permission-editor">
                <header><div><span>Alcance operativo</span><h4>Procesos asignados</h4></div><strong>{documentAccess.length}</strong></header>
                <div className="process-permission-list">
                  {processCatalog.map((process) => {
                    const access = documentAccess.find((permission) => permission.processId === process.id);
                    const modifier = access?.role === "modifier" || access?.role === "authorizer";
                    return <div className={`${access ? "assigned" : ""} ${process.level === "subprocess" ? "subprocess" : ""}`} key={process.id}>
                      <label className="process-assignment-toggle"><input type="checkbox" checked={Boolean(access)} onChange={() => toggleProcess(process.id)} /><span><strong>{process.id} · {process.name}</strong><small>{process.level === "subprocess" ? "Subproceso" : "Proceso"}</small></span></label>
                      {access ? <div className="process-role-controls">
                        <div className="mini-segmented" aria-label={`Nivel para ${process.name}`}>
                          <button className={!modifier ? "active" : ""} type="button" onClick={() => setProcessRole(process.id, "viewer")}><Eye size={13} /> Visor</button>
                          <button className={modifier ? "active" : ""} type="button" onClick={() => setProcessRole(process.id, "modifier")}><Pencil size={13} /> Modificador</button>
                        </div>
                        <label className={`authorizer-toggle ${modifier ? "" : "disabled"}`}><input type="checkbox" disabled={!modifier} checked={access.role === "authorizer"} onChange={(event) => setProcessRole(process.id, event.target.checked ? "authorizer" : "modifier")} /> Autoriza documentos</label>
                      </div> : null}
                    </div>;
                  })}
                </div>
              </section>

              <AccountPermissions account={account} type={userType} actions={moduleActionPermissions}
                decisions={specificPermissions} onChange={changePermission}/>
            </div>
          ) : userType === "Administrador" ? (
            <div className="user-permission-editor only-permissions">
              <AccountPermissions account={account} type={userType} actions={moduleActionPermissions}
                decisions={specificPermissions} onChange={changePermission}/>
            </div>
          ) : null}
          {userType==="Usuario interno" && <details className="access-advanced">
            <summary>Opciones avanzadas</summary>
            <div className="user-account-form-grid">
              <label className="wide">Plantilla de proveedores
                <select value={template} onChange={event=>setTemplate(event.target.value)}>
                  <option value="">Seleccionar plantilla</option>
                  {supplierLevels.map(level=><option key={level}>{level}</option>)}
                </select>
              </label>
              {preview && <div className="wide">
                {preview.lines.length ? <><strong>Cambios propuestos</strong><ul>
                  {preview.lines.map(line=><li key={line}>{line}</li>)}</ul>
                  <button type="button" className="button button-secondary" onClick={()=>{
                    setModuleAssignmentsTouched(true);
                    setSpecificPermissions(preview.permissions);
                    setModuleActionPermissions(preview.modules);
                    setTemplate("");
                  }}>Aplicar al borrador</button></> : <small>Sin cambios.</small>}
              </div>}
            </div>
          </details>}
          </fieldset>

          </div>
          <footer>{saveError ? <div className="form-error" role="alert">{saveError}</div> : null}<button className="button button-secondary" disabled={saving} type="button" onClick={onClose}>Cancelar</button><button className="button button-primary" disabled={saving || !dirty || !!operation || account?.status==="inactive"} type="submit">{saving ? <RefreshCw className="spin" size={16} /> : <UserPlus size={16} />} {saving ? "Guardando..." : account ? "Guardar cambios" : "Crear usuario"}</button></footer>
        </form>
      </section>
    </div>
  );
}

function ExternalCompaniesMaster({ directory }: { directory: ReturnType<typeof useExternalCompanies> }) {
  const [selectedId, setSelectedId] = useState("");
  const [companyEditor, setCompanyEditor] = useState<ExternalCompany | "new" | null>(null);
  const [siteEditor, setSiteEditor] = useState<ExternalCompanySite | "new" | null>(null);
  const [error, setError] = useState("");
  const selected = directory.companies.find((company) => company.id === selectedId) ?? directory.companies[0] ?? null;

  async function refresh(preferredId?: string) {
    const companies = await directory.refresh();
    if (preferredId && companies.some((company) => company.id === preferredId)) setSelectedId(preferredId);
  }

  async function toggleCompany(company: ExternalCompany) {
    setError("");
    try {
      await saveExternalCompany({ ...company, active: !company.active });
      await refresh(company.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No fue posible actualizar la empresa.");
    }
  }

  async function toggleSite(site: ExternalCompanySite) {
    setError("");
    try {
      await saveExternalCompanySite({ ...site, active: !site.active });
      await refresh(site.companyId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No fue posible actualizar la sucursal.");
    }
  }

  if (directory.loading) return <div className="access-empty"><RefreshCw className="spin" size={24} /><p>Cargando empresas externas…</p></div>;
  if (directory.error) return <div className="access-empty"><Building2 size={24} /><h3>No fue posible consultar las empresas</h3><p>{directory.error}</p><button className="button button-secondary" onClick={() => void directory.refresh()} type="button">Reintentar</button></div>;

  return <div className="external-company-master">
    <div className="external-company-toolbar"><div><strong>Maestro de empresas y sucursales</strong><small>La empresa es la identidad principal; cada planta conserva su código histórico.</small></div><button className="button button-primary" onClick={() => setCompanyEditor("new")} type="button"><Plus size={15} /> Nueva empresa</button></div>
    {error ? <div className="form-error" role="alert">{error}</div> : null}
    <div className="external-company-layout">
      <div className="external-company-list">{directory.companies.map((company) => <button className={company.id === selected?.id ? "selected" : ""} key={company.id} onClick={() => setSelectedId(company.id)} type="button"><Building2 size={16} /><span><strong>{company.name}</strong><small>{company.code} · {company.kind === "supplier" ? "Proveedor" : "Cliente"} · {company.sites.length} sucursales</small></span><em className={company.active ? "active" : "inactive"}>{company.active ? "Activa" : "Inactiva"}</em></button>)}</div>
      {selected ? <section className="external-company-detail"><header><div><span>{selected.code}</span><h3>{selected.name}</h3><p>{selected.kind === "supplier" ? "Empresa proveedora" : "Empresa cliente"}{selected.category ? ` · ${selected.category}` : ""}</p></div><div><button className="icon-button" onClick={() => setCompanyEditor(selected)} title="Editar empresa" type="button"><Pencil size={15} /></button><button className="icon-button" onClick={() => void toggleCompany(selected)} title={selected.active ? "Desactivar empresa" : "Reactivar empresa"} type="button"><Power size={15} /></button></div></header><div className="section-title-row"><h4>Plantas y sucursales</h4><button className="button button-secondary" onClick={() => setSiteEditor("new")} type="button"><Plus size={14} /> Nueva sucursal</button></div><div className="external-site-list">{selected.sites.map((site) => <article key={site.id}><MapPin size={16} /><span><strong>{site.name}</strong><small>{site.code}{site.address ? ` · ${site.address}` : ""}</small></span><em className={site.active ? "active" : "inactive"}>{site.active ? "Activa" : "Inactiva"}</em><button className="icon-button" onClick={() => setSiteEditor(site)} title="Editar sucursal" type="button"><Pencil size={14} /></button><button className="icon-button" onClick={() => void toggleSite(site)} title={site.active ? "Desactivar sucursal" : "Reactivar sucursal"} type="button"><Power size={14} /></button></article>)}</div>{!selected.sites.length ? <div className="user-access-empty"><MapPin size={16} /> Sin sucursales; los usuarios tendrán alcance de empresa.</div> : null}</section> : <div className="access-empty"><Building2 size={24} /><p>Crea la primera empresa externa.</p></div>}
    </div>
    {companyEditor ? <CompanyEditor company={companyEditor === "new" ? null : companyEditor} onClose={() => setCompanyEditor(null)} onSaved={async (company) => { await refresh(company.id); setCompanyEditor(null); }} /> : null}
    {siteEditor && selected ? <SiteEditor company={selected} site={siteEditor === "new" ? null : siteEditor} onClose={() => setSiteEditor(null)} onSaved={async () => { await refresh(selected.id); setSiteEditor(null); }} /> : null}
  </div>;
}

function CompanyEditor({ company, onClose, onSaved }: { company: ExternalCompany | null; onClose: () => void; onSaved: (company: ExternalCompany) => Promise<void> }) {
  const [code, setCode] = useState(company?.code ?? "");
  const [name, setName] = useState(company?.name ?? "");
  const [kind, setKind] = useState<ExternalCompanyKind>(company?.kind ?? "supplier");
  const [category, setCategory] = useState(company?.category ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); setSaving(true); setError(""); try { const result = await saveExternalCompany({ id: company?.id, code, name, kind, category, active: company?.active ?? true }); await onSaved(result.company); } catch (cause) { setError(cause instanceof Error ? cause.message : "No fue posible guardar la empresa."); setSaving(false); } }
  return <div className="quality-modal-backdrop" role="presentation" onMouseDown={onClose}><section className="quality-modal external-company-modal" role="dialog" aria-modal="true" aria-labelledby="company-editor-title" onMouseDown={(event) => event.stopPropagation()}><header><div><span>MAESTRO EXTERNO</span><h3 id="company-editor-title">{company ? "Editar empresa" : "Nueva empresa"}</h3></div><button className="icon-button" onClick={onClose} title="Cerrar" type="button"><X size={17} /></button></header><form onSubmit={submit}><label><span>Tipo</span><select disabled={Boolean(company)} value={kind} onChange={(event) => setKind(event.target.value as ExternalCompanyKind)}><option value="supplier">Proveedor</option><option value="customer">Cliente</option></select></label><label><span>Código</span><input required value={code} onChange={(event) => setCode(event.target.value)} /></label><label className="wide"><span>Nombre legal o comercial</span><input required value={name} onChange={(event) => setName(event.target.value)} /></label>{kind === "supplier" ? <label className="wide"><span>Categoría</span><input value={category} onChange={(event) => setCategory(event.target.value)} placeholder="Hilaza, químicos, avíos…" /></label> : null}{error ? <div className="form-error wide">{error}</div> : null}<footer><button className="button button-secondary" onClick={onClose} type="button">Cancelar</button><button className="button button-primary" disabled={saving} type="submit">{saving ? "Guardando…" : "Guardar empresa"}</button></footer></form></section></div>;
}

function SiteEditor({ company, onClose, onSaved, site }: { company: ExternalCompany; onClose: () => void; onSaved: () => Promise<void>; site: ExternalCompanySite | null }) {
  const [code, setCode] = useState(site?.code ?? ""); const [name, setName] = useState(site?.name ?? ""); const [address, setAddress] = useState(site?.address ?? ""); const [error, setError] = useState(""); const [saving, setSaving] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); setSaving(true); setError(""); try { await saveExternalCompanySite({ id: site?.id, companyId: company.id, code, name, address, active: site?.active ?? true }); await onSaved(); } catch (cause) { setError(cause instanceof Error ? cause.message : "No fue posible guardar la sucursal."); setSaving(false); } }
  return <div className="quality-modal-backdrop" role="presentation" onMouseDown={onClose}><section className="quality-modal external-company-modal" role="dialog" aria-modal="true" aria-labelledby="site-editor-title" onMouseDown={(event) => event.stopPropagation()}><header><div><span>{company.name}</span><h3 id="site-editor-title">{site ? "Editar sucursal" : "Nueva sucursal"}</h3></div><button className="icon-button" onClick={onClose} title="Cerrar" type="button"><X size={17} /></button></header><form onSubmit={submit}><label><span>Código histórico</span><input required value={code} onChange={(event) => setCode(event.target.value)} /></label><label><span>Nombre de planta o sucursal</span><input required value={name} onChange={(event) => setName(event.target.value)} /></label><label className="wide"><span>Dirección</span><textarea rows={3} value={address} onChange={(event) => setAddress(event.target.value)} /></label>{error ? <div className="form-error wide">{error}</div> : null}<footer><button className="button button-secondary" onClick={onClose} type="button">Cancelar</button><button className="button button-primary" disabled={saving} type="submit">{saving ? "Guardando…" : "Guardar sucursal"}</button></footer></form></section></div>;
}

function QuickCompanyCreator({ kind, onCancel, onError, onSaved }: { kind: ExternalCompanyKind; onCancel: () => void; onError: (message: string) => void; onSaved: (company: ExternalCompany) => Promise<void> }) {
  const [code, setCode] = useState(""); const [name, setName] = useState(""); const [siteCode, setSiteCode] = useState(""); const [siteName, setSiteName] = useState(""); const [saving, setSaving] = useState(false);
  async function save() { if (!code.trim() || !name.trim()) { onError("Código y nombre de empresa son obligatorios."); return; } setSaving(true); onError(""); try { const result = await saveExternalCompany({ code, name, kind }); let company = result.company; if (siteCode.trim() && siteName.trim()) { const siteResult = await saveExternalCompanySite({ companyId: company.id, code: siteCode, name: siteName }); company = { ...company, sites: [siteResult.site] }; } await onSaved(company); } catch (cause) { onError(cause instanceof Error ? cause.message : "No fue posible crear la empresa."); setSaving(false); } }
  return <section className="quick-company-creator"><header><div><span>ALTA RÁPIDA</span><h4>Nueva {kind === "supplier" ? "empresa proveedora" : "empresa cliente"}</h4></div></header><div><label>Código<input value={code} onChange={(event) => setCode(event.target.value)} /></label><label>Nombre<input value={name} onChange={(event) => setName(event.target.value)} /></label><label>Sucursal inicial (opcional)<input value={siteName} onChange={(event) => setSiteName(event.target.value)} /></label><label>Código de sucursal<input value={siteCode} onChange={(event) => setSiteCode(event.target.value)} /></label></div><footer><button className="button button-secondary" onClick={onCancel} type="button">Cancelar</button><button className="button button-primary" disabled={saving} onClick={() => void save()} type="button">{saving ? "Creando…" : "Crear y seleccionar"}</button></footer></section>;
}

function UserTypesTable({ items }: { items: typeof userTypeCatalog[number][] }) {
  return <div className="access-table-wrap"><table className="access-table"><thead><tr><th>ID</th><th>Tipo de usuario</th><th>Cantidad inicial</th><th>Acceso base</th><th>Procesos visibles</th><th>Estado</th></tr></thead><tbody>{items.map((item) => <tr key={item.id}><td><code>{item.id}</code></td><td><strong>{item.name}</strong><small className="access-cell-detail">{item.description}</small></td><td>{item.initialCount}</td><td>{item.defaultAccess}</td><td>{item.processScope}</td><td><span className="status-badge status-open">{item.status}</span></td></tr>)}</tbody></table></div>;
}

function PermissionMatrix({ items }: { items: typeof permissionAreaCatalog[number][] }) {
  return <div className="access-table-wrap"><table className="access-table access-permissions-table"><thead><tr><th>ID</th><th>Función o permiso</th><th>Administrador</th><th>Usuario interno</th><th>Cliente</th><th>Proveedor</th></tr></thead><tbody>{items.map((item) => <tr key={item.id}><td><code>{item.id}</code></td><td><strong>{item.name}</strong></td><td><span className="access-value access-value-admin">{item.administrator}</span></td><td><span className="access-value access-value-user">{item.internalUser}</span></td><td><span className="access-value access-value-external">{item.customer}</span></td><td><span className="access-value access-value-external">{item.supplier}</span></td></tr>)}</tbody></table></div>;
}

function AccessRules({ items }: { items: typeof accessRuleCatalog[number][] }) {
  return <div className="access-rules-list">{items.map((item) => <article key={item.id}><code>{item.id}</code><p>{item.rule}</p><span className="permission-status">Obligatoria</span></article>)}</div>;
}

function AccessMetric({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: string; tone: "neutral" | "success" | "warning" | "danger" }) {
  return <div className={`metric metric-${tone}`}><span className="metric-icon">{icon}</span><div><strong>{value}</strong><span>{label}</span></div></div>;
}

function getInitials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toLocaleUpperCase("es-MX");
}
