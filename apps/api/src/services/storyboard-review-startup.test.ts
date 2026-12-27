import fs from "node:fs"
import os from "node:os"
import { syncBuiltinESMExports } from "node:module"
import path from "node:path"
import { zipSync, strToU8 } from "fflate"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import type { ReviewApplicationContext } from "@adt/pipeline"

const bootstrap = vi.hoisted(() => ({
  calls: 0,
  descriptors: 0,
  preparations: 0,
  assets: "",
  pageContext: undefined as ReviewApplicationContext | undefined,
  stageContext: undefined as ReviewApplicationContext | undefined,
  started: () => {},
  hold: Promise.resolve(),
  context: undefined as ReviewApplicationContext | undefined,
}))
vi.mock("@adt/pipeline", async original => {
  const real = await original<typeof import("@adt/pipeline")>()
  return { ...real, createReviewApplicationContext: async (...args: Parameters<typeof real.createReviewApplicationContext>) => {
    bootstrap.calls++
    bootstrap.assets = args[0].webAssetsDir
    bootstrap.started()
    await bootstrap.hold
    return bootstrap.context = await real.createReviewApplicationContext(...args)
  }, readStoryboardReviewDescriptor: (...args: Parameters<typeof real.readStoryboardReviewDescriptor>) => { bootstrap.descriptors++; return real.readStoryboardReviewDescriptor(...args) },
  prepareStoryboardReviewResources: (...args: Parameters<typeof real.prepareStoryboardReviewResources>) => { bootstrap.preparations++; return real.prepareStoryboardReviewResources(...args) } }
})

vi.mock("../routes/pages.js", async original => {
  const real = await original<typeof import("../routes/pages.js")>()
  return { ...real, createPageRoutes: (...args: Parameters<typeof real.createPageRoutes>) => { bootstrap.pageContext = args[5]; return real.createPageRoutes(...args) } }
})
vi.mock("../routes/stages.js", async original => {
  const real = await original<typeof import("../routes/stages.js")>()
  return { ...real, createStageRoutes: (...args: Parameters<typeof real.createStageRoutes>) => { bootstrap.stageContext = args[7]; return real.createStageRoutes(...args) } }
})
let root: string | undefined
beforeEach(() => {
  vi.resetModules()
  bootstrap.calls = 0
  bootstrap.descriptors = 0
  bootstrap.preparations = 0
  bootstrap.started = () => {}
  bootstrap.hold = Promise.resolve()
  bootstrap.context = undefined
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  syncBuiltinESMExports()
  if (root) fs.rmSync(root, { recursive: true, force: true })
})

it("awaits one actual startup context before the app is ready and projects it on repeated empty-log requests", async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "api-review-startup-"))
  const booksDir = path.join(root, "books")
  const webAssetsDir = path.join(root, "assets", "adt")
  fs.mkdirSync(webAssetsDir, { recursive: true })
  // An unrecognized declarative spelling conservatively classifies this as
  // custom application code. No identity or fabricated compiler context.
  fs.writeFileSync(path.join(webAssetsDir, "tailwind_css.css"), '@import "tailwindcss" source(none); @application-rule test;\n')
  const storage = createBookStorage("book", booksDir)
  storage.close()
  vi.stubEnv("PROJECT_ROOT", root)
  vi.stubEnv("BOOKS_DIR", booksDir)
  vi.stubEnv("PROMPTS_DIR", path.join(root, "prompts"))
  vi.stubEnv("WEB_ASSETS_DIR", webAssetsDir)
  vi.stubEnv("CONFIG_PATH", path.join(root, "config.yaml"))
  vi.stubEnv("ADT_RESOURCES_ZIP", undefined)
  vi.spyOn(console, "warn").mockImplementation(() => {})
  let release!: () => void
  let announce!: () => void
  bootstrap.hold = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { announce = resolve })
  bootstrap.started = announce
  bootstrap.calls = 0
  let ready = false
  const loading = import("../app.js").then(module => { ready = true; return module.default })
  await started
  expect(bootstrap.calls).toBe(1)
  expect(ready).toBe(false)
  release()
  const app = await loading
  expect(ready).toBe(true)
  expect(bootstrap.pageContext).toBe(bootstrap.context)
  expect(bootstrap.stageContext).toBe(bootstrap.context)
  expect(bootstrap.assets).toBe(webAssetsDir)
  expect(bootstrap.context?.suppliedIdentity).toBeNull()
  expect(bootstrap.context?.buildProvenance).toBeNull()
  expect(bootstrap.context?.reuse).toEqual({ reusable: false, reason: "custom-application-code-without-identity" })
  for (const query of ["", "?itemId=p1", ""]) {
    const response = await app.request(`/api/books/book/debug/llm-logs${query}`)
    expect(response.status, await response.clone().text()).toBe(200)
    expect(await response.json()).toMatchObject({ logs: [], total: 0,
      currentStoryboardReviewReuse: { scope: "current-process", capability: bootstrap.context!.reuse },
    })
  }
  expect(bootstrap.calls).toBe(1)
})

