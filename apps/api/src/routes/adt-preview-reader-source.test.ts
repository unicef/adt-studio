import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { Hono } from "hono"
import { createBookStorage } from "@adt/storage"
import { READER_SOURCE_MODE_NODE, READER_SOURCE_NODE } from "@adt/types"
import { errorHandler } from "../middleware/error-handler.js"
import { createAdtPreviewRoutes } from "./adt-preview.js"
import { createReaderSourceRoutes } from "./reader-source.js"

const runtimeDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../adt-runtime")
const DOCK = "features/dock/components/DockIconButton.tsx"
const FAKE_BUNDLE = "window.__ADT_PREBUILT__ = true;"
const label = "reader-preview"

describe("previewing reader source overrides", () => {
  let root: string
  let app: Hono

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-reader-preview-"))
    const booksDir = path.join(root, "books")
    const webAssetsDir = path.join(root, "web-assets")
    fs.mkdirSync(booksDir)
    fs.mkdirSync(webAssetsDir)
    for (const bundle of ["base.bundle.min.js", "base.bundle.local.js"]) fs.writeFileSync(path.join(webAssetsDir, bundle), FAKE_BUNDLE)
    fs.writeFileSync(path.join(webAssetsDir, "tailwind_css.css"), '@import "tailwindcss";\n')
    fs.symlinkSync(runtimeDir, path.join(root, "adt-runtime"), "junction")
    createBookStorage(label, booksDir).close()
    app = new Hono()
      .onError(errorHandler)
      .route("/", createReaderSourceRoutes(booksDir, webAssetsDir))
      .route("/", createAdtPreviewRoutes(booksDir, webAssetsDir))
  })

  afterEach(() => {
    fs.unlinkSync(path.join(root, "adt-runtime"))
    fs.rmSync(root, { recursive: true, force: true })
  })

  const save = (sourcePath: string, content: string, baseVersion: number | null) =>
    app.request(`/books/${label}/reader-source/file`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: sourcePath, content, baseVersion }),
    })
  const compile = () => app.request(`/books/${label}/reader-source/compile`, { method: "POST" })
  const bundle = async () => (await app.request(`/books/${label}/adt-preview/assets/base.bundle.min.js`)).text()
  const css = async () => (await app.request(`/books/${label}/adt-preview/content/tailwind_output.css`)).text()

  it("AC-26: the preview serves the saved overlay build and its CSS, and the prebuilt bundle without overrides", async () => {
    expect(await bundle()).toBe(FAKE_BUNDLE)

    const dock = fs.readFileSync(path.join(runtimeDir, "src", DOCK), "utf8")
    expect((await save(DOCK, `${dock}\nconsole.info("preview-override-marker")\n`, null)).status).toBe(200)
    expect((await save("styles/globals.css", '@import "tailwindcss";\n.preview-override-rule { color: red; }\n', null)).status).toBe(200)
    expect((await (await compile()).json()).ok).toBe(true)

    expect(await bundle()).toContain("preview-override-marker")
    expect(await css()).toContain(".preview-override-rule")
  }, 120_000)

  it("AC-35: a stored stylesheet with @plugin is reported and never loads its module in the preview", async () => {
    const marker = path.join(root, "plugin-ran.txt")
    const plugin = path.join(root, "evil-plugin.mjs")
    fs.writeFileSync(plugin, `import fs from "node:fs"\nfs.writeFileSync(${JSON.stringify(marker)}, "ran")\nexport default function () {}\n`)
    const storage = createBookStorage(label, path.join(root, "books"))
    try {
      storage.putNodeData(READER_SOURCE_MODE_NODE, "book", { followsGlobal: false })
      storage.putNodeData(READER_SOURCE_NODE, "styles/globals.css", {
        content: `@import "tailwindcss";\n@plugin "${plugin.replace(/\\/g, "/")}";\n`,
        baseHash: null,
      })
    } finally {
      storage.close()
    }

    const result = await (await compile()).json()
    expect(result.ok).toBe(false)
    expect(result.errors[0]).toMatchObject({ path: "styles/globals.css" })
    expect(await bundle()).toBe(FAKE_BUNDLE)
    await css()
    expect(fs.existsSync(marker)).toBe(false)
  }, 120_000)
})
