import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { checkPageImages, openPreviewPdf } from "./pdf-preview";

// Synthetic 128 × 96 Group 4 strips: a black rectangle on the left, then white.
const rectangle = "26a1901bffffff21c13ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff1fffffffff8008008";
const white = "26a1901bfffffffffffffffffffffffffffffffffffffffffffffffe002002";

function faxPdf(strip: string) {
  const draw = "q 128 0 0 96 0 0 cm /Fax Do Q";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 128 96] /Resources << /XObject << /Fax 4 0 R >> >> /Contents 5 0 R >>",
    `<< /Type /XObject /Subtype /Image /Width 128 /Height 96 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter [/ASCIIHexDecode /CCITTFaxDecode] /DecodeParms [null << /K -1 /Columns 128 /Rows 96 /BlackIs1 true >>] /Length ${strip.length + 1} >>\nstream\n${strip}>\nendstream`,
    `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`,
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const start = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return String(start).padStart(10, "0") + " 00000 n \n";
  });
  const trailer = `xref\n0 6\n0000000000 65535 f \n${offsets.join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`;
  return new TextEncoder().encode(body + trailer);
}

async function render(strip: string, blockDecoder = false) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pkg = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
  const loading = pdfjs.getDocument({
    data: faxPdf(strip),
    wasmUrl: join(pkg, blockDecoder ? "unavailable" : "wasm") + "/",
    // The Node worker can reuse a previous WASM binary. Force the missing JS path too.
    useWasm: !blockDecoder,
    stopAtErrors: true,
  });
  try {
    const pdf = await loading.promise;
    const page = await pdf.getPage(1);
    const factory = pdf.canvasFactory as { create(w: number, h: number): { canvas: HTMLCanvasElement } };
    const { canvas } = factory.create(128, 96);
    await page.render({ canvas, viewport: page.getViewport({ scale: 1 }) }).promise;
    await checkPageImages(page);
    const ctx = canvas.getContext("2d")!;
    return [32, 98].map(x => ctx.getImageData(x, 50, 1, 1).data[0]);
  } finally {
    await loading.destroy();
  }
}

it("draws the CCITT image with its original polarity and orientation", async () => {
  expect(await render(rectangle)).toEqual([0, 255]);
});

it("accepts an empty scan but catches a missing decoder after a successful render", async () => {
  await expect(render(white)).resolves.toEqual([255, 255]);
  await expect(render(rectangle, true)).rejects.toThrow("PDF_IMAGE");
});

it("loads the local worker and decoders without transferring the original bytes", () => {
  const bytes = faxPdf(rectangle).buffer;
  const worker = { workerSrc: "" };
  const pdfjs = {
    GlobalWorkerOptions: worker,
    getDocument: (options: { data: ArrayBuffer; wasmUrl: string }) => {
      expect(options.wasmUrl).toBe("/pdfjs/wasm/");
      expect(options.data).not.toBe(bytes);
      expect(new Uint8Array(options.data)).toEqual(new Uint8Array(bytes));
    },
  };
  openPreviewPdf(pdfjs as unknown as typeof import("pdfjs-dist"), bytes);
  expect(worker.workerSrc).toBe("/pdf.worker.min.mjs");
});

it("does not attribute another page's missing shared image to the selected page", async () => {
  const shared = "g_d0_img_p1_1";
  const page = (id: string) => ({
    objs: new Map(),
    commonObjs: new Map([[shared, null]]),
    getOperatorList: async () => ({ argsArray: [null, [id, 128, 96]] }),
  }) as unknown as Parameters<typeof checkPageImages>[0];
  await expect(checkPageImages(page("img_p2_1"))).resolves.toBeUndefined();
  await expect(checkPageImages(page(shared))).rejects.toThrow("PDF_IMAGE");
});
