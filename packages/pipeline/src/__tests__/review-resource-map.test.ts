import { startContext, contextOf } from "./review-context-test-source.js"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { buildPreviewTailwindCss } from "../tailwind.js"
import { defaultReviewResourceSource, readStoryboardReviewDescriptor, prepareStoryboardReviewResources, releasePreparedReviewResources, type PreparedReviewResources } from "../storyboard-review-resources.js"
const roots: string[] = []
const held: PreparedReviewResources[] = []
const budget = { maxFiles: 5000, maxBytes: 128 * 1024 * 1024 }
afterEach(() => { vi.restoreAllMocks(); for (const p of held.splice(0)) releasePreparedReviewResources(p); for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true }) })
async function setup() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "adt-map-capture-")))
  roots.push(root)
  const assets = path.join(root, "assets", "adt"); fs.mkdirSync(assets, { recursive: true })
  const source = defaultReviewResourceSource(assets)
  await startContext(source)
  return { root, source, contentStagingDir: path.join(root, "book", ".cache", "review") }
}
it("binds map membership and bytes to the same descriptor used by the held compiler", async () => {
  const { source, contentStagingDir } = await setup()
  const missing = readStoryboardReviewDescriptor(source, budget, contextOf(source))
  expect(missing.entries.find(e => e.name === "base.bundle.min.js.map")).toMatchObject({ role: "asset", sha256: null, bytes: 0 })
  const absent = await prepareStoryboardReviewResources(source, missing, { applicationContext: contextOf(source), contentStagingDir }); held.push(absent)
  const absentCss = await absent.resources.buildTailwindCss('<p class="p-4">Page</p>')
  expect(absentCss).toBe(await buildPreviewTailwindCss('<p class="p-4">Page</p>', source.webAssetsDir))
  expect(absentCss).not.toContain(".min-h-screen")
  fs.writeFileSync(source.baseBundleMapPath, JSON.stringify({ sourcesContent: ['<p class="p-[173px]">x</p>'] }))
  const added = readStoryboardReviewDescriptor(source, budget, contextOf(source))
  expect(added.digest).not.toBe(missing.digest)
  await expect(prepareStoryboardReviewResources(source, missing, { applicationContext: contextOf(source), contentStagingDir })).rejects.toMatchObject({ reason: "changed" })
  let mapReads = 0
  const read = fs.readFileSync
  const spy = vi.spyOn(fs, "readFileSync").mockImplementation(((file: fs.PathOrFileDescriptor, ...args: unknown[]) => {
    if (String(file) === source.baseBundleMapPath) mapReads++
    return Reflect.apply(read, fs, [file, ...args])
  }) as typeof fs.readFileSync)
  const prepared = await prepareStoryboardReviewResources(source, added, { applicationContext: contextOf(source), contentStagingDir }); held.push(prepared)
  expect(prepared.descriptor.digest).toBe(added.digest)
  expect(mapReads).toBe(1)
  fs.writeFileSync(source.baseBundleMapPath, JSON.stringify({ sourcesContent: ['<p class="p-[181px]">x</p>'] }))
  const css = await prepared.resources.buildTailwindCss("<p>Page</p>")
  expect(css).toMatch(/padding:\s*173px/); expect(css).not.toMatch(/padding:\s*181px/)
  expect(mapReads).toBe(1)
  spy.mockRestore()
  const edited = readStoryboardReviewDescriptor(source, budget, contextOf(source))
  expect(edited.digest).not.toBe(added.digest)
  fs.unlinkSync(source.baseBundleMapPath)
  expect(readStoryboardReviewDescriptor(source, budget, contextOf(source)).digest).toBe(missing.digest)
})
it("refuses nonmissing map observation errors", async () => {
  const { source } = await setup(), realpath = fs.realpathSync
  vi.spyOn(fs, "realpathSync").mockImplementation(((file: fs.PathLike, ...args: unknown[]) => {
    if (String(file) === source.baseBundleMapPath) throw Object.assign(new Error("map unavailable"), { code: "EACCES" })
    return Reflect.apply(realpath, fs, [file, ...args])
  }) as typeof fs.realpathSync)
  expect(readStoryboardReviewDescriptor(source, budget, contextOf(source))).toMatchObject({ complete: false, digest: null })
})
