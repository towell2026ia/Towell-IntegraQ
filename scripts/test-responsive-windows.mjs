// Isolated browser regression. Network requests outside the fixture origin are blocked.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { inventoryWindows, scopedClass } from "./fixtures/window-inventory.mjs";

const require = createRequire(import.meta.url);
const browserTools = process.env.IQ_UX_TEST_TOOLS
  ? createRequire(path.resolve(process.env.IQ_UX_TEST_TOOLS, "package.json"))
  : require;
const { chromium, webkit } = browserTools("playwright");
const vite = createRequire(require.resolve("vitest/package.json"));
const { build } = await import(pathToFileURL(vite.resolve("vite")).href);
const stubs = {
  "@/lib/verify-review-navigation": "export async function verifyReviewNavigation(){return null}",
  "next/dynamic":
    'import React from "react"; export default f => {const C=React.lazy(async()=>({default:await f()}));return props=>React.createElement(React.Suspense,{fallback:null},React.createElement(C,props))}',
  "next/image":
    'import React from "react"; export default ({priority,unoptimized,fill,...props})=>React.createElement("img",props)',
  "next/navigation": "const router={refresh(){},replace(){},push(){}};export const useRouter=()=>router;",
};
const bundle = await build({
  css: { modules: { generateScopedName: scopedClass } },
  configFile: false,
  envFile: false,
  logLevel: "error",
  resolve: { alias: { "@": path.resolve("src") } },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify("http://127.0.0.1:1"),
    "process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY": JSON.stringify("isolated-fixture"),
    "process.env": "{}",
  },
  plugins: [
    {
      enforce: "pre",
      name: "isolated-next-adapters",
      resolveId(id) {
        if (id.replaceAll("\\", "/").endsWith("/lib/verify-review-navigation"))
          return "\0@/lib/verify-review-navigation";
        if (Object.hasOwn(stubs, id)) return "\0" + id;
      },
      load(id) {
        return stubs[id.slice(1)];
      },
    },
  ],
  build: {
    write: false,
    cssCodeSplit: false,
    minify: false,
    rolldownOptions: {
      input: path.resolve("scripts/fixtures/responsive-workspace.jsx"),
      output: { entryFileNames: "ui.js" },
    },
  },
});
const assets = new Map(bundle.output.map((asset) => ["/" + asset.fileName, asset.code ?? asset.source]));
const css = [...assets.keys()].find((name) => name.endsWith(".css"));
const html =
  '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="' +
  css +
  '"><div id="root"></div><script src="/ui.js" type="module"></script>';
assets.set("/brand/integraq-logo.png", fs.readFileSync("public/brand/integraq-logo.png"));
assets.set("/pdf.worker.min.mjs", fs.readFileSync("public/pdf.worker.min.mjs"));
const { jsPDF } = require("jspdf");
const pdf = new jsPDF();
pdf.text("Vertical", 30, 30);
pdf.addPage("a4", "landscape");
pdf.text("Horizontal", 30, 30);
assets.set("/fixtures/archivo.pdf", Buffer.from(pdf.output("arraybuffer")));
const xlsx = require("xlsx"),
  workbook = xlsx.utils.book_new();
for (const name of ["Enero", "Febrero"])
  xlsx.utils.book_append_sheet(
    workbook,
    xlsx.utils.aoa_to_sheet([
      ["Período", name],
      [1, 123.45],
    ]),
    name,
  );
