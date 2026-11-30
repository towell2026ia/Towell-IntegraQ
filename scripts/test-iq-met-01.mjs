// Isolated browser + PostgreSQL. Optional private input is used only on this machine.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const tools = process.env.IQ_MET_TEST_TOOLS ? createRequire(path.resolve(process.env.IQ_MET_TEST_TOOLS, "package.json")) : require;
const { default: EmbeddedPostgres } = await import(pathToFileURL(tools.resolve("embedded-postgres")).href);
const { chromium } = tools("playwright");
const vite = createRequire(require.resolve("vitest/package.json"));
const { build } = await import(pathToFileURL(vite.resolve("vite")).href);
const actor = randomUUID();
const fixed = { id: "equipment-tow-lon-011", code: "TOW-LON-011", publicToken: randomUUID(), name: "Equipo de prueba", location: "Laboratorio", owner: "Calidad", standard: "F-CA-37", activity: "verification", frequencyMonths: 2, frequencyDays: 60, lastCompletedAt: "", nextDueDate: "", schedulePending: true, evidenceCount: 0 };
const backupPath = process.env.IQ_MET_TEST_SNAPSHOT;
const original = backupPath ? JSON.parse(readFileSync(backupPath, "utf8")).record.values : { assets: [fixed, { ...fixed, id: randomUUID(), code: "TOW-LON-044", publicToken: randomUUID(), lastCompletedAt: "2026-11-27", nextDueDate: "2027-02-27", frequencyMonths: 3, frequencyDays: undefined }, { ...fixed, id: "pattern", code: "QA-PAT", publicToken: randomUUID(), activity: "calibration", isReferenceStandard: true }], reports: [] };
const entry = path.resolve("iq-met-entry.tsx");
const bundle = await build({ configFile: false, envFile: false, logLevel: "error", resolve: { alias: { "@": path.resolve("src") } },
  plugins: [{ name: "isolated-metrology", resolveId(id) { if (path.basename(id) === "iq-met-entry") return entry; }, load(id) {
    if (path.resolve(id) === entry) return `import {createRoot} from 'react-dom/client';
      import {CalibrationsModule} from './src/components/modules/calibrations-module';import './src/app/globals.css';
      const accept=()=>{};function Test(){return <CalibrationsModule onAssetsChange={accept} session={{userType:'Administrador',authUserId:'${actor}',name:'Pruebas',position:'Calidad'}}/>}
      createRoot(document.getElementById('root')).render(<Test/>);`;
  } }], define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  build: { write: false, cssCodeSplit: false, lib: { entry: "iq-met-entry", formats: ["es"], fileName: "ui" }, rolldownOptions: { output: { codeSplitting: false } } } });
const output = (Array.isArray(bundle) ? bundle[0] : bundle).output;
const script = output.find(f => f.type === "chunk").code;
const css = output.find(f => f.fileName.endsWith(".css")).source;
const directory = mkdtempSync(path.join(backupPath ? path.dirname(backupPath) : tmpdir(), "iq-met-test-"));
const pg = new EmbeddedPostgres({ databaseDir: directory, persistent: false, user: "postgres", password: randomUUID(), port: 55489,
  initdbFlags: ["--encoding=UTF8"], postgresFlags: ["-c", "listen_addresses=127.0.0.1"], onLog() {}, onError() {} });
