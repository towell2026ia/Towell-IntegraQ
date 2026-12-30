// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { auditPerson, auditsForYear, createAuditOccurrence, emptyAuditDraft, nextAuditCode, type AuditOccurrence } from "@/lib/audit-data";
import { activeSession, type ActiveSession } from "@/lib/session-data";
import { AuditsModule } from "./audits-module";

vi.mock("@/hooks/use-external-companies", () => ({ useExternalCompanies: () => ({ companies: [] }) }));

const combined = "Auditoría de certificación / recertificación";
const vigilance = "Auditoría de vigilancia";
const button = (text: string) => [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === text)!;
const click = (text: string) => act(async () => button(text).click());
const choices = () => [...document.querySelectorAll(".audit-type-options button")];
let root: ReturnType<typeof createRoot>;

async function mount(occurrences: AuditOccurrence[] = [], options: Partial<ActiveSession> = {}) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const div = document.createElement("div");
  document.body.append(div);
  root = createRoot(div);
  const changed = vi.fn();
  function Workspace() {
    const [rows, setRows] = useState(occurrences);
    return <AuditsModule occurrences={rows} onOccurrencesChange={next => {changed(next); setRows(next);}}
      session={{...activeSession, workspaceMode:"demo",...options}} />;
  }
  await act(async () => root.render(<Workspace/>));
  return changed;
}

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const complete = {
  ...emptyAuditDraft(), title:"Evaluación de prueba", auditType:"surveillance" as const,
  origin:"annual_plan" as const, entityKind:"certifier" as const, organizationName:"Prueba",
  processIds:["P-08"], standards:["ISO 9001"], scope:"Proceso de prueba",
  scheduleType:"pending" as const,
  responsible:{...auditPerson(),mode:"manual" as const,name:"Responsable de prueba"}, participants:[],
};
const registered = createAuditOccurrence(complete, [], "Autor inicial", true, new Date("2026-11-15"), "AUD-2026-0042");

it("un administrador edita el mismo folio, puede cancelar la baja y lo retira desde el calendario", async () => {
  const changed = await mount([registered]);
  await click("Registro");
  await click("Editar");
  expect(document.querySelector("h2")?.textContent).toBe("Editar auditoría");
  expect(button("Guardar borrador")).toBeUndefined();
  expect(button("Crear auditoría")).toBeUndefined();
  await click(combined);
  await click("Guardar cambios");
  const [updated] = changed.mock.calls[0][0];
  expect(updated).toMatchObject({id:registered.id, code:registered.code, auditType:"certification",
    createdBy:"Autor inicial", createdAt:registered.createdAt, status:"pending_schedule"});
  expect(document.querySelectorAll(".audit-table tbody tr")).toHaveLength(1);
  expect(document.querySelector(".audit-table")?.textContent).toContain(combined);
  await click("Eliminar");
  expect(document.querySelector("dialog")?.textContent).toContain(registered.code);
  expect(document.querySelector("dialog")?.textContent).toContain(registered.title);
  await click("Cancelar");
  expect(document.querySelector("dialog")).toBeNull();
  expect(changed).toHaveBeenCalledTimes(1);
  await click("Calendario");
  expect(document.querySelector(".audit-calendar-detail")?.textContent).toContain(registered.code);
  await click("Eliminar");
  await click("Eliminar auditoría");
  const remaining = changed.mock.calls[1][0];
  expect(document.querySelector(".audit-calendar-detail")).toBeNull();
  expect(auditsForYear(remaining,2026)).toEqual([]);
  expect(nextAuditCode(remaining,2026)).toBe("AUD-2026-0043");
  await click("Registro");
  expect(document.querySelector(".audit-table")?.textContent).not.toContain(registered.code);
});

it("un gestor interno edita solo borradores y no puede eliminar registros", async () => {
  await mount([registered,createAuditOccurrence(complete, [], "Autor", false)], {
    userType:"Usuario interno",moduleActionPermissions:[{moduleId:"audits",action:"manage"}],
  });
  await click("Registro");
  const rows = document.querySelectorAll(".audit-table tbody tr");
  expect(rows[0].querySelector("button")).toBeNull();
  expect(rows[1].textContent).toContain("Editar");
  expect(button("Eliminar")).toBeUndefined();
});

