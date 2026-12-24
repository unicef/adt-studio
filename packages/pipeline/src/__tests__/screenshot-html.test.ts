import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  buildScreenshotHtml,
  FITB_HYDRATION_SCRIPT,
  SCREENSHOT_CONTENT_SECURITY_POLICY,
  SCREENSHOT_SHELL_DEFINITION_DIGEST,
  importedPresentationContentSecurityPolicy,
} from "../screenshot-html.js"

function createWebAssets(webAssetsDir: string): void {
  fs.mkdirSync(webAssetsDir, { recursive: true })
  fs.writeFileSync(
    path.join(webAssetsDir, "tailwind_css.css"),
    "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n",
  )
}

describe("buildScreenshotHtml", () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "screenshot-html-"))
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it("wraps screenshot content in a page-level main and generated #content wrapper", async () => {
    const webAssetsDir = path.join(tmpDir, "assets-web")
    createWebAssets(webAssetsDir)

    const html = await buildScreenshotHtml({
      sectionHtml: '<section data-section-id="s1"><p>Hello</p></section>',
      images: new Map(),
      webAssetsDir,
      language: "en",
    })

    expect((html.match(/<main\b/g) ?? [])).toHaveLength(1)
    expect(html).toContain('<body class="min-h-screen flex items-center justify-center">')
    expect(html).toContain('<main class="w-full">')
    expect(html).toContain('<div id="content">')
  })

  it("pins the manual recipe version to the static document and font emission", async () => {
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(path.join(webAssetsDir, "fonts"), { recursive: true })
    fs.writeFileSync(path.join(webAssetsDir, "tailwind_css.css"), "")
    fs.writeFileSync(path.join(webAssetsDir, "fonts", "Merriweather-VariableFont.woff2"), "regular fixture")
    fs.writeFileSync(path.join(webAssetsDir, "fonts", "Merriweather-Italic-VariableFont.woff2"), "italic fixture")
    const html = await buildScreenshotHtml({
      sectionHtml: "<p>Complete [[blank:item-1:answer]]</p>",
      label: "book", images: new Map(), webAssetsDir,
      typographyCss: ".fixture { font-size: 17px; }",
      baseHref: "https://example.invalid/", stylesheets: ["fixture.css"],
    })
    // Rendering semantics changes require a definition-version bump as well
    // as updating this fixture. Exclude compiler output: an empty stylesheet
    // retains @source directives containing temporary paths.
    const staticDocument = html.replace(/<style>[\s\S]*?<\/style>/, "<style>compiled CSS fixture</style>")
    // Do not update these pins without checking the manual definition version.
    // Literal assertions cannot be rewritten by Vitest's snapshot update flag.
    expect(SCREENSHOT_SHELL_DEFINITION_DIGEST).toBe("95012df3febd4aaece4ac9fcf2a0cc33afc8e8a3ce582eb6f70d744bb2d0f97c")
    expect(createHash("sha256").update(staticDocument).digest("hex")).toBe("20fd59f43df7569b8a4b3e447e5bd90d6c1e1998b7f97b05c058791549602712")
  })

  // The reviewer compares this screenshot with the original page, so it has
  // to lay the section out the way the reader will.
  it("renders a right-to-left book right to left", async () => {
    const webAssetsDir = path.join(tmpDir, "assets-web")
    createWebAssets(webAssetsDir)
    const build = (language?: string) =>
      buildScreenshotHtml({
        sectionHtml: '<section data-section-id="s1"><p>متن</p></section>',
        label: "book",
        images: new Map(),
        webAssetsDir,
        language,
      })

    expect(await build("ur")).toContain('<html lang="ur" dir="rtl">')
    expect(await build("en")).toContain('<html lang="en">')
    expect(await build()).toContain('<html lang="en">')
  })

  it("preserves an existing #content wrapper and inlines matching image sources", async () => {
    const webAssetsDir = path.join(tmpDir, "assets-web")
    createWebAssets(webAssetsDir)

    const html = await buildScreenshotHtml({
      sectionHtml: '<div id="content" class="container"><section role="article"><img src="/api/books/book/images/img001"></section></div>',
      images: new Map([["img001", { base64: "YWJjMTIz" }]]),
      webAssetsDir,
      language: "en",
    })

    expect((html.match(/<main\b/g) ?? [])).toHaveLength(1)
    expect(html).toContain('<div id="content" class="container">')
    expect(html).toContain('src="data:image/jpeg;base64,YWJjMTIz"')
    expect(html).not.toContain('role="article"')
  })

  it("inlines images whose src still names the book the project was copied from", async () => {
    const webAssetsDir = path.join(tmpDir, "assets-web")
    createWebAssets(webAssetsDir)

    const html = await buildScreenshotHtml({
      sectionHtml: '<section><img src="/api/books/original-book/images/img001" data-id="img001"><img src="/api/books/original-book/images/missing"></section>',
      images: new Map([["img001", { base64: "YWJjMTIz" }]]),
      webAssetsDir,
      language: "en",
    })

    expect(html).toContain('src="data:image/jpeg;base64,YWJjMTIz"')
    expect(html).toContain('src="/api/books/original-book/images/missing"')
  })


  it("promotes the first content heading to h1 for screenshot parity", async () => {
    const webAssetsDir = path.join(tmpDir, "assets-web")
    createWebAssets(webAssetsDir)

    const html = await buildScreenshotHtml({
      sectionHtml: '<section data-section-id="s1"><h2 data-id="tx001">Lesson heading</h2><p>Hello</p></section>',
      images: new Map(),
      webAssetsDir,
      language: "en",
    })

    expect(html).toContain('<h1 data-id="tx001">Lesson heading</h1>')
    expect(html).not.toContain('<h2 data-id="tx001">Lesson heading</h2>')
  })

  it("loads imported presentation assets and recovers images projected under a temporary label", async () => {
    const webAssetsDir = path.join(tmpDir, "assets-web")
    createWebAssets(webAssetsDir)

    const html = await buildScreenshotHtml({
      sectionHtml: '<section><img src="/api/books/adt-recovery-temp/images/pg001_im001"></section>',
      label: "final-book",
      images: new Map([["pg001_im001", { base64: "YWJjMTIz" }]]),
      webAssetsDir,
      baseHref: "http://127.0.0.1:3001/api/books/final-book/adt/",
      stylesheets: ["assets/fonts.css", "assets/book.css"],
      contentClassName: "container storybook-root",
    })

    expect(html).toContain('<base href="http://127.0.0.1:3001/api/books/final-book/adt/" />')
    expect(html).toContain('<link rel="stylesheet" href="assets/book.css" />')
    expect(html).toContain('<div id="content" class="container storybook-root">')
    expect(html).toContain('src="data:image/jpeg;base64,YWJjMTIz"')
    expect(html).not.toContain("adt-recovery-temp")
    expect(html).toContain(
      `<meta http-equiv="Content-Security-Policy" content="${importedPresentationContentSecurityPolicy("http://127.0.0.1:3001/api/books/final-book/adt/")}" />`,
    )
    expect(importedPresentationContentSecurityPolicy("http://127.0.0.1:3001/api/books/final-book/adt/"))
      .toContain("style-src 'unsafe-inline' http://127.0.0.1:3001")
  })

  it("emits a CSP that permits only the generated FITB hydration script", async () => {
    const webAssetsDir = path.join(tmpDir, "assets-web")
    createWebAssets(webAssetsDir)
    const html = await buildScreenshotHtml({
      sectionHtml: '<p>Complete [[blank:item-1:answer]]</p>',
      label: "book",
      images: new Map(),
      webAssetsDir,
    })
    const scriptContent = FITB_HYDRATION_SCRIPT
      .replace(/^<script>/, "")
      .replace(/<\/script>$/, "")
    const hash = createHash("sha256").update(scriptContent).digest("base64")

    expect(SCREENSHOT_CONTENT_SECURITY_POLICY).toContain(
      `script-src 'sha256-${hash}'`,
    )
    expect(html).toContain(
      `<meta http-equiv="Content-Security-Policy" content="${SCREENSHOT_CONTENT_SECURITY_POLICY}" />`,
    )
    expect(html).toContain(FITB_HYDRATION_SCRIPT)
  })
})
