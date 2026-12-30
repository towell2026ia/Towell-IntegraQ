import { describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { filterMatrix, MatrixListCache, matrixRegisterRows } from "@/hooks/use-rncp-matrix";
import { buildMatrixDashboard, deriveLifecycle, responseDeadline } from "./analytics";
import { generateSupplierAlerts, minimizeDefectText, semanticAlerts } from "./alerts";
import { canonicalSupplierCode, parseHistoricalMatrix, reconcileSupplier } from "./import";
import { defaultAlertRules, emptyMatrixFilters, type MatrixReport } from "./model";
import { deliverPlanned, notificationTemplate, planNotifications } from "./notifications";
import { missingResponseRequirements, type ResponseContent } from "./response";
import { parsePdfRncpIdentity, readRncpPdf } from "./pdf";
import { validRncpFileSignature } from "./file-signature";
import { selectedAlertPeriod } from "./alert-period";
import { uploadRncpEvidence } from "../rncp-data";

const now = "2026-11-05T18:00:00Z";
function report(patch: Partial<MatrixReport> = {}): MatrixReport {
  return { id: "r1", folio: "RNCP0001", organizationId: "org-a", supplierId: "supplier-a", supplierName: "Test supplier", supplierCode: "PR00001", reportDate: "2026-11-01", material: "Hilo", defect: "Hilo con defecto visible", actionType: "Contención", origin: "native", historicalStatus: null,
    notifiedAt: "2026-11-01T18:00:00Z", responseDeadline: "2026-11-08T18:00:00Z", firstValidProgressAt: null, completeSubmittedAt: null, validatedAt: null, closedAt: null, validationOutcome: null, requirementsComplete: false, missingRequirements: ["Plan"], deletedAt: null, originalFiles: [], ...patch };
}
const history = (id: string, patch: Partial<MatrixReport> = {}) => report({ id, folio: `RNCP${id}`, origin: "historical", historicalStatus: "Cerrado", notifiedAt: null, responseDeadline: null, ...patch });

describe("verified RNCP lifecycle", () => {
  it("starts the seven calendar days at actual notification, preserving time", () => expect(responseDeadline("2026-10-29T12:30:00-06:00")).toBe("2026-11-05T18:30:00.000Z"));
  it("does not start a clock at report creation or submission", () => expect(deriveLifecycle(report({ notifiedAt: null }), now)).toMatchObject({ state: "draft", deadline: null, timeliness: "unknown" }));
  it("is in process at exactly 24 hours and unattended afterwards", () => { expect(deriveLifecycle(report(), "2026-11-02T18:00:00Z").state).toBe("in_process"); expect(deriveLifecycle(report(), "2026-11-02T18:00:00.001Z").state).toBe("unattended"); });
  it("a valid partial response is in process without resetting the deadline", () => expect(deriveLifecycle(report({ firstValidProgressAt: now }), now)).toMatchObject({ state: "in_process", deadline: "2026-11-08T18:00:00.000Z" }));
  it("distinguishes late without response and late with incomplete progress", () => { expect(deriveLifecycle(report(), "2026-11-08T18:00:00Z")).toMatchObject({ state: "late", lateReason: "no_response" }); expect(deriveLifecycle(report({ firstValidProgressAt: now }), "2026-11-09T18:00:00Z").lateReason).toBe("incomplete"); });
  it("complete delivery requires validation, never automatic closure", () => expect(deriveLifecycle(report({ completeSubmittedAt: now, requirementsComplete: true, validationOutcome: "pending" }), now)).toMatchObject({ state: "validation", timeliness: "within_deadline" }));
  it("late complete delivery is in validation while retaining late timeliness", () => expect(deriveLifecycle(report({ completeSubmittedAt: "2026-11-09T18:00:00Z", requirementsComplete: true, validationOutcome: "pending" }), "2026-11-10T18:00:00Z")).toMatchObject({ state: "validation", timeliness: "late", lateReason: null }));
  it("rejection returns to process before deadline and late after it", () => { const r = report({ firstValidProgressAt: now, completeSubmittedAt: now, requirementsComplete: true, validationOutcome: "rejected" }); expect(deriveLifecycle(r, now).state).toBe("in_process"); expect(deriveLifecycle(r, "2026-11-10T18:00:00Z").state).toBe("late"); });
  it("closure requires accepted validation and records actual closure", () => expect(deriveLifecycle(report({ closedAt: now, validationOutcome: "accepted", completeSubmittedAt: now, requirementsComplete: true }), now).state).toBe("closed"));
  it.each(["Cerrado", "Tarde", "En Proceso"])("preserves historical %s without invented dates or timeliness", historicalStatus => expect(deriveLifecycle(history("1", { historicalStatus }), now)).toMatchObject({ chartStatus: historicalStatus, deadline: null, timeliness: "unknown", historical: true }));
  it("rejects inconsistent stored deadlines", () => expect(() => deriveLifecycle(report({ responseDeadline: now }), now)).toThrow("vencimiento"));
});

describe("one filtered cohort drives all five charts and KPI", () => {
  const records = [history("1", { reportDate: "2026-10-01" }), history("2", { reportDate: "2026-10-04" }), history("3", { reportDate: "2025-10-01", supplierId: "supplier-b" }), history("4", { reportDate: "2026-10-01", material: "Colorantes", supplierId: "supplier-b" }), history("5", { deletedAt: now })];
  it("applies year, month, day, material, supplier, status and search together", () => { const d = buildMatrixDashboard(records, { ...emptyMatrixFilters, year: "2026", month: "10", day: "01", material: "Hilo", supplierId: "supplier-a", state: "closed", search: "rncp1" }, now); expect(d.reports.map(r => r.id)).toEqual(["1"]); expect(d.metrics.total).toBe(1); expect(d.byMaterial[0].count).toBe(1); expect(d.byStatus[0].count).toBe(1); expect(d.bySupplier[0].count).toBe(1); expect(d.byDate).toEqual([{ date: "2026-10-01", count: 1 }]); });
  it("preserves gaps instead of inventing daily zero measurements", () => { const d = buildMatrixDashboard(records, { ...emptyMatrixFilters, from: "2026-10-01", to: "2026-10-04" }, now); expect(d.byDate).toEqual([{ date: "2026-10-01", count: 2 }, { date: "2026-10-04", count: 1 }]); });
  it("includes every supplier once and ends Pareto at 100%", () => { const d = buildMatrixDashboard(records, emptyMatrixFilters, now); expect(d.metrics.total).toBe(4); expect(d.bySupplier.reduce((n, s) => n + s.count, 0)).toBe(4); expect(d.bySupplier.at(-1)?.cumulativePercent).toBe(100); expect(d.metrics.responseCompliance).toBeNull(); });
  it("distinguishes operational state from compliance and excludes unknowable history", () => { const d = buildMatrixDashboard([history("h", { historicalStatus: "Tarde" }), report({ completeSubmittedAt: now, requirementsComplete: true }), report({ id: "late", notifiedAt: "2026-10-01T18:00:00Z", responseDeadline: "2026-10-08T18:00:00Z" }), report({ id: "pending" })], emptyMatrixFilters, now); expect(d.metrics).toMatchObject({ total: 4, historical: 1, measurable: 2, timely: 1, responseCompliance: 50, overdueNoResponse: 1 }); });
  it("compares a complete calendar month instead of the first and last incident dates", () => expect(selectedAlertPeriod({ ...emptyMatrixFilters, year: "2026", month: "10" }, records, now)).toMatchObject({ from: "2026-10-01", to: "2026-10-31", allowComparison: true }));
  it("does not compare discontinuous months across years as one continuous period", () => expect(selectedAlertPeriod({ ...emptyMatrixFilters, month: "10" }, records, now)?.allowComparison).toBe(false));
  it("does not show alert folios outside the selected cohort", () => { const rows = [1,2,3].map(n=>history(String(n))); expect(generateSupplierAlerts(rows, now, {}, {}, { from:"2026-11-01",to:"2026-11-05",currentIds:["1"] })).toEqual([]); });
});

describe("official import, explicit reconciliation, PDF identity", () => {
  function workbook(folios = ["RNCP0001", "RNCP0002"]) { const sheet = XLSX.utils.aoa_to_sheet([[], [], [], [], ["#", "Fecha", "Folio RNCP", "Materia Prima", "Proveedor", "Número de Proveedor", "Descripción del defecto", "Acción", "Estatus"], ...folios.map((folio, i) => [i + 1, 46300 + i, folio, "Hilo", "Test supplier", "PR00001", "Defecto original", "Acción original", "Cerrado"])]); const w = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(w, sheet, "MATRIZ"); return XLSX.write(w, { type: "buffer", bookType: "xlsx" }); }
  it("enumerates actual RNCP rows while preserving raw cell values", () => { const rows = parseHistoricalMatrix(workbook(), "test", 2, "test"); expect(rows).toHaveLength(2); expect(rows[0].original[1]).toBe(46300); expect(rows[0].original[5]).toBe("PR00001"); });
  it("rejects a different source hash before parsing", () => expect(() => parseHistoricalMatrix(new Uint8Array(), "wrong")).toThrow("fuente"));
  it("rejects partial imports and repeated folios", () => { expect(() => parseHistoricalMatrix(workbook(), "test", 226, "test")).toThrow("226"); expect(() => parseHistoricalMatrix(workbook(["RNCP0001", "RNCP0001"]), "test", 2, "test")).toThrow("duplicados"); });
  it("normalizes official supplier codes without guessing ambiguous ownership", () => { expect(canonicalSupplierCode("PR00015")).toBe("15"); const suppliers = [{ id: "a", name: "A", code: "015", active: true }, { id: "b", name: "B", code: "PR15", active: true }]; expect(reconcileSupplier({ supplierCode: "15", supplierName: "A" }, suppliers)).toMatchObject({ pending: true, supplierId: null }); });
  it("uses unique exact names only, never fuzzy inferred matches", () => { const suppliers = [{ id: "a", name: "Árbol Textil", code: "A", active: true }]; expect(reconcileSupplier({ supplierCode: "", supplierName: "Arbol Textil" }, suppliers).supplierId).toBe("a"); expect(reconcileSupplier({ supplierCode: "", supplierName: "Arbol" }, suppliers).pending).toBe(true); });
  it("requires PDF content identity and flags conflicting filename", () => { expect(parsePdfRncpIdentity("Folio RNCP0228 Proveedor PR02253", "RNCP0228.pdf")).toMatchObject({ folio: "RNCP0228", supplierCode: "PR02253", ambiguous: false }); expect(parsePdfRncpIdentity("RNCP0228 PR02253", "RNCP0229.pdf").ambiguous).toBe(true); expect(parsePdfRncpIdentity("sin identificadores", "RNCP0228.pdf").ambiguous).toBe(true); });
  it("reads actual PDF text without modifying the original bytes", async () => { const { jsPDF } = await import("jspdf"); const pdf = new jsPDF(); pdf.text("RNCP0228 Proveedor PR02253", 10, 20); const bytes = new Uint8Array(pdf.output("arraybuffer")), original = new Uint8Array(bytes); expect(parsePdfRncpIdentity(await readRncpPdf(bytes), "RNCP0228.pdf")).toMatchObject({ folio: "RNCP0228", supplierCode: "PR02253", ambiguous: false }); expect(bytes).toEqual(original); });
  it("rejects renamed arbitrary bytes and empty attachments", async () => { expect(validRncpFileSignature(new TextEncoder().encode("fake.pdf"), "application/pdf")).toBe(false); expect(validRncpFileSignature(new Uint8Array(), "image/png")).toBe(false); expect(validRncpFileSignature(new Uint8Array([137,80,78,71,13,10,26,10]), "image/png")).toBe(true); await expect(readRncpPdf(new TextEncoder().encode("not-a-pdf"))).rejects.toThrow("PDF válido"); });
});

describe("real response requirements", () => {
  it("rejects evidence larger than the Netlify-safe binary limit before making a request", async () => { const fetch = vi.spyOn(globalThis,"fetch").mockRejectedValue(new Error("Unexpected network")); try { await expect(uploadRncpEvidence("action",new File([new Uint8Array(4*1024*1024+1)],"oversized.pdf"))).rejects.toThrow("4 MB"); expect(fetch).not.toHaveBeenCalled(); } finally { fetch.mockRestore(); } });
  const content: ResponseContent = { reportId: "r", actionId: "a", rootCause: "Causa verificada", actionPlan: "Acción verificable", containment: "", commitments: "Compromiso", documentTypes: { Plan: "f" }, evidence: [{ fileId: "f", actionId: "a", reportId: "r", sha256: "a".repeat(64), sizeBytes: 100, deleted: false }] };
  it("allows complete valid requirements and enforces optional containment", () => { expect(missingResponseRequirements(content, { containment: false, documents: ["Plan"] })).toEqual([]); expect(missingResponseRequirements(content, { containment: true, documents: [] })).toContain("Contención"); });
  it.each([{ sizeBytes: 0 }, { deleted: true }, { actionId: "foreign" }, { reportId: "foreign" }, { sha256: "invalid" }])("rejects empty, retired, foreign or unverifiable evidence %j", patch => expect(missingResponseRequirements({ ...content, evidence: [{ ...content.evidence[0], ...patch }] }, { containment: false, documents: ["Plan"] })).toContain("Evidencias documentales"));
  it("does not count duplicate files as a complete response", () => expect(missingResponseRequirements({ ...content, evidence: [...content.evidence, { ...content.evidence[0], fileId: "f2" }] }, { containment: false, documents: [] })).toContain("Evidencias duplicadas"));
});

describe("safe notification planning", () => {
  it("creates stable event/recipient keys and no historical notices", () => { expect(planNotifications(history("1"), now)).toEqual([]); expect(planNotifications(report(), now)).toEqual(planNotifications(report(), now)); expect(new Set(planNotifications(report(), now).map(n => n.dedupeKey)).size).toBe(2); });
  it("does not send for closed records or before the first 24 hours", () => { expect(planNotifications(report(), "2026-11-02T18:00:00Z")).toEqual([]); expect(planNotifications(report({ closedAt: now, validationOutcome: "accepted" }), now)).toEqual([]); });
  it("routes supplier and inspector to separate authorized entry points", () => { expect(notificationTemplate(report(), "overdue", now, "https://example.test", "supplier").text).toContain("#supplier-portal"); expect(notificationTemplate(report(), "validation", now, "https://example.test").text).toContain("#suppliers"); });
  it("requires independent real-email authorization and confirmed recipients", async () => { const send = vi.fn(); const input = { authorized: false, recipient: { email: "controlled@example.test", confirmed: true, role: "supplier" as const }, key: "k", template: { subject: "s", text: "t" }, transport: { send } }; expect(await deliverPlanned(input)).toEqual({ status: "disabled" }); expect(await deliverPlanned({ ...input, authorized: true, recipient: { ...input.recipient, confirmed: false } })).toEqual({ status: "pending_recipient" }); expect(send).not.toHaveBeenCalled(); });
});

describe("explainable supplier alerts with isolated AI suggestions", () => {
  const period = { from: "2026-11-01", to: "2026-11-05" };
  const rows = [1, 2, 3].map(n => history(String(n)));
  it("confirms exact recurrence only within the same supplier/material", () => { expect(generateSupplierAlerts(rows, now, {}, {}, period).some(a => a.type === "recurrence")).toBe(true); expect(generateSupplierAlerts(rows.map((r, i) => ({ ...r, supplierId: String(i) })), now, {}, {}, period)).toEqual([]); });
  it("never infers late responses from historical Tarde categories", () => expect(generateSupplierAlerts(rows.map(r => ({ ...r, historicalStatus: "Tarde" })), now, {}, {}, period).some(a => a.type === "deadline")).toBe(false));
  it("compares equal-length periods and requires sufficient baseline", () => { const baseline = rows.map((r, i) => ({ ...r, id: `b${i}`, reportDate: "2026-10-30" })); const current = [1, 2, 3, 4, 5].map(n => history(String(n))); expect(generateSupplierAlerts([...baseline, ...current], now, defaultAlertRules, {}, period).find(a => a.type === "increase")?.explanation).toContain("+66.7%"); expect(generateSupplierAlerts(current, now, {}, {}, period).some(a => a.type === "increase")).toBe(false); });
  it("retains administrator dismissal against the exact stable source cohort", () => { const a = generateSupplierAlerts(rows, now, {}, {}, period)[0]; expect(generateSupplierAlerts(rows, now, {}, { [a.key]: { decision: "dismissed", reason: "Problems differ", actorId: "admin", reviewedAt: now } }, period)[0].review?.decision).toBe("dismissed"); });
  it("groups equivalent wording as suggestions, never trusts invented identifiers", async () => { const group = vi.fn().mockResolvedValue([{ ids: ["r0", "r1"], explanation: "Untrusted model text" }, { ids: ["r0", "invented"], explanation: "" }]); const r = await semanticAlerts([history("1", { defect: "Hilo roto" }), history("2", { defect: "Rotura en hilo" })], { group }, true, period); expect(r.status).toBe("available"); expect(r.alerts).toHaveLength(1); expect(r.alerts[0]).toMatchObject({ certainty: "suggested", reportIds: ["1", "2"] }); expect(r.alerts[0].explanation).not.toContain("Untrusted"); expect(JSON.stringify(group.mock.calls)).not.toContain("Test supplier"); });
  it("does not mix suppliers or send anything without explicit consent", async () => { const group = vi.fn().mockResolvedValue([]); await semanticAlerts([history("1"), history("2", { supplierId: "b" })], { group }, true, period); await semanticAlerts(rows, { group }, false, period); expect(group).not.toHaveBeenCalled(); });
  it("does not infer equivalence across different materials", async () => { const group=vi.fn().mockResolvedValue([]); await semanticAlerts([history("1"),history("2",{material:"Colorantes"})],{group},true,period);expect(group).not.toHaveBeenCalled(); });
  it("AI failure leaves deterministic calculations available", async () => { expect((await semanticAlerts(rows, { group: async () => { throw Error("offline"); } }, true, period)).status).toBe("unavailable"); expect(buildMatrixDashboard(rows).metrics.total).toBe(3); });
  it("minimizes emails and numeric references before any authorized AI call", () => expect(minimizeDefectText("Defecto contacto test@example.test teléfono 5551234567")).not.toMatch(/test@|5551234567/));
});

describe("session-scoped RNCP filters", () => {
  const all = [history("01"), history("02"), history("03", { material: "Avíos", historicalStatus: "Tarde" })];
  function baseline() {
    return { ...buildMatrixDashboard(all, emptyMatrixFilters, now),
      settings: { alertRules: defaultAlertRules, inspectorIds: [], emailEnabled: false, semanticAiApproved: false, followupEnabled: false },
      settingsRevision: 1, reviewsRevision: 1, isInspector: false, aiConfigured: false, notificationsEnabled: false };
  }
  it("keeps the global options and exactly the same filtered rows, metrics and series as the server", () => {
    const base = baseline();
    for (const filters of [{...emptyMatrixFilters, search: "RNCP03"}, {...emptyMatrixFilters, year: "2026", material: "Hilo"}, {...emptyMatrixFilters, state: "closed"}]) {
      const expected = buildMatrixDashboard(all, filters, now);
      const { result } = filterMatrix(base, filters);
      expect(result.reports).toEqual(expected.reports);
      expect(result.metrics).toEqual(expected.metrics);
      expect([result.byStatus,result.byMaterial,result.bySupplier,result.byDate]).toEqual([expected.byStatus,expected.byMaterial,expected.bySupplier,expected.byDate]);
      expect(result.sourceCount).toBe(all.length);
      expect(result.options).toEqual(base.options);
    }
  });
  it("reconciles issue years before pagination and retains undated reports only in the complete history", () => {
    const records = Array.from({ length: 35 }, (_, i) => history(String(i), { reportDate: "2025-12-31" }));
    records.push(history("older", { reportDate: "2024-01-01" }), history("undated", { reportDate: null }));
    const base = { ...baseline(), ...buildMatrixDashboard(records, emptyMatrixFilters, now) };
    const year = (value: string) => filterMatrix(base, { ...emptyMatrixFilters, year: value }).result;
    expect(year("2025").metrics.total).toBe(35);
    expect(year("2024").reports.map(r => r.id)).toEqual(["older"]);
    expect(year("").reports).toHaveLength(37);
    expect(year("").options.years).toEqual(["2025", "2024"]);
    expect(year("2026").metrics.total).toBe(0);
  });
  it("deduplicates visible-page counts, preserves unknowns and discards results after a scope change", async () => {
    const cache = new MatrixListCache();
    const entry = { scope: "", base: baseline(), loadedAt: Date.now() };
    cache.put(entry);
    expect(cache.get("supplier-a")).toBe(entry);
    expect(cache.getSnapshot()).toBe(entry);
    const fetcher = vi.spyOn(globalThis, "fetch");
    try {
      fetcher.mockResolvedValueOnce(Response.json({ counts: { a: 0, b: 2 } }));
      const first = cache.loadCounts(entry, ["a", "b"]);
      expect(cache.loadCounts(entry, ["b", "a"])).toBe(first);
      expect(await first).toEqual({ a: 0, b: 2 });
      await cache.loadCounts(entry, ["b"]);
      expect(fetcher).toHaveBeenCalledTimes(1);
      fetcher.mockResolvedValueOnce(Response.json({ counts: {} }));
      await expect(cache.loadCounts(entry, ["private"])).rejects.toThrow();
      expect(cache.countsFor(entry)).not.toHaveProperty("private");
      fetcher.mockResolvedValueOnce(Response.json({ counts: { c: 1 } }));
      const late = cache.loadCounts(entry, ["c"]);
      cache.clear();
      await expect(late).rejects.toThrow();
      expect(cache.countsFor(entry)).toBeUndefined();
    } finally { fetcher.mockRestore(); }
  });
  it("leaves newly derived alert reviews to the server and isolates the list by scope", () => {
    const base=baseline(); base.settings.alertRules={...defaultAlertRules,recurrenceCount:2};
    const {needsAlerts,result}=filterMatrix(base,{...emptyMatrixFilters,material:"Hilo"});
    expect(needsAlerts).toBe(true); expect(result.alerts).toEqual([]);
    const cache=new MatrixListCache(); cache.put({scope:"supplier-a",base,loadedAt:Date.now()});
    expect(cache.get("supplier-b")).toBeNull(); cache.clear(); expect(cache.get("supplier-a")).toBeNull();
  });
});

it("keeps drafts out of every registered page and moves them only after submission", () => {
  const old = report({id:"draft",folio:"",legacyStatus:"draft",notifiedAt:null,reportDate:"2020-01-03"});
  const items = [old, report({id:"deleted",legacyStatus:"draft",deletedAt:now}), ...Array.from({length:35},(_,i)=>history(String(i+1)))];
  expect(matrixRegisterRows(items)).toHaveLength(35);
  expect(matrixRegisterRows(items,true).map(r=>r.id)).toEqual(["draft"]);
  const issued = {...old,legacyStatus:"submitted" as const,folio:"RNCP0036"};
  const updated = buildMatrixDashboard([issued,...items.slice(1)],emptyMatrixFilters,now);
  expect(matrixRegisterRows(updated.reports,true)).toEqual([]);
  expect(matrixRegisterRows(updated.reports)[0].folio).toBe("RNCP0036");
  expect(updated.metrics.total).toBe(36);
});
