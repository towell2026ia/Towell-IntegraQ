import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const pdfjs = dirname(require.resolve("pdfjs-dist/package.json"));
const target = join(process.cwd(), "public", "pdfjs", "wasm");
mkdirSync(target, { recursive: true });

// Keep the existing worker URL and avoid rewriting an equivalent CRLF checkout.
const worker = "pdf.worker.min.mjs";
const installedWorker = join(pdfjs, "build", worker);
const publicWorker = join(process.cwd(), "public", worker);
function readWorker(file) {
  try {
    return readFileSync(file, "utf8").replaceAll("\r\n", "\n");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}
if (readWorker(installedWorker) !== readWorker(publicWorker)) {
  copyFileSync(installedWorker, publicWorker);
}

for (const file of [
  "jbig2.wasm", "jbig2_nowasm_fallback.js", "LICENSE_JBIG2", "LICENSE_PDFJS_JBIG2",
  "openjpeg.wasm", "openjpeg_nowasm_fallback.js", "LICENSE_OPENJPEG", "LICENSE_PDFJS_OPENJPEG",
  "qcms_bg.wasm", "LICENSE_QCMS", "LICENSE_PDFJS_QCMS",
]) {
  copyFileSync(join(pdfjs, "wasm", file), join(target, file));
}
copyFileSync(join(pdfjs, "LICENSE"), join(target, "LICENSE"));
