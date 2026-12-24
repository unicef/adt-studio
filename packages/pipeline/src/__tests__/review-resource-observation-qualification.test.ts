import { startContext, contextOf } from "./review-context-test-source.js"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { defaultReviewResourceSource, readStoryboardReviewDescriptor } from "../storyboard-review-resources.js"
const roots: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})
describe("review resource activation qualification", () => {
  it.each(["ENOENT", "ENOTDIR"])("retains an observed missing runtime namespace (%s)", async code => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-review-missing-path-"))
    roots.push(root)
    const assets = path.join(root, "assets")
    fs.mkdirSync(assets)
    const source = { ...defaultReviewResourceSource(assets), runtimeSourceDir: path.join(root, "missing") }
    await startContext(source)
    const realpath = fs.realpathSync
    vi.spyOn(fs, "realpathSync").mockImplementation(((file: fs.PathLike, ...args: unknown[]) => {
      if (String(file) === source.runtimeSourceDir) throw Object.assign(new Error("missing"), { code })
      return Reflect.apply(realpath, fs, [file, ...args])
    }) as typeof fs.realpathSync)
    expect(readStoryboardReviewDescriptor(source, { maxFiles: 5000, maxBytes: 128 * 1024 * 1024 }, contextOf(source)).complete).toBe(true)
  })

})
