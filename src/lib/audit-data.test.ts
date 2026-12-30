import { describe, expect, it } from "vitest";

import {
  auditPerson,
  auditTeam,
  auditsForYear,
  auditProgramBook,
  validAuditProgram,
  validateTeam,
  withAuditTeam,
  auditOccupiesDate,
  auditOccursInPeriod,
  auditPeriodicLabel,
  auditScheduleBounds,
  createAuditOccurrence,
  determineInitialAuditStatus,
  emptyAuditDraft,
  findPossibleDuplicates,
  initialAuditOccurrences,
  nextAuditCode,
  normalizeAuditRules,
  validateAuditDraft,
} from "./audit-data";

describe("Programa de auditoría", () => {
  const account = {id:"u1", name:"Prueba equipo", organization:"Prueba", position:"Responsable"};
  const manual = {...auditPerson(),mode:"manual" as const, name:"Persona externa",role:"Observador",email:"prueba@example.org"};
  const assigned = auditPerson(account);
  const draft = withAuditTeam(emptyAuditDraft(),manual,[assigned,{...manual,name:"Persona adicional"}]);

  it("preserva nombres y funciones sin incorporar a personas libres como cuentas", () => {
    expect(draft.responsibleUserId).toBe("");
    expect(draft.participantIds).toEqual(["u1"]);
    expect(draft.participantNames).toEqual([account.name,"Persona adicional"]);
    expect(validateTeam(draft,true,[account])).toEqual({});
    expect(validateAuditDraft(draft,true)).not.toHaveProperty("responsibleUserId");
    const saved = createAuditOccurrence(draft,[],"Autor",false);
    expect(saved.code).toBe("");
    expect(auditTeam(JSON.parse(JSON.stringify(saved))).responsible).toEqual(manual);
    const changed = withAuditTeam(draft,assigned,[]);
    expect(changed.participantNames).toEqual([]);
    expect(changed.responsibleUserId).toBe("u1");
    expect(draft.participants).toHaveLength(2);
  });

  it("rechaza alteraciones de identidad, duplicados, cuentas inactivas y correos inválidos", () => {
    expect(validateTeam(draft,true,[])).toHaveProperty("participant0");
    expect(validateTeam(draft,true,[{...account,position:"Otro"}])).toHaveProperty("participant0");
    expect(validateTeam(withAuditTeam(draft,assigned,[assigned]),true,[account])).toHaveProperty("participant0");
    for (const change of [{name:" "},{userId:"u1"},{email:"dato incorrecto"}]) {
      expect(validateTeam(withAuditTeam(draft,{...manual,...change},[]),true)).toHaveProperty("responsibleUserId");
    }
    expect(validateTeam(withAuditTeam(draft,{...manual,email:""},[]),true)).toEqual({});
  });

  it("no reinterpreta asignaciones históricas ni incorpora borradores al programa anual", () => {
    const prior = {...emptyAuditDraft(),responsibleName:"Titular histórico",responsibleUserId:"old",
      participantIds:["team-hr"],participantNames:["Original"],startDate:"2026-01-03",scheduleType:"exact" as const};
    const audit = createAuditOccurrence(prior,[],"Autor",true);
    expect(auditTeam(audit).participants[0].name).toBe("Original");
    expect(auditsForYear([audit,createAuditOccurrence(prior,[],"Autor",false)],2026)).toEqual([audit]);
    expect(auditsForYear([audit],2025)).toEqual([]);
    const periodic = {...audit,scheduleType:"periodic" as const,periodicStart:"2025-04",periodicEndMode:"until" as const,periodicUntil:"2026-05"};
    expect(auditsForYear([periodic],2026)).toHaveLength(1);
    expect(auditsForYear([periodic],2027)).toEqual([]);
  });

  it("recupera el Excel anual con filas, recursos y saltos de línea, sin borradores ni fórmulas",async () => {
    const xlsx=await import("xlsx");
    const annual={year:2026,revision:1,risks:[{risk:"=1+2",action:"Probar"}],resources:"Personal\nSala"};
    const draft={...emptyAuditDraft(),title:"Sin confirmar",scheduleType:"exact" as const,startDate:"2026-10-15"};
    const book=auditProgramBook(xlsx.utils,annual,[createAuditOccurrence(draft,[],"Actor",false),
      createAuditOccurrence({...draft,title:"Confirmada"},[],"Actor",true)]);
    const bytes=xlsx.write(book,{bookType:"xlsx",type:"buffer"});
    const restored=xlsx.read(bytes,{type:"buffer"}).Sheets["Programa 2026"];
    const values=xlsx.utils.sheet_to_json(restored,{header:1}).flat();
    expect(values).toContain("Confirmada");
    expect(values).not.toContain("Sin confirmar");
    expect(values).toContain("=1+2");
    expect(values).toContain("Probar");
    expect(values).toContain("Personal\nSala");
    expect(restored.A6.f).toBeUndefined();
  });

  it("valida riesgos, acciones, año y recursos sin completar datos ausentes", () => {
    const annual = {year:2026, revision:0, risks:[{risk:"Demora",action:"Reprogramar"}],resources:"Tiempo\nEquipo"};
    expect(validAuditProgram(annual)).toBe(true);
    expect(validAuditProgram({...annual,risks:[],resources:""})).toBe(true);
    for (const change of [{year:1},{revision:-1},{resources:"a".repeat(20001)},{risks:[{risk:""}]}]) {
      expect(validAuditProgram({...annual,...change} as typeof annual)).toBe(false);
    }
  });
});

