import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../../packages/pipeline/package.json", import.meta.url));
const { chromium } = require("playwright");
const postcss = require("postcss");
const tailwind = require("@tailwindcss/postcss");
const runtime = fileURLToPath(new URL("..", import.meta.url));
const cssPath = fileURLToPath(new URL("../src/styles/globals.css", import.meta.url));
const { css } = await postcss([tailwind({ base: runtime })]).process(await readFile(cssPath, "utf8"), { from: cssPath });
const browser = await chromium.launch();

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
                      #after { height: 900px; }
                    </style>
                  </head><body>
                    <main id="content"><section data-section-type="activity_custom_test">
                      <h1>Activity</h1><textarea id="response" aria-label="Response"></textarea>
                    </section></main><div id="after"></div>
                    <script>
                      window.validationCalls = 0;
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
                  features: {},
                  defaultSettings: { dockLayout: { position: input === "keyboard" ? "bottom" : "top" } },
                } });
              } else if (pathname.endsWith("interface_translations.json")) {
                await route.fulfill({ json: { "submit-text": "Submit", "dock-label": "Reader controls" } });
              } else if (pathname === "/content/pages.json") {
                await route.fulfill({ json: [{ section_id: "activity", href: "fixture.html", page_number: 1 }] });
              } else {
                await route.fulfill({ status: 404, body: "" });
              }
            });
            await page.goto("http://reader.test/fixture.html");
            const submit = page.locator("main").getByRole("button", { name: "Submit", exact: true });
            await submit.waitFor();
            await page.waitForFunction(() => !document.querySelector("main button").disabled);
            const scenario = `${bundle}, ${width}px, text ${fontSize}%, ${input}`;
            assert.equal(await page.locator('meta[name="viewport"]').getAttribute("content"),
              "width=device-width, initial-scale=1, interactive-widget=resizes-content", scenario);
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
                }
              }
            } else {
              await submit.evaluate((button) => {
                const rect = button.getBoundingClientRect();
                window.scrollBy(0, rect.bottom - 624);
              });
              const rect = await submit.boundingBox();
              assert.ok(rect && rect.y >= 0 && Math.abs(rect.y + rect.height - 624) < 1, scenario);
              const x = rect.x + rect.width / 2;
              const y = rect.y + rect.height - 6;
              assert.equal(await page.evaluate(({ x, y }) => {
                return document.elementFromPoint(x, y)?.closest("button") === document.querySelector("main button");
              }, { x, y }), true, scenario);
              if (input === "touch") await page.touchscreen.tap(x, y);
              else await page.mouse.click(x, y);
              const after = await submit.boundingBox();
              assert.ok(after && Math.abs(after.y - rect.y) < 2, `${scenario}: Submit moved during activation`);
            }
            await page.waitForFunction(() => window.validationCalls === 1);
            assert.equal(await page.evaluate(() => window.validationCalls), 1, scenario);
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
