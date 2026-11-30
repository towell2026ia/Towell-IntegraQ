import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const sizes = [
  [1920, 1080],
  [1366, 768],
  [768, 1024],
  [390, 844],
];
const equipment = Array.from({ length: 81 }, (_, i) => ({
  id: "qa-" + i,
  code: "QA-LON-" + String(i + 1).padStart(3, "0"),
  name: ["Calibrador digital", "Micrómetro exterior", "Indicador de carátula"][i % 3],
  location: "Laboratorio de metrología",
  owner: "Calidad",
  activity: "calibration",
  isReferenceStandard: i % 7 === 1,
  standard: "Certificado externo",
  status: "current",
  nextDueDate: "2027-06-01",
  lastCompletedAt: "2026-06-01",
  frequencyMonths: 12,
  history: [],
}));
const baseMain = process.argv.includes("--main-before");
const closeSelector = baseMain ? "button[title=Cerrar]" : ".iq-window-bar button:last-child";
const panel = ".metrology-manager-modal",
  list = ".metrology-manager-list",
  form = ".metrology-adjust-form";
const waitForInput = (page) => page.waitForTimeout(160);

async function state(page) {
  return page.evaluate(
    ({ panel, list, form, closeSelector }) => {
      const q = (s) => document.querySelector(s);
      const rect = (el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { x, y, width, height };
      };
      const positions = Object.fromEntries(
        [
          "html",
          "body",
          ".app-frame",
          ".main-shell",
          ".workspace",
          ".sidebar-nav",
          ".metrology-manager-backdrop",
        ].map((s) => [s, [q(s)?.scrollLeft ?? 0, q(s)?.scrollTop ?? 0]]),
      );
      const member = (s) => {
        const el = q(s);
        return { top: el.scrollTop, range: el.scrollHeight - el.clientHeight, rect: rect(el) };
      };
      function reachable(el) {
        const r = el.getBoundingClientRect(),
          x = r.x + r.width / 2,
          y = r.y + r.height / 2;
        return (
          x >= 0 &&
          y >= 0 &&
          x < innerWidth &&
          y < innerHeight &&
          el.contains(document.elementFromPoint(x, y))
        );
      }
      const close = q(panel + " " + closeSelector),
        save = q(form + " button[type=submit]");
      function luminance(rgb) {
        const v = rgb
          .match(/[\d.]+/g)
          .slice(0, 3)
          .map((n) => Number(n) / 255)
          .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4));
        return v[0] * 0.2126 + v[1] * 0.7152 + v[2] * 0.0722;
      }
      const bg = getComputedStyle(close).backgroundColor;
      const color = luminance(getComputedStyle(close).color),
        ground = luminance(bg);
      const contrast = (Math.max(color, ground) + 0.05) / (Math.min(color, ground) + 0.05);
      return {
        contrast,
        positions,
        width: innerWidth,
        height: innerHeight,
        dpr: devicePixelRatio,
        dialog: member(panel),
        list: member(list),
        form: member(q(".metrology-adjust-fields") ? ".metrology-adjust-fields" : form),
        header: rect(q(panel + " > header")),
        close: reachable(close),
        save: reachable(save),
      };
    },
    { panel, list, form, closeSelector },
  );
}
async function point(locator) {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return {
      x: Math.max(1, Math.min(innerWidth - 2, r.left + Math.min(25, r.width / 3))),
      y: Math.max(1, Math.min(innerHeight - 2, r.top + Math.min(r.height * 0.5, 120))),
    };
  });
}
async function wheel(page, loc, dy, precision = false) {
  const { x, y } = await point(loc);
  await page.mouse.move(x, y);
  if (precision) {
    for (let i = 0; i < 8; i++) await page.mouse.wheel(0.5, dy / 8);
  } else await page.mouse.wheel(0, dy);
  await waitForInput(page);
}
async function swipe(page, cdp, loc, up = true) {
  const box = await loc.boundingBox();
  const x = box.x + Math.min(30, box.width / 2);
  const delta = Math.min(box.height * 0.55, 100) * (up ? -1 : 1);
  const y = box.y + box.height * 0.5 - delta / 2;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let i = 1; i <= 6; i++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y: y + (delta * i) / 6 }],
    });
    await page.waitForTimeout(24);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(450);
}
export async function testWindowScroll(chromium, origin) {
  const before = baseMain || process.argv.includes("--before"),
    phase = baseMain ? "main" : before ? "antes" : "despues";
  const dir = process.env.IQ_UX_EVIDENCE,
    rows = [],
    errors = [],
    extra = [];
  if (dir) fs.mkdirSync(dir, { recursive: true });
  for (const [width, height] of sizes) {
    if (process.env.IQ_UX_TEST_WIDTH && width !== Number(process.env.IQ_UX_TEST_WIDTH)) continue;
    const touch = width <= 768;
    const context = await chromium.launchPersistentContext("", {
      executablePath: process.env.IQ_UX_CHROME || undefined,
      viewport: { width, height },
      hasTouch: touch,
      deviceScaleFactor: 1,
    });
    try {
      const page = await context.newPage(),
        settings = await context.newPage();
      page.setDefaultTimeout(7500);
      await settings.goto("chrome://settings/appearance");
      const cdp = await context.newCDPSession(page);
      await page.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === "/api/metrology/workspace") {
          assert.equal(route.request().method(), "GET");
          return route.fulfill({
            json: { workspace: { assets: equipment, reports: [] }, storage: "supabase" },
          });
        }
        return route.continue();
      });
      page.on("pageerror", (err) => errors.push(err.message));
      await page.goto(origin + "/workspace#calibrations");
      for (const zoom of [1, 1.25, 1.5]) {
        await settings.evaluate((z) => chrome.settingsPrivate.setDefaultZoom(z), zoom);
        await page.bringToFront();
        await page.waitForFunction((z) => Math.abs(devicePixelRatio - z) < 0.01, zoom);
        await page.getByRole("button", { name: "Editar o ajustar", exact: true }).click();
        const win = page.locator(panel);
        await win.locator(closeSelector).waitFor();
        await win
          .locator(list + " button")
          .nth(80)
          .waitFor({ state: "attached" });
        const fields = (await page.locator(".metrology-adjust-fields").count())
          ? page.locator(".metrology-adjust-fields")
          : page.locator(form);
        const initial = await state(page),
          steps = {};
        const shot = async (tag) => {
          if (dir)
            await page.screenshot({
              path: path.join(
                dir,
                [phase, width + "x" + height, Math.round(zoom * 100), tag].join("-") + ".png",
              ),
            });
        };
        const keepShot = zoom === 1 && (width === 1366 || width === 390);
        if (keepShot) await shot("al-abrir");
        // The exposed backdrop is inside the actual module and may itself be in a scrolling shell.
        await page.mouse.move(1, 1);
        await page.mouse.wheel(0, 360);
        await waitForInput(page);
        steps.fondo = await state(page);
        await shot("rueda-sobre-fondo");
        await wheel(page, page.locator(list), 260);
        steps.ruedaLista = await state(page);
        await wheel(page, fields, 250, true);
        steps.precisionFormulario = await state(page);
        if (keepShot) await shot("tras-desplazar");
        if (touch) {
          await page.locator(list).evaluate((el) => {
            el.scrollTop = 0;
          });
          await swipe(page, cdp, page.locator(list));
          steps.tactoLista = await state(page);
          await fields.evaluate((el) => {
            el.scrollTop = 0;
          });
          await swipe(page, cdp, fields);
          steps.tactoFormulario = await state(page);
        }
        await fields.evaluate((el) => {
          el.scrollTop = 0;
          el.focus({ preventScroll: true });
        });
        await page.keyboard.press("PageDown");
        await page.waitForTimeout(300);
        steps.teclado = await state(page);
        for (const loc of [page.locator(list), fields]) {
          await loc.evaluate((el) => {
            el.scrollTop = el.scrollHeight;
          });
          await wheel(page, loc, 560);
          if (touch && !before) await swipe(page, cdp, loc);
        }
        steps.limite = await state(page);
        for (const loc of [page.locator(list), fields]) {
          await loc.evaluate(el => { el.scrollTop = 0; });
          await wheel(page, loc, -360);
          if (touch && !before) await swipe(page, cdp, loc, false);
        }
        steps.limiteSuperior = await state(page);
        const missingFields = [];
        if (!before) {
          const controls = win.locator(
            "form input:not(:disabled),form textarea:not(:disabled),form select:not(:disabled),form button:not(:disabled)",
          );
          const seen = new Set(),
            total = await controls.count();
          await controls.first().focus();
          for (let n = 0; n < total * 5 && seen.size < total; n++) {
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            const field = await controls.evaluateAll((els) => {
              const index = els.indexOf(document.activeElement);
              if (index < 0) return null;
              const el = els[index],
                r = el.getBoundingClientRect();
              return {
                index,
                hit: el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
              };
            });
            if (field?.hit) seen.add(field.index);
            await page.keyboard.press("Tab");
          }
          for (let i = 0; i < total; i++)
            if (!seen.has(i))
              missingFields.push(
                await controls.nth(i).evaluate((el) => el.labels?.[0]?.innerText || el.textContent),
              );
        }
        const back = JSON.stringify(initial.positions);
        const check = (ok, name) => {
          if (!ok) failures.push(name);
        };
        const failures = missingFields.map((label) => "acceso por teclado: " + label);
        const scrolled = (v, base) => base.range <= 1 || v.top > 0;
        check(
          scrolled(steps.ruedaLista.list, initial.list) && steps.ruedaLista.form.top === initial.form.top,
          "rueda independiente lista",
        );
        check(
          scrolled(steps.precisionFormulario.form, initial.form) &&
            steps.precisionFormulario.list.top === steps.ruedaLista.list.top,
          "precisión independiente formulario",
        );
        if (touch) {
          check(
            scrolled(steps.tactoLista.list, initial.list) &&
              steps.tactoLista.form.top === steps.precisionFormulario.form.top,
            "tacto lista",
          );
          check(
            scrolled(steps.tactoFormulario.form, initial.form) &&
              steps.tactoFormulario.list.top === steps.tactoLista.list.top,
            "tacto formulario",
          );
        }
        check(scrolled(steps.teclado.form, initial.form), "teclado formulario");
        for (const s of [initial, ...Object.values(steps)]) {
          check(JSON.stringify(s.positions) === back, "fondo móvil");
          check(Math.abs(s.header.y - initial.header.y) < 1.5, "encabezado desplazado");
          check(s.dialog.top === 0, "panel desplazado");
          check(s.close, "X inaccesible");
          if (!before) check(s.contrast >= 4.5, "contraste X");
          check(s.save, "guardar recortado");
        }
        if (!before && zoom === 1 && (width === 390 || width === 1366)) {
          const notes = win.getByLabel("Observaciones");
          await notes.fill("Borrador local para comprobar el tamaño");
          if (width === 390) {
            await page.setViewportSize({ width, height: height - 320 });
            await page.waitForTimeout(150);
            const reduced = await state(page);
            check(reduced.close && reduced.save, "controles con área de teclado");
            check(
              await notes.evaluate((el) => {
                const r = el.getBoundingClientRect();
                return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
              }),
              "campo enfocado con área de teclado",
            );
            await page.setViewportSize({ width, height });
          }
          await win.getByRole("button", { name: "Maximizar ventana" }).click();
          await win.getByRole("button", { name: "Restaurar ventana" }).click();
          if (width === 1366) {
            const edge = win.locator('[data-window-edge="w"]'),
              b = await edge.boundingBox();
            await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
            await page.mouse.down();
            await page.mouse.move(b.x + 140, b.y + b.height / 2);
            await page.mouse.up();
            check((await win.boundingBox()).width < initial.dialog.rect.width - 50, "redimensión del panel");
          }
          check((await notes.inputValue()) === "Borrador local para comprobar el tamaño", "borrador perdido");
          const resized = await state(page);
          check(resized.close && resized.save, "controles tras redimensionar");
        }
        await win.locator(closeSelector).click();
        await win.waitFor({ state: "detached" });
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.mouse.move(Math.floor(initial.width * 0.7), Math.floor(initial.height * 0.7));
        await page.mouse.wheel(0, 400);
        await waitForInput(page);
        const unlocked = await page.evaluate(() => document.scrollingElement.scrollTop);
        check(unlocked > 0, "fondo inmóvil tras cierre");
        rows.push({
          size: [width, height],
          zoom,
          initial,
          steps,
          unlocked,
          failures: [...new Set(failures)],
        });
        console.log(phase, width, height, zoom, rows.at(-1).failures.join(", ") || "PASS");
      }
      if (!before && width === 1366) {
        await settings.evaluate(() => chrome.settingsPrivate.setDefaultZoom(1));
        await page.bringToFront();
        await page.waitForFunction(() => devicePixelRatio === 1);
        await testEmbeddedScroll(page, extra);
        await testNestedAndUsers(page, origin, extra);
      }
    } finally {
      await context.close();
    }
  }
  if (dir)
    fs.writeFileSync(path.join(dir, phase + ".json"), JSON.stringify({ rows, extra, errors }, null, 2));
  assert.deepEqual(errors, []);
  if (!before)
    assert.deepEqual(
      rows.filter((r) => r.failures.length).map((r) => [r.size, r.zoom, r.failures]),
      [],
    );
}

