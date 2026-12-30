import type { PDFPageProxy } from "pdfjs-dist";

export function openPreviewPdf(pdfjs: typeof import("pdfjs-dist"), bytes: ArrayBuffer) {
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  return pdfjs.getDocument({
    // PDF.js transfers ownership to the worker. Keep the verified original intact.
    data: bytes.slice(0),
    wasmUrl: "/pdfjs/wasm/",
    stopAtErrors: true,
  });
}

// PDF.js 6 can resolve render() successfully but send null for a failed image.
// A white scan (and a page with no images) is valid. Never inspect pixel color.
export async function checkPageImages(page: PDFPageProxy) {
  for (const [id, value] of page.objs) {
    if (value === null && id.startsWith("img_")) throw new Error("PDF_IMAGE");
  }
  // A cached image may belong to another page. Only check the current page's
  // dependencies, and avoid requesting a second operator list on normal renders.
  const failed = new Set<string>();
  for (const [id, value] of page.commonObjs) {
    if (value === null && id.includes("_img_")) failed.add(id);
  }
  if (failed.size) {
    const { argsArray } = await page.getOperatorList();
    if (argsArray.some(args => Array.isArray(args) && args.some(id => failed.has(id)))) {
      throw new Error("PDF_IMAGE");
    }
  }
}