it("keeps the actual app and unrelated debug routes available when a discovered config source cannot be inspected", async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "api-review-uninspectable-source-"))
  const booksDir = path.join(root, "books")
  const webAssetsDir = path.join(root, "assets", "adt")
  const uninspectable = path.join(webAssetsDir, "uninspectable")
  fs.mkdirSync(webAssetsDir, { recursive: true })
  fs.symlinkSync("uninspectable", uninspectable, "dir")
  const configPath = path.join(root, "tailwind.config.cjs")
  fs.writeFileSync(configPath, `module.exports = { content: [${JSON.stringify(path.join(uninspectable, "**", "*.html"))}] };\n`)
  // Absolute module location deliberately follows the live installed compiler's
  // packageResolutionBase behavior; discovery and realpath are not mocked.
  fs.writeFileSync(path.join(webAssetsDir, "tailwind_css.css"), `@import "tailwindcss" source(none); @config ${JSON.stringify(configPath)};\n`)
  const storage = createBookStorage("book", booksDir)
  storage.close()
  vi.stubEnv("PROJECT_ROOT", root)
  vi.stubEnv("BOOKS_DIR", booksDir)
  vi.stubEnv("PROMPTS_DIR", path.join(root, "prompts"))
  vi.stubEnv("WEB_ASSETS_DIR", webAssetsDir)
  vi.stubEnv("CONFIG_PATH", path.join(root, "config.yaml"))
  vi.stubEnv("ADT_RESOURCES_ZIP", undefined)
  vi.spyOn(console, "warn").mockImplementation(() => {})
  const app = (await import("../app.js")).default
  const response = await app.request("/api/books/book/debug/llm-logs")
  expect(response.status, await response.clone().text()).toBe(200)
  expect(await response.json()).toMatchObject({ logs: [], total: 0 })
  expect(bootstrap.calls).toBe(1)
  const { storyboardReviewSeam } = await import("./storyboard-review.js")
  const seam = storyboardReviewSeam("book", booksDir, webAssetsDir, bootstrap.context)!
  const descriptor = seam.readDescriptor(seam.source, seam.budget)
  expect(descriptor.complete).toBe(false)
  expect(descriptor.gaps.join(" ")).toContain("ELOOP")
  expect(descriptor.gaps.join(" ")).not.toContain(root)
  expect(descriptor.gaps.join(" ")).not.toContain(uninspectable)
  await expect(seam.prepare(seam.source, descriptor, { contentStagingDir: seam.contentStagingDir }))
    .rejects.toMatchObject({ code: "REVIEW_RESOURCES_UNAVAILABLE", reason: "expected-incomplete" })
  expect(fs.existsSync(seam.contentStagingDir)).toBe(false)
})