assets.set("/fixtures/archivo.xlsx", xlsx.write(workbook, { type: "buffer", bookType: "xlsx" }));
const Zip = createRequire(require.resolve("docx-preview"))("jszip");
const word = new Zip();
word.file(
  "[Content_Types].xml",
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
);
word.file(
  "_rels/.rels",
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
);
word.file(
  "word/document.xml",
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Primera</w:t><w:br w:type="page"/><w:t>Segunda</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/></w:sectPr></w:body></w:document>',
);
assets.set("/fixtures/archivo.docx", await word.generateAsync({ type: "nodebuffer" }));
assets.set(
  "/fixtures/archivo.png",
  await require("sharp")({ create: { width: 1200, height: 600, channels: 3, background: "#306656" } })
    .png()
    .toBuffer(),
);
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost"),
    data = assets.get(url.pathname);
  if (["/", "/workspace", "/customer", "/supplier"].includes(url.pathname)) {
    res.setHeader("Content-Type", "text/html; charset=UTF-8");
    res.end(html);
    return;
  }
  if (data !== undefined) {
    if (url.searchParams.get("disposition") === "download") res.setHeader("Content-Disposition", 'attachment; filename="archivo.pdf"');
    res.setHeader(
      "Content-Type",
      url.pathname.endsWith(".css")
        ? "text/css"
        : /\.m?js$/.test(url.pathname)
          ? "text/javascript"
          : "application/octet-stream",
    );
    res.end(data);
    return;
  }
  res.writeHead(503, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Servicio aislado de prueba" }));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:" + server.address().port;
let browser;
const errors = [];
const within = (b, w, h) => b && b.x >= -1 && b.y >= -1 && b.x + b.width <= w + 1 && b.y + b.height <= h + 1;
async function testResponsiveWindows() {
  browser = process.env.IQ_UX_BROWSER === "webkit"
    ? await webkit.launch()
    : await chromium.launch({ executablePath: process.env.IQ_UX_CHROME || undefined });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("pageerror", (e) => {
    errors.push(String(e));
    console.error("Browser:", e.message);
  });
  await page
    .context()
    .route("**/*", (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()));
  await page.goto(origin);
  const byName = (name) => page.getByRole("button", { name, exact: true });
  const win = page.locator("[data-iq-window]").last(),
    bar = win.locator("[data-window-ui] .iq-window-bar");
  await byName("Formulario proveedor").click();
  await win.getByLabel("Código del proveedor").fill("PRUEBA-01");
  await win.getByLabel("Nombre del proveedor").fill("Borrador local");
  const initial = await win.boundingBox(),
    handle = bar.getByRole("button", { name: "Mover ventana" });
  const header = await win.locator(":scope > header h3").boundingBox();
  await page.mouse.move(header.x + 4, header.y + 4);
  await page.mouse.down(); await page.mouse.move(header.x + 20, header.y + 12); await page.mouse.up();
  assert.ok((await win.boundingBox()).x > initial.x + 10, "Movimiento desde el encabezado");
  await handle.focus();
  await handle.press("ArrowRight");
  assert.ok((await win.boundingBox()).x > initial.x + 10, "Movimiento con teclado");
  const edge = win.locator('[data-window-edge="se"]'),
    point = await edge.boundingBox();
  await page.mouse.move(point.x + 3, point.y + 3);
  await page.mouse.down();
  await page.mouse.move(point.x + 42, point.y + 34);
  await page.mouse.up();
  const resized = await win.boundingBox();
  assert.ok(resized.width > initial.width + 25, "Redimensión con puntero");
  for (const side of ["n", "ne", "e", "se", "s", "sw", "w", "nw"]) {
    const before = await win.boundingBox(),
      grip = await win.locator('[data-window-edge="' + side + '"]').boundingBox();
    const x = grip.x + grip.width / 2,
      y = grip.y + grip.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(
      x + (side.includes("w") ? -9 : side.includes("e") ? 9 : 0),
      y + (side.includes("n") ? -9 : side.includes("s") ? 9 : 0),
    );
    await page.mouse.up();
    const after = await win.boundingBox();
    assert.ok(after.width > before.width + 5 || after.height > before.height + 5, "Borde " + side);
  }
  await handle.focus();
  await handle.press("Shift+ArrowLeft");
  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
    [768, 1024],
    [390, 844],
    [844, 390],
    [320, 480],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(() => {
      const b = document.querySelector("[data-iq-window]").getBoundingClientRect();
      return b.left >= 0 && b.top >= 0 && b.right <= innerWidth + 1 && b.bottom <= innerHeight + 1;
    });
    await bar.getByRole("button", { name: "Maximizar ventana" }).click();
    assert.ok(Math.abs((await win.boundingBox()).width - width) < 12);
    await bar.getByRole("button", { name: "Restaurar ventana" }).click();
    await win.getByRole("button", { name: "Guardar proveedor" }).scrollIntoViewIfNeeded();
    assert.ok(within(await bar.boundingBox(), width, height), "Barra visible después del desplazamiento");
    assert.equal(await win.getByLabel("Nombre del proveedor").inputValue(), "Borrador local");
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await win.getByRole("button", { name: "Guardar proveedor" }).click();
  await win.getByRole("alert").waitFor();
  assert.equal(
    await win.getByLabel("Nombre del proveedor").inputValue(),
    "Borrador local",
    "Conservar captura tras fallo de guardado",
  );
  const closing = bar.getByRole("button", { name: "Cerrar" });
  await closing.focus();
  await page.keyboard.press("Tab");
  assert.ok(
    await win.evaluate((el) => el.contains(document.activeElement)),
    "Foco permanece en el formulario",
  );
  await closing.click();
  assert.equal(
    await byName("Formulario proveedor").evaluate((el) => el === document.activeElement),
    true,
    "Foco en el control de origen",
  );
  await byName("Ventana del portal").click();
  await win.getByLabel("Texto capturado").fill("Portal");
  const picker = win.locator("label").filter({ has: page.getByLabel("Agregar fotografías: seleccionar") });
  const choosing = page.waitForEvent("filechooser");
  await picker.click();
  await (await choosing).setFiles({name:"muestra.png",mimeType:"image/png",buffer:assets.get("/fixtures/archivo.png")});
  await win.getByRole("button", { name:"Comparar muestra.png" }).click();
  await win.getByAltText("Fotografía preparada completa").waitFor();
  await page.setViewportSize({width:844,height:390});
  await bar.getByRole("button", {name:"Cerrar ventana"}).click();
  assert.equal(await win.getByLabel("Texto capturado").inputValue(), "Portal");
  await win.getByRole("button", {name:/Usar fotografías/}).click();
  await page.waitForFunction(() => document.querySelector("output").value.startsWith("muestra."));
  await page.setViewportSize({width:1440,height:900});
  await byName("Confirmar").click();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelector("output").value === "false");
  await byName("Solicitar motivo").click();
  await win.getByRole("textbox").fill("Motivo comprobado");
  await byName("Aceptar").click();
  await page.waitForFunction(() => document.querySelector("output").value === "Motivo comprobado");
  await page.setViewportSize({ width: 390, height: 844 });
  await win.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    el.scrollLeft = el.scrollWidth;
  });
  assert.ok(await win.evaluate((el) => el.scrollTop > 0 && el.scrollLeft > 0), "Ambos ejes de scroll");
  // Scroll and visualViewport resize notifications are delivered before paint,
  // after the script that assigned scrollTop/scrollLeft.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const toolbarBounds = await bar.boundingBox();
  assert.ok(within(toolbarBounds, 390, 844), "Barra tras rotación y scroll: " + JSON.stringify(toolbarBounds));
  await bar.getByRole("button", { name: "Cerrar" }).click();
  for (const ext of ["pdf", "docx", "xlsx", "png"]) {
    await byName("archivo." + ext).click();
    const viewer = win.locator(".secure-document-viewer");
    if (ext === "pdf") {
      const c = viewer.locator("canvas:visible");
      await c.waitFor();
      const first = await c.boundingBox();
      assert.ok(first.height > first.width);
      await viewer.getByRole("button", { name: /siguiente/i }).click();
      await viewer.locator('[data-pdf-page="2"] canvas:visible').waitFor();
      const second = await c.boundingBox();
      assert.ok(second.width > second.height);
    } else if (ext === "docx") {
      const pages = viewer.frameLocator("iframe").locator("section.docx");
      await pages.nth(1).waitFor();
      assert.equal(await pages.count(), 2);
      assert.ok((await pages.first().boundingBox()).width > (await pages.first().boundingBox()).height);
    } else if (ext === "xlsx") {
      await viewer.getByText("Febrero", { exact: true }).first().click();
      await viewer.getByRole("cell", { name: "Febrero" }).waitFor();
    } else {
      const img = viewer.getByRole("img");
      await img.waitFor();
      await page.waitForFunction(
        () => document.querySelector(".iq-document-source img")?.naturalWidth === 1200,
      );
      const b = await img.boundingBox();
      assert.ok(Math.abs(b.width / b.height - 2) < 0.01);
    }
    await viewer.getByRole("button", { name: "Ampliar" }).click();
    await viewer.getByText("125%", { exact: true }).waitFor();
    await viewer.getByRole("button", { name: "Ajustar página" }).click();
    await viewer.getByText("100%", { exact: true }).waitFor();
    await bar.getByRole("button", { name: "Cerrar", exact: true }).click();
  }
  console.log("PASS formulario, ventanas anidadas, seis pantallas, PDF, Word, Excel e imagen");
  await byName("Libro con impresión").click();
  await win.getByRole("cell", { name: "Enero" }).waitFor();
  await win.getByRole("button", { name: "Páginas de impresión" }).click();
  await win.locator("canvas:visible").waitFor();
  await win.getByRole("button", { name: "Hojas del libro" }).click();
  await win.getByRole("cell", { name: "Enero" }).waitFor();
  await bar.getByRole("button", { name: "Cerrar", exact: true }).click();
  const templates = inventoryWindows();
  for (const [width, height, scale] of [
    [1440, 900, 1],
    [1024, 768, 1],
    [768, 1024, 1.5],
    [390, 844, 2],
    [844, 390, 2],
    [320, 480, 2],
  ]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(
      async ({ templates, scale }) => {
        document.documentElement.style.setProperty("--app-text-scale", String(scale));
        const frame = () => new Promise((r) => requestAnimationFrame(r));
        for (const { file, line, panel, parents } of templates) {
          const fixture = document.createElement("div");
          document.body.append(fixture);
          try {
            let host = fixture;
            for (const a of parents) {
              const el = document.createElement(a.tag);
              el.className = a.classes;
              host.append(el);
              host = el;
            }
            const dialog = document.createElement(panel.tag);
            dialog.className = panel.classes;
            // A composited panel clips its fixed descendants to the padding box.
            if (file.includes("metrology-manager") || file.includes("metrology-asset-manager")) dialog.style.filter = "opacity(1)";
            if (panel.role) dialog.setAttribute("role", panel.role);
            host.append(dialog);
            const close = document.createElement("button");
            close.dataset.windowDismiss = "icon";
            close.textContent = "Cerrar";
            close.onclick = () => fixture.remove();
            const content = document.createElement("article");
            content.style.cssText = "min-width:1050px;min-height:1100px";
            const action = document.createElement("button");
            action.textContent = "Guardar";
            dialog.append(close, content, action);
            if (dialog instanceof HTMLDialogElement) dialog.showModal();
            for (let i = 0; i < 12 && !dialog.hasAttribute("data-iq-window"); i++) await frame();
            const toolbar = dialog.querySelector(".iq-window-bar");
            if (!toolbar) throw Error("Sin controles");
            action.scrollIntoView({ block: "nearest" });
            await frame();
            const rect = toolbar.getBoundingClientRect();
            if (
              rect.width < 100 ||
              rect.left < -1 ||
              rect.right > innerWidth + 1 ||
              rect.top < -1 ||
              rect.bottom > innerHeight + 1
            )
              throw Error("Barra recortada " + JSON.stringify(rect.toJSON()));
            const x = toolbar.lastElementChild.getBoundingClientRect(),
              hit = document.elementFromPoint(x.x + x.width / 2, x.y + x.height / 2);
            if (!toolbar.contains(hit))
              throw Error("Cierre obstruido " + hit?.tagName + "." + hit?.className);
            toolbar.lastElementChild.click();
            if (fixture.isConnected) throw Error("La X no cerró el formulario");
          } catch (e) {
            throw Error(file + " @" + line + " · " + innerWidth + "x" + innerHeight + " · " + e.message);
          } finally {
            fixture.remove();
          }
        }
      },
      { templates, scale },
    );
  }
  console.log("PASS", templates.length, "plantillas × seis configuraciones de pantalla y texto");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + "/workspace");
  const modules = await page.evaluate(() => window.moduleInventory);
  for (const [id, label] of modules) {
    const link = page.locator(".sidebar-nav button").filter({ hasText: label }).first();
    await link.click();
    await page.waitForFunction(
      (label) => document.querySelector(".topbar-page-title")?.textContent === label,
      label,
    );
    await page.waitForFunction(() => (document.querySelector("main.workspace")?.innerText.trim().length ?? 0) > 0);
    assert.ok(errors.length === 0, id + " " + errors.join(", "));
  }
  console.log("PASS módulos abiertos:", modules.map(([id]) => id).join(", "));
  const mobile = await browser.newContext({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  });
  const external = await mobile.newPage();
  external.on("pageerror", (e) => errors.push(e.message));
  const documents = [
    {
      id: "fixture-file",
      name: "Informe de prueba",
      originalName: "archivo.pdf",
      fileHref: "/fixtures/archivo.pdf",
      version: 1,
      sizeBytes: 500,
    },
  ];
  const assessments = [
    {
      id: "fixture-assessment",
      supplierId: "supplier-qa",
      supplierName: "Empresa de prueba",
      assessmentType: "annual_evaluation",
      assessmentDate: "2026-01-01",
      portalVisible: true,
      sourceFile: { id: "fixture", name: "archivo.pdf", sizeBytes: 500 },
    },
  ];
  await mobile.route("**/*", async (r) => {
    const url = new URL(r.request().url());
    if (url.origin !== origin) return r.abort();
    const responses = {
      "/api/customer-portal/documents": { documents },
      "/api/customer-portal/actions": { actions: [] },
      "/api/suppliers/assessments": { assessments },
      "/api/suppliers/assessments/fixture-assessment/file": { signedUrl: origin + "/fixtures/archivo.pdf" },
    };
    if (Object.hasOwn(responses, url.pathname)) return r.fulfill({ json: responses[url.pathname] });
    return r.continue();
  });
  for (const kind of ["customer", "supplier"]) {
    await external.goto(origin + "/" + kind);
    if (kind === "supplier")
      await external.getByRole("button", { name: "Mi expediente", exact: true }).click();
    await external.getByRole("button", { name: "Ver documento", exact: true }).first().tap();
    const dialog = external.locator("[data-iq-window]").last();
    await dialog.locator("canvas:visible").waitFor();
    assert.equal(await dialog.getByRole("button", { name: "Mover ventana" }).isVisible(), false);
    await dialog.getByRole("button",{name:"Ajustar ancho"}).click();
    await dialog.getByRole("button",{name:"Ampliar"}).click();
    await dialog.getByRole("button",{name:"Ampliar"}).click();
    const viewport=dialog.locator(".iq-pdf-viewport");
    await external.waitForFunction(()=>{const el=document.querySelector(".iq-pdf-viewport");return el.scrollHeight>el.clientHeight+10});
    await viewport.scrollIntoViewIfNeeded();
    const box=await viewport.boundingBox(), originalY=await external.evaluate(()=>scrollY);
    await external.mouse.move(box.x+box.width/2, Math.max(2, Math.min(830,box.y+box.height/2)));
    if (process.env.IQ_UX_BROWSER === "webkit") {
      await viewport.focus();
      await external.keyboard.press("PageDown");
    } else await external.mouse.wheel(0,160);
    await external.waitForFunction(()=>document.querySelector(".iq-pdf-viewport").scrollTop>0);
    assert.equal(await external.evaluate(()=>scrollY),originalY,"Fondo inmóvil al consultar PDF en "+kind);
    await external.setViewportSize({ width: 844, height: 390 });
    await dialog.getByRole("button", { name: "Maximizar ventana" }).tap();
    assert.ok(within(await dialog.boundingBox(), 844, 390));
    await dialog.getByRole("button", { name: "Cerrar", exact: true }).tap();
    await dialog.waitFor({ state: "detached" });
    if (kind === "customer") {
      const downloading = external.waitForEvent("download");
      await external.getByRole("link", {name:"Descargar", exact:true}).tap();
      const download = await downloading;
      assert.deepEqual(fs.readFileSync(await download.path()),assets.get("/fixtures/archivo.pdf"),"Descarga íntegra");
    }
    await external.setViewportSize({ width: 390, height: 844 });
  }
  console.log("PASS portales con perfiles externos y archivo autorizado en dispositivo táctil emulado");
  await mobile.close();
  assert.deepEqual(errors, []);
}
try {
  if (process.argv.includes("--scroll")) {
    const { testWindowScroll } = await import("./test-window-scroll.mjs");
    await testWindowScroll(chromium, origin);
  } else await testResponsiveWindows();
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
