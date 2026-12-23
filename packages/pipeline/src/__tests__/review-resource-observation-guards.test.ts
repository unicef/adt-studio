import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import * as tailwind from "../tailwind.js"
import { readStoryboardReviewDescriptor } from "../storyboard-review-resources.js"
import { createWorkspace, type Workspace } from "./review-resource-workspace.js"

const budget = { maxFiles: 5000, maxBytes: 128 * 1024 * 1024 }
let workspace: Workspace
beforeEach(() => {
  workspace = createWorkspace(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "adt-observation-guards-"))))
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(workspace.root, { recursive: true, force: true })
})

it("refuses certification when a compiler package version is unknown", () => {
  expect(readStoryboardReviewDescriptor(workspace.source, budget).complete).toBe(true)
  vi.spyOn(tailwind, "tailwindToolchainVersions").mockReturnValue({ ...tailwind.tailwindToolchainVersions(), tailwindcss: null })
  expect(readStoryboardReviewDescriptor(workspace.source, budget)).toMatchObject({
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
  expect(readStoryboardReviewDescriptor(workspace.source, budget).complete).toBe(true)
  fs.appendFileSync(workspace.files.stylesheet, `\n@import "${internal}";`)
  const descriptor = readStoryboardReviewDescriptor(workspace.source, budget)
  expect(descriptor.complete).toBe(false)
  expect(descriptor.digest).toBeNull()
  expect(descriptor.gaps.some(gap => gap.includes("resource name collision:"))).toBe(true)
})

it("rejects an outside-assets direct path even when the file is absent", () => {
  const source = { ...workspace.source, baseBundlePath: path.join(workspace.webAssetsDir, "absent.js") }
  expect(readStoryboardReviewDescriptor(source, budget).complete).toBe(true)
  source.baseBundlePath = path.join(workspace.root, "absent.js")
  expect(readStoryboardReviewDescriptor(source, budget)).toMatchObject({
    complete: false, digest: null,
    gaps: expect.arrayContaining(["base bundle is outside the web assets directory"]),
  })
})

it("rejects an inside-assets symlink resolving outside the assets", () => {
  expect(readStoryboardReviewDescriptor(workspace.source, budget).complete).toBe(true)
  const external = path.join(workspace.root, "external.js")
  const link = path.join(workspace.webAssetsDir, "linked.js")
  fs.writeFileSync(external, 'const candidate = "p-[173px]";')
  fs.symlinkSync(external, link)
  expect(readStoryboardReviewDescriptor({ ...workspace.source, baseBundlePath: link }, budget)).toMatchObject({
    complete: false, digest: null,
    gaps: expect.arrayContaining(["base bundle resolves outside the web assets directory"]),
  })
})