function completeAssets(assets: string) {
  fs.mkdirSync(path.join(assets, "fonts"), { recursive: true })
  fs.mkdirSync(path.join(path.dirname(path.dirname(assets)), "apps", "adt-runtime", "src"), { recursive: true })
  fs.writeFileSync(path.join(assets, "tailwind_css.css"), '@import "tailwindcss" source(none);')
  fs.writeFileSync(path.join(assets, "base.bundle.min.js"), 'const utility = "underline";')
  for (const font of ["Merriweather-VariableFont.woff2", "Merriweather-Italic-VariableFont.woff2"]) fs.writeFileSync(path.join(assets, "fonts", font), "font bytes")
}
function environment(base: string, assets: string) {
  const books = path.join(base, "books")
  const storage = createBookStorage("book", books); storage.close()
  vi.stubEnv("PROJECT_ROOT", base); vi.stubEnv("BOOKS_DIR", books)
  vi.stubEnv("PROMPTS_DIR", path.join(base, "prompts")); vi.stubEnv("WEB_ASSETS_DIR", assets)
  vi.stubEnv("CONFIG_PATH", path.join(base, "config.yaml")); vi.stubEnv("ADT_RESOURCES_ZIP", undefined)
  fs.writeFileSync(path.join(base, "config.yaml"), "structure_types: {}\nrole_types: {}\n")
  return books
}
it("plain status reads no review bytes after startup; a real descriptor proves instrumentation is live", async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "api-review-poll-"))
  const assets = path.join(root, "assets", "adt"); completeAssets(assets)
  const books = environment(root, assets)
  const app = (await import("../app.js")).default
  const sourceRoots = [assets, path.join(root, "apps", "adt-runtime")]
  const isReview = (file: unknown) => sourceRoots.some(base => path.resolve(String(file)).replace(/^\/var\//, "/private/var/").startsWith(path.resolve(base).replace(/^\/var\//, "/private/var/") + path.sep))
  let bytes = 0
  const fds = new Set<number>()
  const open = fs.openSync.bind(fs), read = fs.readSync.bind(fs), readFile = fs.readFileSync.bind(fs)
  vi.spyOn(fs, "openSync").mockImplementation((...args) => { const fd = open(...args); if (isReview(args[0])) fds.add(fd); return fd })
  vi.spyOn(fs, "readSync").mockImplementation((...args: Parameters<typeof fs.readSync>) => { if (fds.has(args[0])) bytes++; return read(...args) })
  vi.spyOn(fs, "readFileSync").mockImplementation((...args: Parameters<typeof fs.readFileSync>) => { if (isReview(args[0]) || (typeof args[0] === "number" && fds.has(args[0]))) bytes++; return readFile(...args) })
  const promiseRead = fs.promises.readFile.bind(fs.promises)
  vi.spyOn(fs.promises, "readFile").mockImplementation((...args: Parameters<typeof fs.promises.readFile>) => { if (isReview(args[0])) bytes++; return promiseRead(...args) })
  syncBuiltinESMExports()
  const before = [bootstrap.calls, bootstrap.descriptors, bootstrap.preparations]
  const response = await app.request("/api/books/book/step-status")
  expect(response.status, await response.clone().text()).toBe(200)
  expect(await response.json()).toHaveProperty("steps")
  expect(bytes).toBe(0)
  expect([bootstrap.calls, bootstrap.descriptors, bootstrap.preparations]).toEqual(before)
  const { storyboardReviewSeam } = await import("./storyboard-review.js")
  const seam = storyboardReviewSeam("book", books, assets, bootstrap.context)!
  expect(seam.readDescriptor(seam.source, seam.budget).complete).toBe(true)
  expect(bytes).toBeGreaterThan(0)
  expect(bootstrap.descriptors).toBe(before[1] + 1)
})
it("binds startup to the retained ZIP-selected assets instead of WEB_ASSETS_DIR", async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "api-review-zip-"))
  const ignored = path.join(root, "ignored-assets"); completeAssets(ignored); environment(root, ignored)
  const zip = path.join(root, "resources.zip")
  fs.writeFileSync(zip, zipSync({ "tailwind_css.css": strToU8('@import "tailwindcss" source(none);'), "base.bundle.min.js": strToU8("const zip = true;") }))
  vi.stubEnv("ADT_RESOURCES_ZIP", zip)
  const app = (await import("../app.js")).default
  expect(bootstrap.assets).not.toBe(ignored)
  expect(fs.readFileSync(path.join(bootstrap.assets, "base.bundle.min.js"), "utf8")).toBe("const zip = true;")
  expect((await app.request("/api/health")).status).toBe(200)
  fs.rmSync(bootstrap.assets, { recursive: true, force: true })
})