async function testEmbeddedScroll(page, extra) {
  // Exercise the same workspace inside a bounded host, where the document is stationary.
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    const shell = document.querySelector(".main-shell");
    shell.style.height = "100dvh";
    shell.style.overflowY = "auto";
    shell.scrollTop = 40;
  });
  await page.getByRole("button", { name: "Editar o ajustar", exact: true }).click();
  await page.locator(panel + " .iq-window-bar").waitFor();
  const base = await state(page);
  assert.ok(
    await page
      .locator(".main-shell")
      .evaluate((el) => el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY === "hidden"),
  );
  await page.mouse.move(2, 80);
  await page.mouse.wheel(0, 360);
  await waitForInput(page);
  assert.deepEqual((await state(page)).positions, base.positions);
  await page.locator(panel + " .iq-window-bar button:last-child").click();
  assert.equal(
    await page.locator(".main-shell").evaluate((el) => el.scrollTop),
    base.positions[".main-shell"][1],
  );
  await page.mouse.move(1050, 500);
  await page.mouse.wheel(0, 320);
  await waitForInput(page);
  assert.ok(
    (await page.locator(".main-shell").evaluate((el) => el.scrollTop)) > base.positions[".main-shell"][1],
  );
  extra.push("Contenedor desplazable de la aplicación bloqueado y restaurado en su posición original");
}
async function testNestedAndUsers(page, origin, extra) {
  await page.goto(origin + "/workspace#access");
  await page.getByRole("button", { name: "Nuevo usuario", exact: true }).click();
  const users = page.getByRole("dialog", { name: "Nuevo usuario" });
  await users.locator(".iq-window-bar").waitFor();
  await page.setViewportSize({ width: 390, height: 640 });
  await page.waitForFunction(() => {
    const b = document.querySelector(".user-account-modal").getBoundingClientRect();
    return b.width <= innerWidth && b.right <= innerWidth + 1 && b.bottom <= innerHeight + 1;
  });
  const rootY = await page.evaluate(() => scrollY);
  const field = users.locator("form input").first();
  await field.focus();
  const scrollRegion = await field.evaluateHandle((el) => {
    for (let p = el.parentElement; p; p = p.parentElement)
      if (p.scrollHeight > p.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
    return null;
  });
  const region = scrollRegion.asElement();
  assert.ok(region, "Formulario de usuarios desplazable");
  await region.evaluate((el) => {
    el.scrollTop = 0;
  });
  const position = await region.evaluate((el) => {
    const r = el.getBoundingClientRect();
    for (const fraction of [0.45, 0.65, 0.25, 0.8]) {
      const x = Math.max(2, Math.min(innerWidth - 2, r.x + r.width * 0.55)),
        y = Math.max(2, Math.min(innerHeight - 2, r.y + r.height * fraction));
      if (el.contains(document.elementFromPoint(x, y))) return { x, y };
    }
    throw Error(
      "Formulario inaccesible " +
        JSON.stringify({
          cls: el.className,
          r: r.toJSON(),
          panel: el.closest("[role=dialog]")?.getBoundingClientRect().toJSON(),
          hit: document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.outerHTML.slice(0, 70),
        }),
    );
  });
  await page.mouse.move(position.x, position.y);
  await page.mouse.wheel(0, 280);
  await waitForInput(page);
  assert.ok((await region.evaluate((el) => el.scrollTop)) > 0, "Rueda en administración de usuarios");
  assert.equal(await page.evaluate(() => scrollY), rootY);
  await users.locator(".iq-window-bar button:last-child").click();
  await page.goto(origin);
  await page.getByRole("button", { name: "Ventana del portal" }).click();
  const parent = page.getByRole("dialog", { name: "Prueba de portal" });
  await parent.getByRole("button", { name: "Confirmar" }).click();
  const child = page.getByRole("dialog", { name: "¿Continuar?" });
  await child.locator(".iq-window-bar").waitFor();
  const old = await parent.evaluate((el) => el.scrollTop);
  await page.mouse.move(2, 80);
  await page.mouse.wheel(0, 300);
  await waitForInput(page);
  assert.equal(await parent.evaluate((el) => el.scrollTop), old);
  await page.keyboard.press("Escape");
  await child.waitFor({ state: "detached" });
  assert.ok(await page.locator("html").evaluate((el) => el.hasAttribute("data-iq-scroll-locked")));
  await wheel(page, parent, 240);
  assert.ok(
    (await parent.evaluate((el) => el.scrollTop)) > old,
    "La ventana padre recupera su desplazamiento",
  );
  await parent.locator(".iq-window-bar button:last-child").click();
  assert.equal(await page.locator("[data-iq-scroll-locked],[data-iq-window-background]").count(), 0);
  extra.push("Formulario real de usuarios y confirmación anidada con restauración por nivel");
}
