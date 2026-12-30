export interface PdfRncpIdentity { folio: string | null; supplierCode: string | null; ambiguous: boolean; }
export function parsePdfRncpIdentity(text: string, filename = ""): PdfRncpIdentity {
  const contentFolios = [...new Set([...text.matchAll(/\bRNCP\s*[-:]?\s*(0*\d{1,8})\b/gi)].map(m => `RNCP${m[1].padStart(4, "0")}`))];
  // Prefer the official supplier field. Numeric and non-PR catalog codes are valid;
  // unrelated order/invoice numbers must never supply an identity.
  const normalized = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
  const labelled = [...normalized.matchAll(/\bNUM(?:ERO|\.)?\s*(?:DE\s*)?PROVEEDOR\s*[:#]?\s*(PR\s*\d{3,8}|[A-Z0-9][A-Z0-9/_-]{0,24})\b/g)].map(m => m[1].replace(/\s+/g, ""));
  const codes = [...new Set(labelled.length ? labelled : [...text.matchAll(/\bPR\s*(\d{3,8})\b/gi)].map(m => `PR${m[1]}`))];
  const fileFolio = filename.match(/\bRNCP\s*[-_ ]?\s*(0*\d{1,8})\b/i);
  const claimed = fileFolio ? `RNCP${fileFolio[1].padStart(4, "0")}` : null;
  return { folio: contentFolios.length === 1 ? contentFolios[0] : null,
    supplierCode: codes.length === 1 ? codes[0] : null,
    ambiguous: contentFolios.length !== 1 || codes.length !== 1 || Boolean(claimed && contentFolios[0] !== claimed) };
}
export async function readRncpPdf(bytes: Uint8Array) {
  if (bytes.byteLength < 8 || new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") throw new Error("El archivo no es un PDF válido.");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // Explicit import keeps the Node worker in Next's server bundle. A relative
  // workerSrc otherwise points at a missing .next/server/chunks/pdf.worker.mjs.
  const worker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  Object.assign(globalThis, { pdfjsWorker: worker });
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, disableFontFace: true });
  const document = await task.promise;
  try {
    if (document.numPages > 100) throw new Error("El PDF supera el máximo de 100 páginas para conciliación automática.");
    let text = "";
    for (let page = 1; page <= document.numPages; page++) {
      const content = await (await document.getPage(page)).getTextContent();
      // PDF content streams need not follow visual reading order. Reconstruct lines
      // by coordinates so the labelled supplier field keeps its actual value.
      const items = content.items.filter(item => "str" in item).sort((a, b) => b.transform[5] - a.transform[5]);
      const lines: Array<{ y: number; items: Array<{ x: number; text: string }> }> = [];
      for (const item of items) {
        const y = item.transform[5], line = lines.find(candidate => Math.abs(candidate.y - y) <= 2);
        const entry = { x: item.transform[4], text: item.str };
        if (line) line.items.push(entry); else lines.push({ y, items: [entry] });
      }
      text += "\n" + lines.map(line => line.items.sort((a, b) => a.x - b.x).map(item => item.text).join(" ")).join("\n");
    }
    return text;
  } finally { await task.destroy(); }
}

// Ignore template approval/revision dates and unrelated dates in the narrative.
export function pdfReportDate(text: string): string | null {
  const months = "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre".split(" ");
  const found = new Set<string>();
  for (const match of text.toLowerCase().matchAll(/fecha\s+de\s+reporte\s*:?\s*(?:[a-záéíóú]+,?\s+)?(\d{1,2})(?:\s+de\s+([a-z]+)\s+de\s+|[/-](\d{1,2})[/-])(\d{4})\b/g)) {
    const day = Number(match[1]), month = match[2] ? months.indexOf(match[2]) + 1 : Number(match[3]);
    const date = new Date(Date.UTC(Number(match[4]), month-1, day));
    if (date.getUTCDate() !== day || date.getUTCMonth() !== month-1) return null;
    found.add(date.toISOString().slice(0,10));
  }
  return found.size === 1 ? [...found][0] : null;
}
