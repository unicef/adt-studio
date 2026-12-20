import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../../packages/pipeline/package.json", import.meta.url));
const { chromium } = require("playwright");
const postcss = require("postcss");
const tailwind = require("@tailwindcss/postcss");
const axe = require("axe-core");
const runtime = fileURLToPath(new URL("..", import.meta.url));
const cssPath = fileURLToPath(new URL("../src/styles/globals.css", import.meta.url));
const { css } = await postcss([tailwind({ base: runtime })]).process(await readFile(cssPath, "utf8"), { from: cssPath });
const browser = await chromium.launch();
const variant = process.argv[2] ?? null;
assert.ok(variant === null || ["dock", "bar", "inline", "edge"].includes(variant));

try {
  for (const bundle of ["base.bundle.local.js", "activities.bundle.local.js"]) {
    const script = await readFile(new URL(`../../../assets/adt/${bundle}`, import.meta.url), "utf8");
    for (const width of [320, 375]) {
      for (const fontSize of [100, 200]) {
        for (const input of ["touch", "mouse", "keyboard"]) {
          const context = await browser.newContext({ viewport: { width, height: 640 }, hasTouch: true });
          try {
            const page = await context.newPage();
            page.on("pageerror", (error) => console.error(error));
            await page.route("http://reader.test/**", async (route) => {
              const pathname = new URL(route.request().url()).pathname;
              if (pathname === "/fixture.html") {
                await route.fulfill({
                  contentType: "text/html",
                  body: `<!doctype html><html lang="en"><head>
                    <meta charset="utf-8">
                    <meta name="viewport" content="width=device-width, initial-scale=1">
                    <meta name="title-id" content="activity">
                    <meta name="page-section-id" content="1">
                    <style>${css}
                      html { font-size: ${fontSize}%; }
                      main { display: block; padding-top: 900px; }
                      #response { display: block; }
                      #response { width: 100%; max-width: 100%; }
                      #word-grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); }
                      #right-cell { grid-column: 12; height: 24px; font-size: 16px; }
                      #long-activity { height: 900px; }
                      #after { height: 900px; }
                    </style>
                  </head><body>
                    <main id="content"><section data-section-type="activity_custom_test">
                      <h1>Activity</h1>
                      ${variant ? '<div id="word-grid" role="grid" aria-label="Word search"><button id="right-cell" role="gridcell" onclick="window.cellTaps++">A</button></div>' : ""}
                      <textarea id="response" aria-label="Response"></textarea>
                      ${variant ? '<div id="long-activity"></div>' : ""}
                    </section></main><div id="after"></div>
                    <script>
                      window.validationCalls = 0;
                      window.cellTaps = 0;
                      window.__adtPendingCustomActivities = [{
                        section: document.querySelector("section"),
                        handlers: { validate: () => { window.validationCalls++; return false; } }
                      }];
                    </script><script src="/runtime.js"></script>
                  </body></html>`,
                });
              } else if (pathname === "/runtime.js") {
                await route.fulfill({ contentType: "text/javascript", body: script });
              } else if (pathname === "/assets/config.json") {
                await route.fulfill({ json: {
                  languages: { available: ["en"], default: "en" },
                  features: { showNavigationControls: !!variant },
                  defaultSettings: { dockLayout: { position: variant || input === "keyboard" ? "bottom" : "top" } },
                } });
              } else if (pathname.endsWith("interface_translations.json")) {
                await route.fulfill({ json: { "submit-text": "Submit", "dock-label": "Reader controls" } });
              } else if (pathname === "/content/pages.json") {
                await route.fulfill({ json: [{ section_id: "activity", href: "fixture.html", page_number: 1 }] });
              } else {
                await route.fulfill({ status: 404, body: "" });
              }
            });
            await page.goto(`http://reader.test/fixture.html${variant ? `?activity-controls=${variant}` : ""}`);
            const submit = page.locator("main").getByRole("button", { name: "Submit", exact: true });
            await submit.waitFor();
            await page.waitForFunction(() => !document.querySelector("#activity-inline-actions button").disabled);
            const scenario = `${variant ?? "original"}, ${bundle}, ${width}px, text ${fontSize}%, ${input}`;
            assert.equal(await page.locator('meta[name="viewport"]').getAttribute("content"),
              "width=device-width, initial-scale=1, interactive-widget=resizes-content", scenario);
            if (variant) {
              const cell = page.locator("#right-cell");
              await cell.evaluate((element) => {
                element.scrollIntoView({ block: "center" });
                element.focus({ preventScroll: true });
              });
              await page.waitForFunction(() => !!document.querySelector('[aria-controls="activity-inline-actions"]'));
              if (width === 320 && fontSize === 100 && input === "keyboard") {
                await page.addScriptTag({ content: axe.source });
                const violations = await page.evaluate(async () => {
                  const result = await window.axe.run({
                    include: ["[data-activity-experiment]", "[data-reader-dock]", "[data-standalone-shortcut-bar]", "[data-activity-edge-shortcut]"],
                  });
                  return result.violations.map(({ id, description }) => ({ id, description }));
                });
                assert.deepEqual(violations, [], `${scenario}: automated accessibility violations`);
              }
              assert.equal(await cell.evaluate((element) => {
                const rect = element.getBoundingClientRect();
                return [0.2, 0.5, 0.8].every((x) => [0.2, 0.5, 0.8].every((y) =>
                  document.elementFromPoint(rect.x + rect.width * x, rect.y + rect.height * y)?.closest("#right-cell") === element));
              }), true, `${scenario}: focused cell is obscured`);
              const cellRect = await cell.boundingBox();
              await page.touchscreen.tap(cellRect.x + cellRect.width / 2, cellRect.y + cellRect.height / 2);
              assert.equal(await page.evaluate(() => window.cellTaps), 1, scenario);
              assert.equal(await page.evaluate(() => window.validationCalls), 0, scenario);
              assert.equal(await page.locator(".fixed.right-3").count(), 0, `${scenario}: legacy floating arrow remains`);
              assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${scenario}: horizontal overflow`);
              const shortcut = page.getByRole("button", { name: "Go to Submit", exact: true });
              if (variant === "edge") {
                const edge = page.locator("[data-activity-edge-shortcut]");
                const toggle = page.getByRole("button", { name: "Submit shortcut", exact: true });
                const settle = () => edge.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
                const expand = async () => {
                  await settle();
                  if (input === "keyboard") {
                    await toggle.focus();
                    await page.keyboard.press("Enter");
                  } else if (input === "touch") {
                    const box = await toggle.boundingBox();
                    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
                  } else {
                    await toggle.click();
                  }
                  await settle();
                  assert.equal(await edge.evaluate((element) => {
                    const rect = element.lastElementChild.getBoundingClientRect();
                    return document.elementFromPoint(rect.right - 2, rect.top + rect.height / 2)?.closest("[data-activity-edge-shortcut]") === element;
                  }), true, `${scenario}: expanded panel is off-screen`);
                };
                const covered = await edge.evaluate((element) => {
                  const toggle = element.firstElementChild.getBoundingClientRect();
                  const panel = element.lastElementChild.getBoundingClientRect();
                  const y = toggle.top + toggle.height / 2;
                  const hit = (x) => !!document.elementFromPoint(x, y)?.closest("[data-activity-edge-shortcut]");
                  return { width: toggle.width, beforeToggle: hit(toggle.left - 1), panel: hit(panel.left + 2) };
                });
                assert.deepEqual(covered, { width: 24, beforeToggle: false, panel: false }, `${scenario}: collapsed edge shortcut covers content`);
                const toggleBox = await toggle.boundingBox();
                assert.ok(toggleBox.width >= 24 && toggleBox.height >= 44, `${scenario}: edge target too small`);
                assert.equal(await toggle.getAttribute("aria-expanded"), "false", scenario);
                assert.equal(await edge.locator("[inert]").count(), 1, `${scenario}: collapsed panel is reachable`);
                await expand();
                assert.equal(await toggle.getAttribute("aria-expanded"), "true", scenario);
                assert.equal(await edge.locator("[inert]").count(), 0, scenario);
                if (width === 320 && fontSize === 100 && input === "keyboard") {
                  const violations = await page.evaluate(async () => (await window.axe.run({ include: ["[data-activity-edge-shortcut]"] }))
                    .violations.map(({ id, description }) => ({ id, description })));
                  assert.deepEqual(violations, [], `${scenario}: expanded edge shortcut violations`);
                }
                await shortcut.focus();
                await page.keyboard.press("Escape");
                assert.equal(await toggle.getAttribute("aria-expanded"), "false", `${scenario}: Escape did not collapse`);
                assert.equal(await toggle.evaluate((button) => button === document.activeElement), true, `${scenario}: Escape lost focus`);
                await expand();
              }
              if (input === "keyboard") {
                await shortcut.focus();
                await page.keyboard.press("Enter");
              } else {
                await shortcut.click();
              }
              assert.equal(await submit.evaluate((button) => button === document.activeElement), true, `${scenario}: shortcut did not focus Submit`);
              assert.equal(await page.evaluate(() => window.validationCalls), 0, `${scenario}: shortcut submitted the activity`);
            }
            if (input === "keyboard") {
              await page.locator("#response").focus();
              await page.keyboard.press("Tab");
              assert.equal(await submit.evaluate((button) => button === document.activeElement), true, scenario);
              const rect = await submit.boundingBox();
              assert.ok(rect && rect.y >= 0 && rect.y + rect.height <= 640, scenario);
              assert.equal(await submit.evaluate((button) => {
                const rect = button.getBoundingClientRect();
                return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest("button") === button;
              }), true, `${scenario}: focused Submit is obscured`);
              await page.keyboard.press("Enter");
              if (bundle === "base.bundle.local.js") {
                for (const height of [280, 640]) {
                  await page.setViewportSize({ width, height });
                  const dock = page.getByRole("group", { name: "Reader controls", exact: true });
                  await dock.waitFor();
                  const rect = await dock.boundingBox();
                  assert.ok(rect && Math.abs(rect.y + rect.height - height) < 1,
                    `${scenario}: gap below dock at ${height}px`);
                  if (variant) {
                    await submit.focus();
                    await submit.evaluate((button) => button.scrollIntoView({ block: "nearest" }));
                    const submitRect = await submit.boundingBox();
                    assert.ok(submitRect && submitRect.y >= 0 && submitRect.y + submitRect.height <= rect.y + 1,
                      `${scenario}: Submit is obscured at ${height}px (${JSON.stringify({ submit: submitRect, dock: rect })})`);
                  }
                }
              }
            } else {
              await page.locator("#response").focus();
              const targetBottom = await page.evaluate(() => {
                const footer = document.querySelector('[data-standalone-shortcut-bar], body[nav-position="bottom"] [data-reader-dock]');
                return Math.min(624, footer ? footer.getBoundingClientRect().top - 16 : 624);
              });
              await submit.evaluate((button, bottom) => {
                const rect = button.getBoundingClientRect();
                window.scrollBy(0, rect.bottom - bottom);
              }, targetBottom);
              const rect = await submit.boundingBox();
              assert.ok(rect && rect.y >= 0 && Math.abs(rect.y + rect.height - targetBottom) < 1, scenario);
              const x = rect.x + rect.width / 2;
              const y = rect.y + rect.height - 6;
              assert.equal(await page.evaluate(({ x, y }) => {
                return document.elementFromPoint(x, y)?.closest("button") === document.querySelector("#activity-inline-actions button");
              }, { x, y }), true, scenario);
              if (input === "touch") await page.touchscreen.tap(x, y);
              else await page.mouse.click(x, y);
              const after = await submit.boundingBox();
              assert.ok(after && Math.abs(after.y - rect.y) < 2, `${scenario}: Submit moved during activation`);
            }
            await page.waitForFunction(() => window.validationCalls === 1);
            assert.equal(await page.evaluate(() => window.validationCalls), 1, scenario);
            if (variant && input === "mouse") {
              await page.locator('[data-activity-experiment] button[role="combobox"]').click();
              await page.getByRole("option", { name: "3. Link before the activity", exact: true }).click();
              assert.equal(new URL(page.url()).searchParams.get("activity-controls"), "inline", scenario);
              assert.equal(await page.evaluate(() => window.validationCalls), 1, scenario);
              await page.reload();
              await page.locator('[data-activity-experiment]').waitFor();
              assert.equal(new URL(page.url()).searchParams.get("activity-controls"), "inline", scenario);
            }
            console.log(`PASS ${scenario}`);
          } finally {
            await context.close();
          }
        }
      }
    }
  }
} finally {
  await browser.close();
}