it("guarda con la revisión leída, mantiene el registro si hay conflicto y elimina con la nueva revisión", async () => {
  const row = {id:registered.id,code:registered.code,updated_at:registered.updatedAt,payload:complete,revision:4};
  const writes: Array<{command:string;revision:number}> = [];
  vi.stubGlobal("fetch", async (url:string, init:RequestInit) => {
    if (url.includes("directory=1")) return Response.json({users:[],processes:[{id:"P-08",name:"Prueba"}]});
    if (url.includes("program?year")) return Response.json({year: new Date().getFullYear(),risks:[],resources:"",revision:1});
    if (init.method !== "POST") return Response.json([row]);
    const input = JSON.parse(String(init.body));
    writes.push(input);
    if (writes.length === 2) return Response.json({error:"La revisión ya cambió."},{status:409});
    return Response.json({...row,revision:input.revision+1,payload:input.payload});
  });
  await mount([], {workspaceMode:"production"});
  await click("Registro");
  await click("Editar");
  await click(combined);
  await click("Guardar cambios");
  expect(writes[0]).toMatchObject({command:"update",id:registered.id,revision:4,payload:{auditType:"certification"}});
  await click("Eliminar");
  await click("Eliminar auditoría");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("La revisión ya cambió");
  expect(document.querySelector(".audit-table")?.textContent).toContain(registered.code);
  await click("Eliminar");
  await click("Eliminar auditoría");
  expect(writes[2]).toMatchObject({command:"retire",id:registered.id,revision:5});
  expect(document.querySelector(".audit-table")?.textContent).not.toContain(registered.code);
});

it("permite al administrador retirar un borrador sin folio tras la confirmación", async () => {
  const changed = await mount([createAuditOccurrence(complete, [], "Autor", false)]);
  await click("Registro");
  await click("Eliminar");
  expect(document.querySelector("dialog code")).toBeNull();
  await click("Eliminar borrador");
  expect(changed).toHaveBeenCalledWith([]);
});

it("confirma dentro de la plataforma antes de salir del programa anual y permite seguir editando", async () => {
  vi.stubGlobal("fetch",vi.fn(async (url:string) => {
    const year = Number(new URL(url, "http://localhost").searchParams.get("year"));
    return Response.json(url.includes("/audits/program") ? {year, risks:[], resources:""} : []);
  }));
  await mount([], {workspaceMode:"production"});
  await click("Agregar fila");
  await click("Registro");
  expect(document.querySelector("dialog")?.textContent).toContain("Descartar");
  await click("Cancelar");
  expect(document.querySelector('textarea[aria-label="Riesgo u oportunidad 1"]')).toBeTruthy();
  await click("Registro");
  await click("Descartar cambios");
  expect(document.querySelector("dialog")).toBeNull();
  expect(document.querySelector(".audit-annual")).toBeNull();
});

it("ofrece seis tipos en el paso 01 y guarda vigilancia como selección única", async () => {
  const changed = await mount();
  await click("Nueva auditoría");
  expect(choices().map(el => el.textContent)).toEqual([
    "Auditoría interna", "Auditoría de cliente", combined, vigilance, "Auditoría de seguimiento", "Otra",
  ]);
  await click(combined);
  expect(button(combined).getAttribute("aria-pressed")).toBe("true");
  await click(vigilance);
  expect(choices().filter(el => el.getAttribute("aria-pressed") === "true")).toEqual([button(vigilance)]);
  await click("Guardar borrador");
  expect(changed).toHaveBeenCalledWith([expect.objectContaining({ auditType:"surveillance", code:"", status:"draft" })]);
});

it.each([
  ["recertification", "Auditoría de recertificación"],
  ["standard", "Auditoría de estándar"],
  ["other_external", "Otra auditoría externa"],
] as const)("permite retomar un borrador %s y conserva el registro anterior", async (auditType, label) => {
  const draft = createAuditOccurrence({...emptyAuditDraft(), auditType}, [], "Autor", false);
  const changed = await mount([draft]);
  await click("Registro");
  expect(document.querySelector(".audit-table")?.textContent).toContain(label);
  await click("Editar");
  expect(choices().map(el => el.textContent)).not.toContain(label);
  if (auditType === "recertification") {
    expect(button(combined).getAttribute("aria-pressed")).toBe("true");
  } else {
    expect(document.querySelector(".audit-rule-note")?.textContent).toContain(label);
    await click(combined);
    expect(document.querySelector(".audit-rule-note")).toBeNull();
  }
  await click("Guardar borrador");
  expect(changed).toHaveBeenCalledWith([expect.objectContaining({id:draft.id, auditType:"certification"})]);
  expect(draft.auditType).toBe(auditType);
});
