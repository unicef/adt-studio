import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { ExtractedPage } from "@adt/pdf"
import { createBookStorage } from "@adt/storage"
import { packageAdtWeb, loadBookConfig } from "@adt/pipeline"
import { errorHandler } from "../middleware/error-handler.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { createTaskService, type TaskService } from "../services/task-service.js"
import { createPackageRoutes } from "./package.js"

// Issue #1484: in a source checkout the reader runtime bundles are generated
// on demand. The first package request must not hash the asset directory before
// that generation and then refuse its own build as "inputs changed".
//
// Isolated fixture: <root>/assets/adt is the web assets directory and
// <root>/apps/adt-runtime/build.config.mjs is a synthetic build script resolved
// exactly like the real one. It records each run outside the assets directory.
describe("Package route with cold source-checkout runtime bundles", () => {
  let tmpDir: string
  let booksDir: string
  let webAssetsDir: string
  let buildScript: string
  let buildLog: string
  const BUNDLES = ["base.bundle.min.js", "base.bundle.local.js", "activities.bundle.local.js"]

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "package-cold-runtime-"))
    booksDir = path.join(tmpDir, "books")
    webAssetsDir = path.join(tmpDir, "assets", "adt")
    buildScript = path.join(tmpDir, "apps", "adt-runtime", "build.config.mjs")
    buildLog = path.join(tmpDir, "build-runs.log")
    fs.mkdirSync(booksDir, { recursive: true })
    fs.mkdirSync(webAssetsDir, { recursive: true })
    fs.mkdirSync(path.dirname(buildScript), { recursive: true })
    fs.mkdirSync(path.join(webAssetsDir, "libs/fontawesome/css"), { recursive: true })
    fs.writeFileSync(path.join(webAssetsDir, "libs/fontawesome/css/all.min.css"), ".icon { display: inline; }")
    fs.writeFileSync(path.join(webAssetsDir, "fonts.css"), "body { font-family: serif; }")
    fs.writeFileSync(path.join(webAssetsDir, "tailwind_css.css"), "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n")
    writeBuildScript()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  /**
   * Emits both base bundles, then the activities bundle, like a multi-output
   * build. With `gate`, the activities bundle waits for an explicit release file
   * so a test can hold the build half done for as long as it needs.
   */
  function writeBuildScript(options: { fail?: boolean; gate?: boolean } = {}): void {
    fs.writeFileSync(buildScript, `
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
const here = path.dirname(fileURLToPath(import.meta.url))
const out = path.resolve(here, "../../assets/adt")
fs.appendFileSync(path.resolve(here, "../../build-runs.log"), "run\\n")
${options.fail ? "throw new Error(\"synthetic runtime build failed\")" : ""}
fs.writeFileSync(path.join(out, "base.bundle.min.js"), "window.__ADT_COLD_ESM__ = true;")
fs.writeFileSync(path.join(out, "base.bundle.local.js"), "window.__ADT_COLD_IIFE__ = true;")
${options.gate ? `const release = path.resolve(here, "../../release-build")
const deadline = Date.now() + 20000
while (!fs.existsSync(release)) {
  if (Date.now() > deadline) throw new Error("synthetic build gate was never released")
  await new Promise(resolve => setTimeout(resolve, 5))
}` : ""}
fs.writeFileSync(path.join(out, "activities.bundle.local.js"), "window.__ADT_COLD_ACTIVITIES__ = true;")
`)
  }

  function buildRuns(): number {
    return fs.existsSync(buildLog) ? fs.readFileSync(buildLog, "utf8").split("\n").filter(Boolean).length : 0
  }

  function createRenderedBook(label: string): void {
    const storage = createBookStorage(label, booksDir)
    const page: ExtractedPage = {
      pageId: "pg001",
      pageNumber: 1,
      text: "Page one",
      positionedText: { drawItems: [], pageWidth: 800, pageHeight: 1200, renderWidth: 800, renderHeight: 1200 },
      pageImage: {
        imageId: "pg001_page", pageId: "pg001", buffer: Buffer.from("fake-png-800x1200"),
        format: "png", width: 800, height: 1200, hash: "page-hash",
      },
      images: [],
    }
    storage.putExtractedPage(page)
    storage.putNodeData("page-sectioning", "pg001", {
      reasoning: "ok",
      sections: [{
        sectionId: "pg001_sec001", sectionType: "content", backgroundColor: "#ffffff",
        textColor: "#000000", pageNumber: 1, isPruned: false, nodes: [],
      }],
    })
    storage.putNodeData("web-rendering", "pg001", {
      sections: [{
        sectionId: "pg001_sec001", sectionIndex: 0, sectionType: "content", reasoning: "ok",
        html: '<main><p data-id="pg001_n0001">Original text</p></main>',
      }],
    })
    storage.close()
  }

  function routes(taskService?: TaskService, configPath?: string) {
    return createPackageRoutes(booksDir, webAssetsDir, configPath, taskService).onError(errorHandler)
  }

  const post = (app: ReturnType<typeof routes>, label: string) => app.request(`/books/${label}/package-adt`, { method: "POST" })

  function snapshot(dir: string): Record<string, Buffer> {
    if (!fs.existsSync(dir)) return {}
    return Object.fromEntries(fs.readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter(file => fs.statSync(path.join(dir, file)).isFile())
      .map(file => [file, fs.readFileSync(path.join(dir, file))]))
  }

  function assetStats(): string {
    return JSON.stringify(fs.readdirSync(webAssetsDir, { recursive: true, encoding: "utf8" }).sort()
      .map(file => { const stat = fs.statSync(path.join(webAssetsDir, file)); return [file, stat.size, stat.mtimeMs] }))
  }

  it("first inline POST builds the missing bundles before admission, and a second POST reuses the same package", { timeout: 30_000 }, async () => {
    const label = "cold-inline"; createRenderedBook(label)
    const app = routes()
    const first = await post(app, label)
    expect(first.status, await first.clone().text()).toBe(200)
    const firstBody = await first.json() as { status: string; version: string }
    expect(firstBody.status).toBe("completed")
    expect(buildRuns()).toBe(1)
    const adt = path.join(booksDir, label, "adt")
    expect(fs.readFileSync(path.join(adt, ".build-version"), "utf8")).toBe(firstBody.version)
    expect(fs.readFileSync(path.join(adt, "assets", "base.bundle.min.js"), "utf8")).toContain("__ADT_COLD_ESM__")
    expect(fs.readFileSync(path.join(adt, "assets", "base.bundle.local.js"), "utf8")).toContain("__ADT_COLD_IIFE__")
    const hash = fs.readFileSync(path.join(adt, ".build-hash"), "utf8")
    const packaged = snapshot(adt)

    const second = await post(app, label)
    expect(second.status, await second.clone().text()).toBe(200)
    expect(await second.json()).toMatchObject({ status: "completed", version: firstBody.version })
    expect(buildRuns()).toBe(1)
    expect(fs.readFileSync(path.join(adt, ".build-hash"), "utf8")).toBe(hash)
    expect(snapshot(adt)).toEqual(packaged)
  })

  it("version captured at TaskService submission matches the executed package, without a second build", { timeout: 30_000 }, async () => {
    const label = "cold-task"; createRenderedBook(label)
    const taskService = createTaskService(createBookEventBus(), booksDir)
    const app = routes(taskService)
    const submitted = await post(app, label)
    expect(submitted.status, await submitted.clone().text()).toBe(200)
    const body = await submitted.json() as { status: string; taskId: string; version: string }
    expect(body.status).toBe("submitted")
    expect(buildRuns()).toBe(1)
    await vi.waitFor(() => {
      const task = taskService.getActiveTasks(label).find(candidate => candidate.taskId === body.taskId)
      expect(task?.status).not.toBe("running")
    }, { timeout: 20_000, interval: 50 })
    const task = taskService.getActiveTasks(label).find(candidate => candidate.taskId === body.taskId)!
    expect(task.error).toBeUndefined()
    expect(task).toMatchObject({ status: "completed", result: { version: body.version } })
    expect(fs.readFileSync(path.join(booksDir, label, "adt", ".build-version"), "utf8")).toBe(body.version)

    const again = await post(app, label)
    expect(again.status).toBe(200)
    expect(await again.json()).toMatchObject({ status: "completed", version: body.version })
    expect(buildRuns()).toBe(1)
  })

  it("concurrent cold requests for two books share one build and never hash a partial bundle set", { timeout: 30_000 }, async () => {
    createRenderedBook("cold-a"); createRenderedBook("cold-b")
    writeBuildScript({ gate: true })
    const release = () => fs.writeFileSync(path.join(tmpDir, "release-build"), "")
    const activities = path.join(webAssetsDir, "activities.bundle.local.js")
    // Observe every admission check of the assets root and every fingerprint
    // read of it taken while the build is held half done.
    const exists = fs.existsSync, readdir = fs.readdirSync
    let rootChecks = 0
    const partialFingerprints: string[] = []
    vi.spyOn(fs, "existsSync").mockImplementation(file => {
      if (String(file) === webAssetsDir) rootChecks += 1
      return exists(file)
    })
    vi.spyOn(fs, "readdirSync").mockImplementation(((dir: fs.PathLike, ...rest: unknown[]) => {
      if (String(dir).startsWith(webAssetsDir) && !exists(activities)) partialFingerprints.push(String(dir))
      return (readdir as (...args: unknown[]) => unknown)(dir, ...rest)
    }) as typeof fs.readdirSync)
    const app = routes()
    const pending: Array<Response | Promise<Response>> = []
    try {
      pending.push(post(app, "cold-a"))
      await vi.waitFor(() => {
        expect(exists(path.join(webAssetsDir, "base.bundle.min.js"))).toBe(true)
        expect(exists(path.join(webAssetsDir, "base.bundle.local.js"))).toBe(true)
      }, { timeout: 10_000, interval: 5 })
      expect(rootChecks).toBe(1)
      pending.push(post(app, "cold-b"))
      // cold-b's handler runs synchronously from this admission check to the
      // runtime preparation. Let any continuation after it run, then confirm
      // the build is still held and nothing fingerprinted the partial set.
      await vi.waitFor(() => expect(rootChecks).toBe(2), { timeout: 10_000, interval: 1 })
      await new Promise(resolve => setImmediate(resolve))
      expect(exists(activities)).toBe(false)
      expect(buildRuns()).toBe(1)
      expect(partialFingerprints).toEqual([])
    } finally {
      // Release even when an assertion above failed, so no request is left waiting.
      release()
      await Promise.allSettled(pending)
    }
    const [a, b] = await Promise.all(pending)
    expect(a.status, await a.clone().text()).toBe(200)
    expect(b.status, await b.clone().text()).toBe(200)
    expect(partialFingerprints).toEqual([])
    expect(buildRuns()).toBe(1)
    const versions = [(await a.json() as { version: string }).version, (await b.json() as { version: string }).version]
    for (const [index, label] of ["cold-a", "cold-b"].entries()) {
      const again = await post(app, label)
      expect(await again.json()).toMatchObject({ status: "completed", version: versions[index] })
    }
    expect(buildRuns()).toBe(1)
  })

  it("a failed runtime build returns an honest error and retains the prior package", { timeout: 30_000 }, async () => {
    const label = "cold-failure"; createRenderedBook(label)
    // The prior package comes from prebuilt bundles, so the broken script below
    // is imported for the first time by the failing request. (The test module
    // runner may not re-evaluate one script path twice in a test.)
    for (const bundle of BUNDLES) fs.writeFileSync(path.join(webAssetsDir, bundle), "window.__ADT_PREBUILT__ = true;")
    writeBuildScript({ fail: true })
    const app = routes()
    expect((await post(app, label)).status).toBe(200)
    expect(buildRuns()).toBe(0)
    const adt = path.join(booksDir, label, "adt")
    const prior = snapshot(adt)
    // The generated bundles go missing and the build script fails.
    for (const bundle of BUNDLES) fs.rmSync(path.join(webAssetsDir, bundle))
    const failed = await post(app, label)
    expect(failed.status, await failed.clone().text()).toBe(500)
    expect(await failed.text()).toContain("synthetic runtime build failed")
    expect(buildRuns()).toBe(1)
    expect(snapshot(adt)).toEqual(prior)
  })

  it.each(["asset", "config"] as const)("genuine %s drift after the admission snapshot still refuses and retains the prior package", { timeout: 30_000 }, async drift => {
    const label = `cold-drift-${drift}`; createRenderedBook(label)
    const globalConfig = path.join(tmpDir, "global.yaml")
    fs.writeFileSync(globalConfig, "structure_types: {}\nrole_types: {}\n")
    const app = routes(undefined, globalConfig)
    expect((await post(app, label)).status).toBe(200)
    const adt = path.join(booksDir, label, "adt")
    const prior = snapshot(adt)
    // Invalidate the cache so the next request actually rebuilds, then drift
    // once the build has captured its hash and is about to publish.
    fs.writeFileSync(path.join(webAssetsDir, "fonts.css"), "body { font-family: sans-serif; }")
    const write = fs.writeFileSync
    let injected = false
    vi.spyOn(fs, "writeFileSync").mockImplementation((file, data, options) => {
      const result = write(file, data, options)
      if (!injected && String(file).endsWith(`${path.sep}.build-hash`)) {
        injected = true
        if (drift === "asset") write(path.join(webAssetsDir, "fonts.css"), "body { font-family: monospace; }")
        else write(globalConfig, "structure_types: {}\nrole_types: {}\napply_body_background: true\n")
      }
      return result
    })
    const refused = await post(app, label)
    expect(injected).toBe(true)
    expect(refused.status, await refused.clone().text()).toBe(409)
    expect(await refused.json()).toMatchObject({ code: "PACKAGE_INPUTS_CHANGED" })
    expect(snapshot(adt)).toEqual(prior)
    expect(buildRuns()).toBe(1)
  })

  it("prebuilt bundles take the fast path: no build and no asset writes", { timeout: 30_000 }, async () => {
    const label = "prebuilt"; createRenderedBook(label)
    for (const bundle of BUNDLES) fs.writeFileSync(path.join(webAssetsDir, bundle), "window.__ADT_PREBUILT__ = true;")
    const before = assetStats()
    const app = routes()
    const first = await post(app, label)
    expect(first.status, await first.clone().text()).toBe(200)
    const { version } = await first.json() as { version: string }
    expect(await (await post(app, label)).json()).toMatchObject({ status: "completed", version })
    expect(buildRuns()).toBe(0)
    expect(assetStats()).toBe(before)
  })

  it("without a build script (packaged app) missing bundles are not built and the incomplete package is refused as before", { timeout: 30_000 }, async () => {
    const label = "no-build-script"; createRenderedBook(label)
    fs.rmSync(buildScript)
    const before = assetStats()
    const app = routes()
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await post(app, label)
      expect(response.status, await response.clone().text()).toBe(409)
      expect(await response.json()).toMatchObject({ code: "PACKAGE_FILES_INCOMPLETE" })
    }
    expect(buildRuns()).toBe(0)
    expect(assetStats()).toBe(before)
    expect(fs.existsSync(path.join(booksDir, label, "adt"))).toBe(false)
  })

  it("a direct packageAdtWeb caller still builds missing bundles itself", { timeout: 30_000 }, async () => {
    const label = "direct-caller"; createRenderedBook(label)
    const bookDir = path.join(booksDir, label)
    const storage = createBookStorage(label, booksDir)
    try {
      await packageAdtWeb(storage, {
        label, bookDir, booksRoot: path.dirname(bookDir), language: "en", outputLanguages: ["en"], title: label, webAssetsDir,
        config: loadBookConfig(label, booksDir),
      })
    } finally { storage.close() }
    expect(buildRuns()).toBe(1)
    expect(fs.readFileSync(path.join(bookDir, "adt", "assets", "base.bundle.local.js"), "utf8")).toContain("__ADT_COLD_IIFE__")
  })
})