describe("audit occurrence rules", () => {
  it("detecta coincidencias de certificación con recertificaciones históricas y separa vigilancia", () => {
    const draft = {
      ...emptyAuditDraft(),
      auditType: "certification" as const,
      organizationName: "Certificadora de prueba",
      startDate: "2027-03-02",
    };
    const prior = createAuditOccurrence({...draft, auditType:"recertification"}, [], "Autor", true);
    expect(findPossibleDuplicates(draft, [prior])).toEqual([prior]);
    expect(findPossibleDuplicates({...draft, auditType:"surveillance"}, [prior])).toEqual([]);
    expect(prior.auditType).toBe("recertification");
  });

  it("forces customer audits to notice origin without recurrence", () => {
    const normalized = normalizeAuditRules({
      ...emptyAuditDraft(),
      auditType: "customer",
      origin: "recurrence",
      recurrence: "yes",
    });
    expect(normalized.origin).toBe("notice");
    expect(normalized.recurrence).toBe("no");
    expect(normalized.entityKind).toBe("customer");
  });

  it("requires confirmation fields but allows incomplete drafts", () => {
    const draft = emptyAuditDraft();
    expect(validateAuditDraft(draft, false)).toEqual({});
    expect(validateAuditDraft(draft, true)).toMatchObject({
      auditType: expect.any(String),
      responsibleUserId: expect.any(String),
      processIds: expect.any(String),
    });
  });

  it("derives the initial schedule status", () => {
    expect(determineInitialAuditStatus({ ...emptyAuditDraft(), scheduleType: "pending" }, true)).toBe("pending_schedule");
    expect(determineInitialAuditStatus({ ...emptyAuditDraft(), scheduleType: "window", windowStart: "2026-09-01", windowEnd: "2026-09-30" }, true, "2026-09-14")).toBe("window_open");
    expect(determineInitialAuditStatus(emptyAuditDraft(), false)).toBe("draft");
  });

  it("models recurring audits by month-based periods", () => {
    const periodic = normalizeAuditRules({
      ...emptyAuditDraft(),
      origin: "annual_plan",
      scheduleType: "periodic",
      periodicFrequency: "quarterly",
      periodicStart: "2026-09",
      periodicEndMode: "count",
      periodicCount: 4,
    });
    expect(periodic.recurrence).toBe("yes");
    expect(auditOccursInPeriod(periodic, "2026-09")).toBe(true);
    expect(auditOccursInPeriod(periodic, "2026-10")).toBe(false);
    expect(auditOccursInPeriod(periodic, "2027-06")).toBe(true);
    expect(auditOccursInPeriod(periodic, "2027-09")).toBe(false);
    expect(auditPeriodicLabel(periodic)).toContain("Trimestral");
  });

  it("does not allow periodic scheduling for notice audits", () => {
    const notice = normalizeAuditRules({ ...emptyAuditDraft(), origin: "notice", scheduleType: "periodic" });
    expect(notice.scheduleType).toBe("exact");
    expect(notice.recurrence).toBe("no");
  });

  it("generates a unique yearly audit code", () => {
    expect(nextAuditCode(initialAuditOccurrences, 2026)).toBe("AUD-2026-0039");
  });

  it("detects matching customer, standard and overlapping dates", () => {
    const draft = {
      ...emptyAuditDraft(),
      auditType: "customer" as const,
      customerId: "walmart",
      standards: ["FCCA"],
      scheduleType: "range" as const,
      startDate: "2026-11-13",
      endDate: "2026-11-14",
    };
    expect(findPossibleDuplicates(draft, initialAuditOccurrences).map((audit) => audit.code)).toContain("AUD-2026-0037");
  });

  it("exposes schedule bounds for calendar ranges and windows", () => {
    const windowAudit = initialAuditOccurrences.find((audit) => audit.scheduleType === "window");
    expect(windowAudit).toBeDefined();
    expect(auditScheduleBounds(windowAudit!)).toEqual(["2026-10-01", "2026-11-30"]);
    expect(auditOccupiesDate(windowAudit!, "2026-10-18")).toBe(true);
    expect(auditOccupiesDate(windowAudit!, "2026-12-01")).toBe(false);
  });

  it("creates an immutable occurrence snapshot", () => {
    const occurrence = createAuditOccurrence({ ...emptyAuditDraft(), title: "Prueba" }, [], "Administrador", false, new Date("2026-09-14T12:00:00Z"));
    expect(occurrence).toMatchObject({ code: "", status: "draft", createdBy: "Administrador" });
  });
});
