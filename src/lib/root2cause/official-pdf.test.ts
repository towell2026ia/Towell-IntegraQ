import { describe, expect, it } from "vitest";
import { buildRootCauseOfficialPdf } from "./official-pdf";

describe("Root2Cause official PDF renderer", () => {
  it("generates a multi-stage PDF from the persisted analysis and plan", () => {
    const bytes = buildRootCauseOfficialPdf({
      folio: "AC-000001",
      title: "Defecto de tejido",
      problem: "Se detectó un defecto en el tejido durante la inspección.",
      source: "internal",
      severity: "medium",
      area: "Tejido",
      process: "Tejido",
      owner: "Responsable registrado",
      reportDate: "2026-11-18",
      dueDate: "2026-11-30",
      customer: "",
      externalReference: "",
      analysis: {
        severityJustification: "Impacto evaluado",
        fiveW2H: {
          what: "Defecto",
          why: "Hipótesis",
          where: "Línea",
          when: "Inspección",
          who: "Operación",
          how: "Tejido",
          howMuch: "Un lote",
        },
        brainstorm: ["Ajuste de tensión"],
        ishikawa: {
          workforce: [],
          machinery: ["Tensión"],
          method: [],
          material: [],
          environment: [],
          measurement: [],
        },
        nonDetectionCause: "Causa de detección",
        rootCause: "Causa de ocurrencia",
        nonDetectionWhys: ["1", "2"],
        rootCauseWhys: ["1", "2"],
      },
      plans: [
        {
          description: "Revisar tensión",
          cause_text: "Tensión",
          owner_name: "Responsable registrado",
          due_date: "2026-11-30",
          expected_result: "Reducir defectos",
          completion_evidence: "Registro",
          effectiveness_method: "Inspección",
        },
      ],
    });
    expect(new TextDecoder().decode(bytes.slice(0, 8))).toContain("%PDF");
    const raw = new TextDecoder().decode(bytes);
    expect(raw).toContain("/Subject (IntegraQ A3 analysis v2)");
    expect(raw).not.toContain("/Subtype /Image");
    expect(bytes.byteLength).toBeGreaterThan(1000);
  });
});

it("adds pages for long fields instead of writing past the footer", () => {
  const common = {
    folio: "AC-QA",
    title: "QA",
    problem: "",
    source: "internal",
    severity: "medium",
    area: "",
    process: "",
    owner: "",
    reportDate: "",
    dueDate: "",
    customer: "",
    externalReference: "",
    analysis: {},
    plans: [],
  };
  const countPages = (text: string) =>
    [
      ...new TextDecoder()
        .decode(buildRootCauseOfficialPdf({ ...common, problem: text }))
        .matchAll(/\/Type \/Page\b/g),
    ].length;
  expect(countPages("Línea de análisis. ".repeat(3400))).toBeGreaterThan(countPages("Breve") + 4);
});

it("keeps the official bytes stable and all table text within portrait A4 pages", async () => {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const input = {
    folio: "AC-000020",
    title: "Prueba",
    problem: "Control dimensional",
    source: "internal",
    severity: "high",
    area: "Área",
    process: "Tejido",
    owner: "Responsable",
    planProgress: {linked:true, value:48, verifiedAt:"2026-12-04T16:20:00Z", unavailable:false},
    reportDate: "2026-12-04",
    dueDate: "2026-12-11",
    customer: "",
    externalReference: "",
    analysis: { nonDetectionWhys: ["Primer recuadro"], rootCauseWhys: ["Segundo recuadro"] },
    plans: [
      {
        description: "Prueba del salto de línea. ".repeat(850) + " FIN DEL PLAN",
        status: "in_progress",
        due_date: "2026-12-11",
      },
    ],
  };
  const bytes = buildRootCauseOfficialPdf(input);
  expect(Buffer.from(bytes).equals(Buffer.from(buildRootCauseOfficialPdf(input)))).toBe(true);
  const loading = getDocument({ data: bytes, useSystemFonts: false });
  try {
    const doc = await loading.promise;
    const content: string[] = [];
    for (let number = 1; number <= doc.numPages; number++) {
      const page = await doc.getPage(number);
      const { width, height } = page.getViewport({ scale: 1 });
      expect(width).toBeCloseTo(595.28, 1);
      expect(height).toBeCloseTo(841.89, 1);
      for (const item of (await page.getTextContent()).items) {
        if (!("str" in item) || !item.str.trim()) continue;
        expect(item.transform[4]).toBeGreaterThan(27);
        expect(item.transform[4] + item.width).toBeLessThan(width - 27);
        expect(item.transform[5]).toBeGreaterThan(27);
        expect(item.transform[5]).toBeLessThan(height - 27);
        content.push(item.str);
      }
    }
    const report = content.join(" ");
    for (const label of [
      "TOWELL",
      "AC-000020",
      "48%",
      "Consulta",
      "10:20",
      "Alta",
      "DEFINICIÓN 5W2H",
      "LLUVIA DE IDEAS",
      "ISHIKAWA 6M",
      "CINCO PORQUÉS",
      "Primer recuadro",
      "Segundo recuadro",
      "FIN DEL PLAN",
      "En proceso",
      "Copia controlada para consulta",
    ])
      expect(report).toContain(label);
    expect(report).not.toMatch(/2026-12-11|in_progress|Redbooth|Evidencias autorizadas/);
    expect(content.filter((v) => v === "COMPROMISO").length).toBeGreaterThan(1);
  } finally {
    await loading.destroy();
  }
});
