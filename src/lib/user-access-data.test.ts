import { describe, expect, it } from "vitest";

import {
  accountActions, accountOperations, accountPermissionGroups, changedModules, specificChanges,
  type UserAccessAccount,
  buildSessionFromAccount,
  createUserAccessAccount,
  derivePositionAccess,
} from "@/lib/user-access-data";

describe("organization-driven user access", () => {
  it("maps responsible positions to modifier access", () => {
    const access = derivePositionAccess("PU-12");
    expect(access?.documentAccess).toContainEqual({
      processId: "P-13",
      role: "modifier",
      inheritedFromPositionId: "PU-12",
    });
    expect(access?.assignedModuleIds).toContain("documents");
    expect(access?.assignedModuleIds).toContain("corrective-actions");
  });

  it("maps approving positions to authorizer access", () => {
    const access = derivePositionAccess("PU-02");
    expect(
      access?.documentAccess.find((item) => item.processId === "P-13")?.role,
    ).toBe("authorizer");
    expect(access?.assignedModuleIds).toContain("audits");
    expect(access?.assignedModuleIds).toContain("management-review");
  });

  it("maps participant and support positions to viewer access", () => {
    const access = derivePositionAccess("PU-16");
    expect(access?.documentAccess.every((item) => item.role === "viewer")).toBe(true);
  });

  it("requires an organigram position for internal and administrator accounts", () => {
    const shared = {
      id: "USR-NEW",
      fullName: "Usuario nuevo",
      email: "usuario@towell.test",
      createdAt: "2026-08-17T12:00:00.000Z",
    };
    expect(createUserAccessAccount({ ...shared, userType: "Usuario interno" })).toBeNull();
    expect(createUserAccessAccount({ ...shared, userType: "Administrador" })).toBeNull();
  });

  it("builds an internal session with position, processes, menus and document roles", () => {
    const account = createUserAccessAccount({
      id: "USR-TEJ-001",
      fullName: "Jefatura de Tejido",
      email: "tejido@towell.test",
      userType: "Usuario interno",
      positionId: "PU-12",
      createdAt: "2026-08-17T12:00:00.000Z",
    });
    expect(account).not.toBeNull();
    const session = buildSessionFromAccount(account!);
    expect(session.positionId).toBe("PU-12");
    expect(session.assignedProcessIds).toContain("P-13");
    expect(session.assignedModuleIds).toContain("documents");
    expect(session.assignedModuleIds).toContain("continuous-improvement");
    expect(session.continuousImprovementRole).toBe("submitter");
    expect(session.documentAccess?.find((item) => item.processId === "P-13")?.role).toBe("modifier");
  });

  it("uses positions loaded from Supabase when creating a user", () => {
    const positionCatalog = [{
      id: "PU-29",
      name: "supervisor de producción",
      level: 5,
      parentId: "PU-12",
      branch: "Operaciones",
      processLinks: [{ processId: "P-13", relationship: "participant" as const }],
    }];
    const account = createUserAccessAccount({
      id: "USR-SUP-001",
      fullName: "Usuario supervisor",
      email: "supervisor@towell.test",
      userType: "Usuario interno",
      positionId: "PU-29",
      positionCatalog,
      createdAt: "2026-09-09T12:00:00.000Z",
    });
    expect(account).toMatchObject({
      positionId: "PU-29",
      positionName: "supervisor de producción",
      assignedProcessIds: ["P-13"],
    });
  });

  it("assigns the continuous improvement manager role without creating a new user type", () => {
    const account = createUserAccessAccount({
      id: "USR-MC-001",
      fullName: "Responsable de mejora",
      email: "mejora@towell.test",
      userType: "Usuario interno",
      positionId: "PU-16",
      continuousImprovementRole: "manager",
      createdAt: "2026-08-17T12:00:00.000Z",
    });
    expect(account?.continuousImprovementRole).toBe("manager");
    expect(account?.assignedModuleIds).toContain("continuous-improvement");
  });

  it("preserves indicator capture independently from a viewer document role", () => {
    const account = createUserAccessAccount({
      id: "USR-KAREN",
      fullName: "Karen",
      email: "karen@towell.test",
      userType: "Usuario interno",
      positionId: "PU-16",
      documentAccess: [{
        processId: "P-08",
        role: "viewer",
        inheritedFromPositionId: "PU-16",
      }],
      moduleActionPermissions: [{ moduleId: "indicators", action: "update" }],
      createdAt: "2026-10-07T12:00:00.000Z",
    });

    expect(account?.documentAccess[0]?.role).toBe("viewer");
    expect(account?.moduleActionPermissions).toEqual(expect.arrayContaining([
      { moduleId: "indicators", action: "view" },
      { moduleId: "indicators", action: "update" },
    ]));
    expect(account?.assignedModuleIds).toContain("indicators");
  });

  it("keeps an external customer on one company portal", () => {
    const account = createUserAccessAccount({
      id: "EXT-CLI-002",
      fullName: "Contacto cliente",
      email: "cliente@example.test",
      userType: "Cliente",
      companyId: "customer-002",
      companyName: "Cliente exportación B",
      createdAt: "2026-08-17T12:00:00.000Z",
    });
    const session = buildSessionFromAccount(account!);
    expect(session.assignedModuleIds).toEqual(["customer-portal"]);
    expect(session.assignedProcessIds).toEqual([]);
    expect(session.externalParty?.companyId).toBe("customer-002");
  });

  it("preserves the optional site scope for an external supplier", () => {
    const account = createUserAccessAccount({
      id: "EXT-PROV-001",
      fullName: "Responsable planta A",
      email: "planta-a@example.test",
      userType: "Proveedor",
      companyId: "company-anahuac",
      companyName: "Anáhuac",
      siteId: "site-035-a",
      siteCode: "035-A",
      siteName: "Planta Algodón anillo",
      createdAt: "2026-10-08T12:00:00.000Z",
    });
    const session = buildSessionFromAccount(account!);
    expect(session.externalParty).toMatchObject({ companyId: "company-anahuac", siteId: "site-035-a", siteCode: "035-A" });
  });
});

