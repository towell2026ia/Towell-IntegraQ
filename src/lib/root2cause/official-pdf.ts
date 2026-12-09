import {planProgressLabel,type PlanProgress} from "./plan-progress";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { jsPDF } from "jspdf";
import { getCorrectiveActionLabel } from "@/lib/domain";
import type { CorrectiveActionStatus } from "@/lib/types";

export interface RootCausePdfInput {
  folio: string;
  actionTitle?: string;
  title: string;
  problem: string;
  source: string;
  severity: string;
  status?: CorrectiveActionStatus;
  progress?: number;
  planProgress?: PlanProgress;
  area: string;
  process: string;
  owner: string;
  reportDate: string;
  dueDate: string;
  customer: string;
  externalReference: string;
  analysis: Record<string, unknown>;
  plans: Record<string, unknown>[];
}

// Print geometry of .a3-official-report, in points (CSS px at 96 dpi).
const margin = (72 * 10) / 25.4;
const inset = 12;
const ink = "#202723",
  muted = "#67716b",
  green = "#2e5d52";
const line = "#dfe4df",
  pale = "#f4f7f5",
  band = "#edf3f0",
  paper = "#ffffff";
const sourceLabels: Record<string, string> = {
  internal: "Interna",
  customer: "Externa",
  supplier: "Proveedor",
  audit: "Sistema de gestión de calidad",
  sgc: "SGC",
};
const severity: Record<string, [string, string, string]> = {
  low: ["Baja", "#16806d", "#e3f3ee"],
  medium: ["Media", "#247bb6", "#e5f2fa"],
  high: ["Alta", "#bd6b0b", "#fff0d2"],
  critical: ["Crítica", "#c44842", "#fbe7e5"],
};
const planStatus: Record<string, string> = {
  pending: "Pendiente",
  in_progress: "En proceso",
  completed: "Completada",
  overdue: "Vencida",
  closed: "Cerrada",
  effective: "Eficaz",
};
const sixM = [
  ["workforce", "Mano de obra"],
  ["machinery", "Maquinaria"],
  ["method", "Método"],
  ["material", "Material"],
  ["environment", "Medio ambiente"],
  ["measurement", "Medición"],
];
const questions = [
  ["what", "Qué"],
  ["why", "Por qué"],
  ["where", "Dónde"],
  ["when", "Cuándo"],
  ["who", "Quién"],
  ["how", "Cómo"],
  ["howMuch", "Cuánto"],
];
const dateFormat = new Intl.DateTimeFormat("es-MX", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
function pdfProgress(input: RootCausePdfInput) {
  const reading = input.planProgress;
  if (!reading) return Number.isFinite(input.progress) ? input.progress + "%" : "Pendiente";
  const value = planProgressLabel(reading);
  if (!reading.verifiedAt) return value;
  const consulted = new Intl.DateTimeFormat("es-MX", {
    dateStyle: "short", timeStyle: "short", timeZone: "America/Mexico_City",
  }).format(new Date(reading.verifiedAt));
  return value + "\nConsulta " + consulted;
}

function dateLabel(value: unknown) {
  const iso = typeof value === "string" && value.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  if (!iso) return "Pendiente";
  const date = new Date(iso + "T00:00:00Z");
  return Number.isFinite(date.getTime()) ? dateFormat.format(date) : "Pendiente";
}
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const strings = (v: unknown) => (Array.isArray(v) ? v.map(text).filter(Boolean) : []);
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" ? (v as Record<string, unknown>) : {};

type Paragraph = { value: string; size: number; bold?: boolean; color?: string; before?: number };
type Cell = {
  width: number;
  paragraphs: Paragraph[];
  fill?: string;
  pad?: number;
  badge?: number;
  pill?: string;
  outline?: boolean;
  center?: boolean;
};
type Row = { cells: Cell[]; min: number };
type TextLine = { value: string; style: Paragraph; before: number; height: number };
type PreparedCell = Cell & { lines: TextLine[] };
type PreparedRow = { cells: PreparedCell[]; min: number; height: number };
const body = (value: unknown, size = 8.1): Paragraph => ({ value: text(value) || "Pendiente", size });
const caption = (value: string): Paragraph => ({
  value: value.toUpperCase(),
  size: 6.3,
  bold: true,
  color: muted,
});
const heading = (value: string): Paragraph => ({
  value: value.toUpperCase(),
  size: 7.2,
  bold: true,
  color: green,
});
const cell = (
  width: number,
  paragraphs: Paragraph[],
  options: Partial<Omit<Cell, "width" | "paragraphs">> = {},
): Cell => ({ width, paragraphs, ...options });
const row = (cells: Cell[], min = 0): Row => ({ cells, min });
const gap = (width: number, fill = paper) => cell(width, [], { fill, outline: false, pad: 0 });
const fact = (w: number, label: string, value: unknown, fill = paper) =>
  cell(w, [caption(label), { ...body(value), bold: true, before: 2 }], { fill, center: true });

let fontData: { regular: string; bold: string } | undefined;
function reportFonts() {
  // Microsoft Selawik supplies portable Segoe UI metrics in the server-side PDF.
  return (fontData ??= {
    regular: readFileSync(join(process.cwd(), "src/lib/root2cause/fonts/selawk.ttf")).toString("base64"),
    bold: readFileSync(join(process.cwd(), "src/lib/root2cause/fonts/selawkb.ttf")).toString("base64"),
  });
}

export function buildRootCauseOfficialPdf(input: RootCausePdfInput) {
  const pdf = new jsPDF({ unit: "pt", format: "a4", compress: true, putOnlyUsedFonts: true });
  const fonts = reportFonts();
  pdf.addFileToVFS("selawk.ttf", fonts.regular);
  pdf.addFont("selawk.ttf", "Selawik", "normal");
  pdf.addFileToVFS("selawkb.ttf", fonts.bold);
  pdf.addFont("selawkb.ttf", "Selawik", "bold");
  // No browser, locale-dependent clock or random identifier participates in versioning.
  pdf.setProperties({
    title: input.folio + " · Acción Correctiva / Análisis A3",
    subject: "IntegraQ A3 analysis v2",
    author: "TOWELL",
  });
  const isoDay = input.reportDate.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? "1970-01-01";
  pdf.setCreationDate("D:" + isoDay.replaceAll("-", "") + "000000+00'00'");
  pdf.setFileId(createHash("sha256").update(input.folio).digest("hex").slice(0, 32));

  const pageWidth = pdf.internal.pageSize.getWidth(),
    bottom = pdf.internal.pageSize.getHeight() - margin;
  const width = pageWidth - 2 * margin,
    inner = width - 2 * inset,
    left = margin + inset;
  let y = margin;
  function font(style: Paragraph) {
    pdf.setFont("Selawik", style.bold ? "bold" : "normal");
    pdf.setFontSize(style.size);
    pdf.setTextColor(style.color ?? ink);
  }
  function rect(x: number, top: number, w: number, h: number, fill: string, outline = true) {
    pdf.setFillColor(fill);
    pdf.setDrawColor(line);
    pdf.setLineWidth(0.55);
    pdf.rect(x, top, w, h, outline ? "FD" : "F");
  }
  function label(
    value: string,
    x: number,
    baseline: number,
    size: number,
    bold = false,
    color = ink,
    align: "left" | "center" | "right" = "left",
  ) {
    font({ value, size, bold, color });
    pdf.text(value, x, baseline, { align });
  }
  function prepare(r: Row): PreparedRow {
    let height = r.min;
    const cells = r.cells.map((c) => {
      const pad = c.pad ?? 7;
      const lines: TextLine[] = [];
      for (const style of c.paragraphs) {
        font(style);
        const usable = c.width - 2 * pad - (c.badge ? 22 : 0);
        const wrapped: string[] = pdf.splitTextToSize(style.value, usable);
        wrapped.forEach((value, index) =>
          lines.push({
            value,
            style,
            before: index === 0 ? (style.before ?? 0) : 0,
            height: style.size * 1.42,
          }),
        );
      }
      height = Math.max(height, 2 * pad + lines.reduce((sum, l) => sum + l.height + l.before, 0));
      return { ...c, lines };
    });
    return { cells, min: r.min, height };
  }
  function paint(cells: PreparedCell[], x: number, h: number, first: boolean) {
    for (const c of cells) {
      const pad = c.pad ?? 7;
      rect(x, y, c.width, h, c.fill ?? paper, c.outline);
      if (c.pill && first && c.lines.length) {
        const l = c.lines[0];
        font(l.style);
        const pillWidth = pdf.getTextWidth(l.value) + 2 * pad;
        pdf.setFillColor(c.pill);
        pdf.roundedRect(x, y, pillWidth, l.height + 2 * pad, 3, 3, "F");
      }
      if (c.badge && first) {
        pdf.setFillColor("#e7f0eb");
        pdf.roundedRect(x + pad, y + pad, 15, 15, 2, 2, "F");
        label(String(c.badge), x + pad + 7.5, y + pad + 10.3, 7.2, true, green, "center");
      }
      const used = c.lines.reduce((sum, l) => sum + l.height + l.before, 0);
      let top = y + (c.center ? Math.max(pad, (h - used) / 2) : pad);
      for (const l of c.lines) {
        top += l.before;
        font(l.style);
        pdf.text(l.value, x + pad + (c.badge ? 22 : 0), top + l.style.size);
        top += l.height;
      }
      x += c.width;
    }
    y += h;
  }
  function newPage() {
    pdf.addPage();
    y = margin;
  }
  function drawRow(r: PreparedRow, x: number, continuation: () => void) {
    if (y + r.height <= bottom) {
      paint(r.cells, x, r.height, true);
      return;
    }
    const remaining = r.cells.map((c) => ({ ...c, lines: c.lines.slice() }));
    let first = true;
    do {
      const space = bottom - y;
      // Finish short rows intact. Oversize rows carry complete lines across the break.
      const whole = Math.max(
        first ? r.min : 0,
        ...remaining.map((c) => 2 * (c.pad ?? 7) + c.lines.reduce((n, l) => n + l.height + l.before, 0)),
      );
      if (whole <= space + 0.001) {
        paint(remaining, x, whole, first);
        return;
      }
      if (space < 36 || (whole <= bottom - margin - 90 && first)) {
        continuation();
        if (whole <= bottom - y) {
          paint(remaining, x, whole, first);
          return;
        }
      }
      let h = 0;
      const fragment = remaining.map((c) => {
        let used = 2 * (c.pad ?? 7),
          count = 0;
        while (count < c.lines.length && used + c.lines[count].height + c.lines[count].before <= bottom - y) {
          used += c.lines[count].height + c.lines[count].before;
          count++;
        }
        h = Math.max(h, used);
        return { ...c, lines: c.lines.splice(0, count) };
      });
      paint(fragment, x, h, first);
      first = false;
      if (remaining.some((c) => c.lines.length)) continuation();
    } while (remaining.some((c) => c.lines.length));
  }

  // Header and control band reproduce the three panels of the printed workbench.
  const brandW = 142,
    metaW = 142,
    titleW = width - brandW - metaW,
    headerH = 87;
  const metaX = pageWidth - margin - metaW;
  rect(margin, y, brandW, headerH, paper);
  rect(margin + brandW, y, titleW, headerH, paper);
  pdf.setFillColor(green);
  pdf.roundedRect(margin + 14, y + 27.5, 31.5, 31.5, 3.7, 3.7, "F");
  label("T", margin + 29.75, y + 50.5, 19.8, true, paper, "center");
  label("TOWELL", margin + 51, y + 39, 13.5, true);
  label("Sistema de Gestión de", margin + 51, y + 50.5, 6.3, false, muted);
  label("Calidad", margin + 51, y + 59, 6.3, false, muted);
  const cx = margin + brandW + titleW / 2;
  label("REPORTE RESUMIDO", cx, y + 23, 7.2, true, green, "center");
  label("Acción Correctiva / Análisis", cx, y + 46, 16.2, true, ink, "center");
  label("A3", cx, y + 67, 16.2, true, ink, "center");
  const status = input.status ? getCorrectiveActionLabel(input.status) : "Pendiente";
  for (const [i, [key, value]] of [
    ["Folio", input.folio],
    ["Estado", status],
  ].entries()) {
    const top = y + (i * headerH) / 2;
    rect(metaX, top, 46.5, headerH / 2, paper);
    rect(metaX + 46.5, top, metaW - 46.5, headerH / 2, paper);
    label(key.toUpperCase(), metaX + 6, top + headerH / 4 + 2, 6.3, true, muted);
    label(value, metaX + 53, top + headerH / 4 + 2.5, 7.2, true);
  }
  y += headerH;
  rect(margin, y, width, 1.5, green, false);
  y += 1.5;
  const controlW = width / 5.5;
  drawRow(
    prepare(
      row(
        [
          fact(width - 3 * controlW, "Acción", input.actionTitle || input.folio, "#f7f9f7"),
          fact(controlW, "Proceso", input.process || input.area, "#f7f9f7"),
          fact(controlW, "Responsable", input.owner, "#f7f9f7"),
          fact(
            controlW,
            "Avance",
            pdfProgress(input),
            "#f7f9f7",
          ),
        ],
        43.5,
      ),
    ),
    margin,
    newPage,
  );

  const titleH = 28.5,
    space = 10.5,
    footerH = 31.5;
  function section(number: number, title: string, rows: Row[], columnHeader?: Row) {
    const prepared = rows.map(prepare),
      columns = columnHeader && prepare(columnHeader);
    const total =
      titleH +
      2 * space +
      (columns?.height ?? 0) +
      prepared.reduce((n, r) => n + r.height, 0) +
      (number === 8 ? footerH : 0);
    const firstHeight = titleH + space + (columns?.height ?? 0) + Math.min(prepared[0]?.height ?? 0, 48);
    if ((total <= bottom - margin && y + total > bottom) || y + firstHeight > bottom) newPage();
    function sectionHead() {
      rect(margin, y, width, titleH, band);
      rect(margin, y, 31.5, titleH, green, false);
      label(String(number), margin + 15.75, y + 18.3, 9.9, true, paper, "center");
      label(title.toUpperCase(), margin + 40.5, y + 17.7, 9, true);
      y += titleH + space;
      if (columns) paint(columns.cells, left, columns.height, true);
    }
    sectionHead();
    for (const r of prepared)
      drawRow(r, left, () => {
        newPage();
        sectionHead();
      });
    y += space;
  }

  const a = input.analysis,
    q = inner / 4;
  const opening = [
    row(
      [
        fact(q, "Tipo de evento", a.eventType),
        fact(q, "Origen", sourceLabels[input.source]),
        fact(q, "Fecha de apertura", dateLabel(input.reportDate)),
        fact(q, "Fecha compromiso", dateLabel(input.dueDate)),
      ],
      39,
    ),
  ];
  const optional = [
    ["Cliente relacionado", input.customer],
    ["Referencia externa del cliente", input.externalReference],
    ["Descripción breve", input.title],
    ["Área", input.area !== input.process ? input.area : ""],
  ].filter(([, v]) => v);
  if (optional.length) {
    const cells = optional.map(([k, v]) => fact(q, k, v));
    if (cells.length < 4) cells.push(gap(q * (4 - cells.length), line));
    opening.push(row(cells, 39));
  }
  opening.push(
    row(
      [cell(inner, [caption("Descripción integral"), { ...body(input.problem), before: 3 }], { center: true })],
      57,
    ),
  );
  section(1, "Apertura y descripción del problema", opening);

  const [level, levelInk, levelBg] = severity[input.severity] ?? ["Pendiente", muted, pale];
  const severityRows = [
    row([
      cell(38, [{ value: level, size: 8.1, color: levelInk, bold: true }], {
        pill: levelBg,
        outline: false,
        pad: 4,
      }),
      gap(10),
      cell(inner - 48, [body(a.severityJustification)], { outline: false, pad: 4 }),
    ]),
  ];
  section(2, "Evaluación de severidad", severityRows);

  const answers = record(a.fiveW2H),
    fiveRows: Row[] = [];
  for (let i = 0; i < questions.length; i += 2) {
    const cells = questions
      .slice(i, i + 2)
      .flatMap(([key, title]) => [
        cell(57, [{ value: title, size: 7.2, bold: true, color: green }], { fill: pale, center: true }),
        cell((i === 6 ? inner : inner / 2) - 57, [body(answers[key])], { center: true }),
      ]);
    fiveRows.push(row(cells, 39));
  }
  section(3, "Definición 5W2H", fiveRows);

  const ideas = strings(a.brainstorm),
    ideaRows: Row[] = [];
  for (let i = 0; i < ideas.length; i += 2) {
    const cells = ideas.slice(i, i + 2).map((v, j) => cell(inner / 2, [body(v)], { badge: i + j + 1 }));
    if (cells.length === 1) cells.push(gap(inner / 2, line));
    ideaRows.push(row(cells, 33));
  }
  const empty = row([cell(inner, [body("Pendiente de captura en el análisis A3.")])], 34);
  section(4, "Lluvia de ideas", ideaRows.length ? ideaRows : [empty]);

  const matrix = record(a.ishikawa),
    causeCells = sixM.map(([key, title]) => {
      const causes = strings(matrix[key]);
      return cell(
        inner / 3,
        [
          heading(title),
          ...(causes.length
            ? causes.map((v) => body("•  " + v, 7.2))
            : [{ ...body("Sin causas registradas", 7.2), color: muted }]),
        ].map((p, i) => ({ ...p, before: i === 1 ? 5 : 0 })),
      );
    });
  section(5, "Ishikawa 6M", [row(causeCells.slice(0, 3), 70.5), row(causeCells.slice(3), 70.5)]);
  section(6, "Causa de no detección y causa raíz", [
    row(
      [
        cell(inner / 2, [caption("Causa de no detección"), { ...body(a.nonDetectionCause), before: 4 }], {
          center: true,
        }),
        cell(inner / 2, [caption("Causa raíz de ocurrencia"), { ...body(a.rootCause), before: 4 }], {
          center: true,
        }),
      ],
      67.5,
    ),
  ]);

  const half = (inner - 9) / 2,
    chains = [strings(a.nonDetectionWhys), strings(a.rootCauseWhys)];
  const whyRows: Row[] = [];
  for (let i = 0; i < Math.max(1, ...chains.map((chain) => chain.length)); i++) {
    const cells: Cell[] = [];
    for (const [index, chain] of chains.entries()) {
      if (index) cells.push(gap(9));
      if (chain[i])
        cells.push(
          cell(54, [{ value: "Por qué " + (i + 1), size: 6.3, bold: true, color: muted }], { fill: "#fafbfa" }),
          cell(half - 54, [body(chain[i], 7.2)]),
        );
      else cells.push(cell(half, chain.length || i > 0 ? [] : [body("Sin respuestas registradas", 7.2)]));
    }
    whyRows.push(row(cells));
  }
  section(
    7,
    "Cinco Porqués",
    whyRows,
    row([
      cell(half, [heading("No detección")], { fill: pale }),
      gap(9),
      cell(half, [heading("Causa raíz")], { fill: pale }),
    ]),
  );

  const widths = [0.46, 0.26, 0.15, 0.13].map((f) => inner * f);
  const tableHead = row(
    ["Acción", "Responsable", "Compromiso", "Estado"].map((v, i) =>
      cell(widths[i], [{ ...heading(v), size: 6.3 }], { fill: pale }),
    ),
  );
  const plans = input.plans.map((p) => {
    const description = [body(p.description, 7.2)];
    for (const [key, value] of [
      ["Causa relacionada", p.cause_text ?? p.cause],
      ["Resultado esperado", p.expected_result ?? p.expectedResult],
      ["Evidencia requerida", p.completion_evidence ?? p.completionEvidence],
      ["Método de efectividad", p.effectiveness_method ?? p.effectivenessMethod],
    ]) {
      if (text(value)) description.push({ ...body(key + ": " + text(value), 7.2), before: 2 });
    }
    return row([
      cell(widths[0], description),
      cell(widths[1], [body(p.owner_name ?? p.owner, 7.2)]),
      cell(widths[2], [body(dateLabel(p.due_date ?? p.dueDate), 7.2)]),
      cell(widths[3], [body(planStatus[text(p.status)], 7.2)]),
    ]);
  });
  section(8, "Plan de acción", plans.length ? plans : [empty], tableHead);
  if (y + footerH > bottom) newPage();
  rect(margin, y, width, footerH, "#f7f9f7", false);
  rect(margin, y, width, 1.5, green, false);
  pdf.setLineWidth(0.8);
  pdf.setDrawColor(muted);
  pdf.rect(left + 1, y + 12, 6, 8);
  pdf.line(left + 2, y + 15, left + 6, y + 15);
  pdf.line(left + 2, y + 17, left + 6, y + 17);
  label(input.folio, left + 12, y + 18, 6.3, false, muted);
  label("Copia controlada para consulta · IntegraQ", pageWidth - left, y + 18, 6.3, false, muted, "right");
  return new Uint8Array(pdf.output("arraybuffer"));
}
