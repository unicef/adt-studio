import { startContext, contextOf } from "./review-context-test-source.js"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import * as tailwind from "../tailwind.js"
import { readStoryboardReviewDescriptor } from "../storyboard-review-resources.js"
import { createWorkspace, type Workspace } from "./review-resource-workspace.js"

const budget = { maxFiles: 5000, maxBytes: 128 * 1024 * 1024 }
let workspace: Workspace
beforeEach(async () => {
  workspace = createWorkspace(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "adt-observation-guards-"))))
  await startContext(workspace.source)
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(workspace.root, { recursive: true, force: true })
})

it("refuses certification when a compiler package version is unknown", () => {
  expect(readStoryboardReviewDescriptor(workspace.source, budget, contextOf(workspace.source)).complete).toBe(true)
  vi.spyOn(tailwind, "tailwindToolchainVersions").mockReturnValue({ ...tailwind.tailwindToolchainVersions(), tailwindcss: null })
  expect(readStoryboardReviewDescriptor(workspace.source, budget, contextOf(workspace.source))).toMatchObject({
    complete: false, digest: null,
    gaps: expect.arrayContaining(["compiler package version unknown: tailwindcss"]),
  })
})

it("refuses distinct stylesheet paths with the same logical resource name", () => {
  const external = path.join(workspace.root, "shared.css")
  const internal = path.join(workspace.webAssetsDir, "external-import-0", "sheet.css")
  fs.mkdirSync(path.dirname(internal), { recursive: true })
  fs.writeFileSync(external, ".external { color: red; }")
  fs.writeFileSync(internal, ".internal { color: blue; }")
  fs.writeFileSync(workspace.files.stylesheet, `@import "${external}";`)
  expect(readStoryboardReviewDescriptor(workspace.source, budget, contextOf(workspace.source)).complete).toBe(true)
  fs.appendFileSync(workspace.files.stylesheet, `\n@import "${internal}";`)
  const descriptor = readStoryboardReviewDescriptor(workspace.source, budget, contextOf(workspace.source))
  expect(descriptor.complete).toBe(false)
  expect(descriptor.digest).toBeNull()
  expect(descriptor.gaps.some(gap => gap.includes("resource name collision:"))).toBe(true)
})

it("rejects an outside-assets direct path even when the file is absent", async () => {
  const source = { ...workspace.source, baseBundlePath: path.join(workspace.webAssetsDir, "absent.js") }
  await startContext(source)
  expect(readStoryboardReviewDescriptor(source, budget, contextOf(source)).complete).toBe(true)
  source.baseBundlePath = path.join(workspace.root, "absent.js")
  await startContext(source)
  expect(readStoryboardReviewDescriptor(source, budget, contextOf(source))).toMatchObject({
    complete: false, digest: null,
    gaps: expect.arrayContaining(["base bundle is outside the web assets directory"]),
  })
})

it("rejects an inside-assets symlink resolving outside the assets", async () => {
  expect(readStoryboardReviewDescriptor(workspace.source, budget, contextOf(workspace.source)).complete).toBe(true)
  const external = path.join(workspace.root, "external.js")
  const link = path.join(workspace.webAssetsDir, "linked.js")
  fs.writeFileSync(external, 'const candidate = "p-[173px]";')
  fs.symlinkSync(external, link)
  const source = { ...workspace.source, baseBundlePath: link }
  await startContext(source)
  expect(readStoryboardReviewDescriptor(source, budget, contextOf(source))).toMatchObject({
    complete: false, digest: null,
    // Startup pins the symlink to its resolved outside target before collection.
    gaps: expect.arrayContaining(["base bundle is outside the web assets directory"]),
  })
})

it("refuses a resolved-path change during collection after a valid context binding", () => {
  expect(readStoryboardReviewDescriptor(workspace.source, budget, contextOf(workspace.source)).complete).toBe(true)
  const outside = path.join(workspace.root, "outside-after-binding.js")
  fs.writeFileSync(outside, 'const candidate = "p-[277px]";')
  const realpath = fs.realpathSync
  let bundleResolutions = 0
  vi.spyOn(fs, "realpathSync").mockImplementation(((file: fs.PathLike, ...args: unknown[]) => {
    // The first resolution is the context/source scope check. Only the
    // collection's later resolution is replaced, isolating its own guard.
    if (String(file) === workspace.source.baseBundlePath && ++bundleResolutions === 2) return outside
    return Reflect.apply(realpath, fs, [file, ...args])
  }) as typeof fs.realpathSync)
  expect(readStoryboardReviewDescriptor(workspace.source, budget, contextOf(workspace.source))).toMatchObject({
    complete: false, digest: null,
    gaps: expect.arrayContaining(["base bundle changed while its source was observed"]),
  })
  expect(bundleResolutions).toBe(2)
})