describe("Usuarios y acceso · IQ-UX-05", () => {
  const subject: UserAccessAccount = {
    ...createUserAccessAccount({
      id:"USR-LOCAL",fullName:"Cuenta de prueba",email:"local@example.invalid",
      userType:"Usuario interno",positionId:"PU-12",createdAt:"2026-12-17",
    })!,
    authUserId:"target", stateManaged:true, confirmed:true,
    assignedModuleIds:["suppliers"], moduleActionPermissions:[{moduleId:"suppliers",action:"update"}],
    permissionBasis:{
      "proveedores.acceder":{inherited:true,available:true},
      "proveedores.ver":{inherited:true,available:true},
      "proveedores.editar":{inherited:true,available:true},
      "rncp.cerrar_rncp":{inherited:false,available:true},
      "rncp.editar_rncp":{inherited:true,available:true},
    },
    specificPermissions:{"proveedores.editar":false,"rncp.cerrar_rncp":true},
  };
  const groups = (a=subject, decisions=a.specificPermissions!) =>
    accountPermissionGroups(a,a.userType,accountActions(a),decisions);

  it("combines equivalent controls and preserves inheritance, denials and dependencies", () => {
    const all = groups();
    expect(new Set(all.map(g=>g.id)).size).toBe(all.length);
    const suppliers = all.find(g=>g.id==="suppliers")!.rows;
    expect(suppliers.filter(r=>r.action?.action==="update")).toHaveLength(1);
    expect(suppliers.find(r=>r.specific==="proveedores.acceder")?.enabled).toBe(true);
    expect(suppliers.find(r=>r.specific==="proveedores.editar")?.enabled).toBe(false);
    expect(suppliers.find(r=>r.specific==="rncp.cerrar_rncp")?.enabled).toBe(true);
    const denied = groups(subject,{...subject.specificPermissions,"proveedores.ver":false});
    expect(denied.flatMap(g=>g.rows).find(r=>r.specific==="rncp.cerrar_rncp")).toMatchObject({enabled:false,disabled:true});
    expect(groups({...subject,status:"inactive"}).flatMap(g=>g.rows).every(r=>!r.enabled && r.disabled)).toBe(true);
  });

  it("sends no unchanged assignments and only resets a selected exception", () => {
    const before = subject.specificPermissions!;
    expect(specificChanges(before,{...before})).toEqual({decisions:{},inherit:[]});
    expect(specificChanges(before,{"rncp.cerrar_rncp":true})).toEqual({decisions:{},inherit:["proveedores.editar"]});
    expect(specificChanges(before,{...before,"usuarios.ver":false})).toEqual({decisions:{"usuarios.ver":false},inherit:[]});
    const actions=accountActions(subject);
    expect(changedModules(actions,[...actions].reverse())).toEqual([]);
    expect(changedModules(actions,[...actions,{moduleId:"forms",action:"view"}])).toEqual(["forms"]);
  });

  it("limits actions by actor, state and explicit authorization", () => {
    const session = {...buildSessionFromAccount(subject),authUserId:"actor",userType:"Administrador" as const,
      specificPermissions:{"usuarios.ver":true,"usuarios.editar":true,"usuarios.administrar_permisos":true,
        "usuarios.bloquear":true,"usuarios.desbloquear":true,"usuarios.desactivar":false,"usuarios.reactivar":true}};
    expect(accountOperations(subject,session)).toEqual(["bloquear"]);
    expect(accountOperations({...subject,status:"inactive",blocked:true},session)).toEqual(["desbloquear"]);
    expect(accountOperations({...subject,status:"inactive"},session)).toEqual(["reactivar"]);
    expect(accountOperations(subject,{...session,authUserId:"target"})).toEqual([]);
    expect(accountOperations(subject,{...session,userType:"Usuario interno"})).toEqual([]);
    expect(accountOperations({...subject,stateManaged:false},session)).toEqual([]);
  });
});