await pg.initialise();
await pg.start();
const db = pg.getPgClient(), second = pg.getPgClient();
let browser;
try {
  await Promise.all([db.connect(), second.connect()]);
  await db.query(`create role anon; create role authenticated; create role service_role;
    create table form_records(id uuid default gen_random_uuid(),record_number text unique,values jsonb,updated_at timestamptz default now());
    create table audit_log(actor_id uuid,action text,resource_type text,resource_id text,metadata jsonb);
    insert into form_records(record_number,values) values ('METROLOGY-WORKSPACE','{}');`);
  await db.query("update form_records set values=$1", [original]);
  await db.query(readFileSync("supabase/migrations/20261130192342_iq_met_01_asset_save.sql", "utf8"));
  const workspace = async () => (await db.query("select values from form_records")).rows[0].values;
  assert.deepEqual(await workspace(), JSON.parse(JSON.stringify(original)));
  const save = async (before, asset, report = null, conn = db) => (await conn.query("select iq_metrology_save_asset($1,$2,$3,$4) as saved", [actor, before, asset, report])).rows[0].saved;
  const [a,b] = original.assets;
  // Hold the first lock until a second connection has submitted its stale edit.
  await db.query("begin");
  await save(a, { ...a, owner: "A" });
  const stale = assert.rejects(save(a, { ...a, owner: "B" }, null, second), /MET_CONFLICT/);
  await db.query("commit"); await stale;
  await Promise.all([save({ ...a, owner: "A" }, a), save(b, { ...b, owner: "B" }, null, second)]);
  await save({ ...b, owner: "B" }, b);
  await assert.rejects(save(a, { ...a, publicToken: "replacement" }), /MET_INVALID/);
  await assert.rejects(save(a, { ...a, code: b.code }), /MET_DUPLICATE_CODE/);
  const added = { ...fixed, id: randomUUID(), code: "IQ-MET-TEST" }; delete added.publicToken;
  const created = await save(null, added), retried = await save(null, added);
  assert.deepEqual(created.workspace, retried.workspace);
  const newAsset = created.workspace.assets[0];
  const report = { id: randomUUID(), assetId: added.id, assetCode: added.code, performedByUserId: actor };
  const updated = { ...newAsset, evidenceCount: 1 };
  await save(newAsset, updated, report); await save(newAsset, updated, report);
  assert.equal((await workspace()).reports.filter(r => r.id === report.id).length, 1);
  // A failed audit insert must roll back the same transaction.
  await db.query("alter table audit_log add constraint test_fail check (false) not valid");
  await assert.rejects(save(a, { ...a, owner: "Rollback" }), /test_fail/);
  await db.query("alter table audit_log drop constraint test_fail");
  assert.deepEqual((await workspace()).assets.find(v => v.id === a.id), a);
  await db.query("update form_records set values=$1", [original]);

  browser = await chromium.launch({ headless: true, ...(process.env.IQ_MET_CHROME ? { executablePath: process.env.IQ_MET_CHROME } : {}) });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(6000);
  const errors = []; page.on("pageerror", e => errors.push(e.message));
  let failLoad = true, failSave = false;
  await page.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== "https://iq-met.test") return route.abort();
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<meta charset=utf-8><div id="root"></div>' });
    if (url.pathname !== "/api/metrology/workspace") return route.abort();
    if (req.method() === "GET") {
      if (failLoad) { failLoad=false; return route.fulfill({ status: 503, json: { error: "Expediente no disponible" } }); }
      return route.fulfill({ json: { workspace: await workspace() } });
    }
    if (failSave) { failSave=false; return route.fulfill({ status: 503, json: { error: "El guardado no fue confirmado." } }); }
    const body = req.postDataJSON();
    try { return await route.fulfill({ json: await save(body.before, body.asset, body.report) }); }
    catch (e) {
      if (e.message !== "MET_CONFLICT") throw e;
      return route.fulfill({ status: 409, json: { error: "Otra sesión modificó el equipo.", current: (await workspace()).assets.find(row => row.id === body.asset.id) } });
    }
  });
  async function loadPage() {
    await page.goto("https://iq-met.test"); await page.addStyleTag({ content: css }); await page.addScriptTag({ type: "module", content: script });
  }
  await loadPage();
  await page.getByRole("button", { name: "Volver a conectar" }).click();
  await page.getByRole("button", { name: "Editar o ajustar" }).click();
  const dialog = page.getByRole("dialog");
  async function moveDialog() {
    const header = dialog.locator(":scope > :first-child");
    const bounds = await header.boundingBox();
    await page.mouse.move(bounds.x + 60, bounds.y + 12); await page.mouse.down();
    await page.mouse.move(bounds.x + 75, bounds.y + 24); await page.mouse.up();
    assert.notEqual((await header.boundingBox()).x, bounds.x);
  }
  await moveDialog();
  const expected = JSON.parse(JSON.stringify(original));
  for (const [index, item] of expected.assets.entries()) {
    await dialog.locator(".metrology-manager-list button").nth(index).click();
    const form = dialog.locator("form");
    if (item.code === "TOW-LON-011" || item.code === "TOW-LON-044") {
      const date = form.getByLabel("Fecha base"); await date.fill(""); await date.fill(item.lastCompletedAt);
    }
    const value = "IQ-MET-01 · " + index;
    await form.getByLabel("Observaciones").fill(value);
    if (index === 0) {
      failSave = true; await form.getByRole("button", { name: "Guardar ajuste" }).click();
      await form.getByRole("alert").waitFor(); assert.equal(await form.getByLabel("Observaciones").inputValue(), value);
      await save(item, { ...item, owner: "Sesión concurrente" }, null, second);
      await form.getByRole("button", { name: "Guardar ajuste" }).click();
      await form.getByRole("button", { name: "Usar esta versión y reintentar mi ajuste" }).click();
      item.owner = "Sesión concurrente";
    } else { await form.getByRole("button", { name: "Guardar ajuste" }).click(); }
    await page.waitForFunction(v => document.querySelector(".metrology-adjust-form textarea")?.value === v &&
      !document.querySelector(".metrology-adjust-form button[type=submit]")?.disabled && !document.querySelector(".metrology-adjust-form [role=alert]"), value);
    item.observations = value;
    assert.deepEqual((await workspace()).assets[index], item);
  }
  assert.deepEqual(await workspace(), JSON.parse(JSON.stringify(expected)));
  await loadPage();
  await page.getByRole("button", { name: "Editar o ajustar" }).click();
  assert.equal(await dialog.locator("textarea").inputValue(), expected.assets[0].observations);
  await dialog.getByTitle("Cerrar").click();
  await page.getByRole("button", { name: "Nuevo equipo" }).click();
  await moveDialog();
  await dialog.getByTitle("Cerrar").click();
  for (const item of [original.assets.find(v => v.activity === "verification" && !v.isReferenceStandard),
    original.assets.find(v => v.activity === "calibration" || v.isReferenceStandard)]) {
    assert.ok(item);
    await page.locator(".metrology-agent-controls select").selectOption(item.id);
    await page.locator(".metrology-native-workflow footer button").click();
    await moveDialog();
    const date = dialog.locator('input[type="date"]');
    await date.fill(""); assert.equal(await dialog.locator("button[type=submit]").isDisabled(), true);
    await dialog.getByTitle("Cerrar").click();
  }
  await page.getByTitle("Ver QR del equipo").first().click(); await moveDialog();
  await dialog.getByTitle("Cerrar").click();
  await page.setViewportSize({ width: 375, height: 640 });
  await page.getByRole("button", { name: "Editar o ajustar" }).click();
  await dialog.getByRole("button", { name: "Guardar ajuste" }).scrollIntoViewIfNeeded();
  assert.ok(await dialog.getByRole("button", { name: "Guardar ajuste" }).isVisible());
  assert.deepEqual(errors, []);
  console.log("PASS", expected.assets.length, "browser edits and database readbacks; preserved IDs, QR, reports, certificates and all unrelated fields. Passed concurrency, conflict review, retry, audit rollback, reload and modal movement.");
} finally {
  await browser?.close(); await Promise.all([db.end(), second.end()]); await pg.stop();
}
