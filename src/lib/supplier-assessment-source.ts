const pdfMime = "application/pdf";
const excelMime = "application/vnd.ms-excel";
const workbookMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const sourceFormatError = "Formato no permitido. Usa XLSX, XLS, CSV o PDF.";

// Windows can identify CSV as an Excel file, or omit the MIME hint entirely.
export function sourceMime(file: Pick<File, "name" | "type">) {
  const extension = /\.(xlsx|xls|csv|pdf)$/i.exec(file.name)?.[1].toLowerCase();
  const type = file.type.split(";")[0].trim().toLowerCase();
  const unknown = !type || type === "application/octet-stream";
  switch (extension) {
    case "pdf": return unknown || type === pdfMime ? pdfMime : null;
    case "xlsx": return unknown || [workbookMime, excelMime, "application/zip", "application/x-zip-compressed"].includes(type) ? workbookMime : null;
    case "xls": return unknown || [excelMime, "application/excel", "application/x-excel", "application/x-msexcel", "application/x-ole-storage"].includes(type) ? excelMime : null;
    case "csv": return unknown || [excelMime, "text/csv", "application/csv", "text/plain", "text/x-csv"].includes(type) ? "text/csv" : null;
    default: return null;
  }
}

// Check only the PDF envelope. The source is never parsed for scores or text.
export function matchesSourceType(mime: string, header: Uint8Array, tail?: Uint8Array) {
  const decoder = new TextDecoder();
  const start = decoder.decode(header);
  if (mime !== pdfMime) return !start.startsWith("%PDF-");
  return /^%PDF-\d\.\d/.test(start) && decoder.decode(tail).includes("%%EOF");
}

export async function validateSourceFile(file: File) {
  const mime = sourceMime(file);
  if (!mime) throw new Error(sourceFormatError);
  if (!file.size) throw new Error("Selecciona un archivo válido.");
  if (file.size > 20 * 1024 * 1024) throw new Error("El archivo supera el máximo de 20 MB.");
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const tail = mime === pdfMime ? new Uint8Array(await file.slice(-4096).arrayBuffer()) : header;
  if (!matchesSourceType(mime, header, tail)) throw new Error(sourceFormatError);
}
