import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { defaultReviewResourceSource, readStoryboardReviewDescriptor } from "../storyboard-review-resources.js"
const roots: string[] = []
const budget = { maxFiles: 5000, maxBytes: 128 * 1024 * 1024 }
afterEach(() => { vi.restoreAllMocks(); for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true }) })
function setup() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "adt-resolved-race-")))
  roots.push(root)
  const assets = path.join(root, "assets", "adt"); fs.mkdirSync(assets, { recursive: true })
  return { source: defaultReviewResourceSource(assets) }
}
it("does not certify a partial inventory when the entry disappears after resolution", () => {
  const { source } = setup()
  fs.writeFileSync(source.entryCssPath, '@import "tailwindcss";')
  const stat = fs.statSync
  vi.spyOn(fs, "statSync").mockImplementation(((file: fs.PathLike, ...args: unknown[]) => {
    if (String(file) === source.entryCssPath) throw Object.assign(new Error("disappeared"), { code: "ENOENT" })
    return Reflect.apply(stat, fs, [file, ...args])
  }) as typeof fs.statSync)
  expect(readStoryboardReviewDescriptor(source, budget)).toMatchObject({ complete: false, digest: null, gaps: expect.arrayContaining(["entry stylesheet could not be read"]) })
})

it("refuses an imported stylesheet that disappears after resolution", () => {
  const { source } = setup()
  const sheet = path.join(source.webAssetsDir, "extra.css")
  fs.writeFileSync(source.entryCssPath, `@import "${sheet}";`)
  fs.writeFileSync(sheet, '@import "tailwindcss";')
  const stat = fs.statSync
  let calls = 0
  vi.spyOn(fs, "statSync").mockImplementation(((file: fs.PathLike, ...args: unknown[]) => {
    if (String(file) === sheet && ++calls >= 2) throw Object.assign(new Error("disappeared"), { code: "ENOENT" })
    return Reflect.apply(stat, fs, [file, ...args])
  }) as typeof fs.statSync)
  const descriptor = readStoryboardReviewDescriptor(source, budget)
  expect(descriptor.complete).toBe(false)
  expect(descriptor.digest).toBeNull()
  expect(descriptor.gaps.some(gap => gap.includes("could not be read"))).toBe(true)
})
