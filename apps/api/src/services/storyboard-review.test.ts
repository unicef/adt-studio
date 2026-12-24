import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { AppConfig } from "@adt/types"
import { createReviewApplicationContext } from "@adt/pipeline"
import { storyboardReviewSeam } from "./storyboard-review.js"

let root: string
let webAssetsDir: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "api-review-context-"))
  webAssetsDir = path.join(root, "assets", "adt")
  fs.mkdirSync(path.join(webAssetsDir, "fonts"), { recursive: true })
  fs.mkdirSync(path.join(root, "apps", "adt-runtime", "src"), { recursive: true })
  fs.writeFileSync(path.join(webAssetsDir, "tailwind_css.css"), '@import "tailwindcss" source(none);\n')
  fs.writeFileSync(path.join(webAssetsDir, "base.bundle.min.js"), 'const rule = "underline";\n')
  for (const font of ["Merriweather-VariableFont.woff2", "Merriweather-Italic-VariableFont.woff2"]) {
    fs.writeFileSync(path.join(webAssetsDir, "fonts", font), Buffer.from("held font"))
  }
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

describe("API process review context binding", () => {
  it("uses the same startup context for separate stage and targeted book operations", async () => {
    const applicationContext = await createReviewApplicationContext({ webAssetsDir })
    expect(applicationContext.suppliedIdentity).toBeNull()
    expect(applicationContext.buildProvenance).toBeNull()
    const stage = storyboardReviewSeam("stage-book", root, webAssetsDir, applicationContext)!
    const targeted = storyboardReviewSeam("targeted-book", root, webAssetsDir, applicationContext)!
    const descriptor = stage.readDescriptor(stage.source, stage.budget)
    expect(descriptor.complete, descriptor.gaps.join("; ")).toBe(true)
    // A descriptor created by one operation can prepare another only because
    // both closures bind the identical startup context and application source.
    const prepared = await targeted.prepare(targeted.source, descriptor, { contentStagingDir: targeted.contentStagingDir })
    try {
      stage.validate(prepared, AppConfig.parse({ structure_types: {}, role_types: {} }), descriptor)
      expect(targeted.contentStagingDir).toBe(path.join(root, "targeted-book", ".cache", "screenshot-content"))
      const css = await prepared.resources.buildTailwindCss('<p class="p-[173px]">Held page</p>')
      expect(css).toMatch(/padding:\s*173px/)
    } finally { targeted.release(prepared) }
    expect(() => stage.validate(prepared, AppConfig.parse({ structure_types: {}, role_types: {} }), descriptor)).toThrowError(expect.objectContaining({ reason: "released" }))
    expect(fs.readdirSync(targeted.contentStagingDir)).toEqual([])
    targeted.release(undefined)
  })

  it("does not manufacture context during cheap construction and refuses actual review without one", async () => {
    expect(storyboardReviewSeam("book", root, undefined)).toBeUndefined()
    const seam = storyboardReviewSeam("book", root, webAssetsDir)!
    expect(seam.contentStagingDir).toContain("book")
    expect(() => seam.readDescriptor(seam.source, seam.budget)).toThrowError(expect.objectContaining({
      code: "REVIEW_APPLICATION_CONTEXT_INVALID", reason: "missing",
    }))
  })

  it("retains startup compile failures as review diagnostics rather than throwing at startup", async () => {
    fs.writeFileSync(path.join(webAssetsDir, "tailwind_css.css"), '@import "tailwindcss"; @plugin "./missing-plugin.cjs";\n')
    const applicationContext = await createReviewApplicationContext({ webAssetsDir })
    const seam = storyboardReviewSeam("book", root, webAssetsDir, applicationContext)!
    const descriptor = seam.readDescriptor(seam.source, seam.budget)
    expect(descriptor.complete).toBe(false)
    expect(descriptor.gaps.join(" ")).toMatch(/application|compile|module/i)
    await expect(seam.prepare(seam.source, descriptor, { contentStagingDir: seam.contentStagingDir }))
      .rejects.toMatchObject({ code: "REVIEW_RESOURCES_UNAVAILABLE", reason: "expected-incomplete" })
  })

  it("does not compile application code again during repeated descriptor observations", async () => {
    const counter = path.join(root, "plugin-invocations")
    const plugin = path.join(webAssetsDir, "plugin.cjs")
    fs.writeFileSync(plugin, `module.exports = ({ addUtilities }) => {
      require("node:fs").appendFileSync(${JSON.stringify(counter)}, "called\\n");
      addUtilities({ ".review-marker": { padding: "173px" } });
    };\n`)
    // The live compiler resolves modules from packageResolutionBase, not the
    // web-assets directory. An absolute declaration names this fixture exactly.
    fs.writeFileSync(path.join(webAssetsDir, "tailwind_css.css"), `@import "tailwindcss" source(none); @plugin ${JSON.stringify(plugin)};\n`)
    const applicationContext = await createReviewApplicationContext({ webAssetsDir })
    expect(applicationContext.reuse).toEqual({ reusable: false, reason: "custom-application-code-without-identity" })
    const before = fs.readFileSync(counter, "utf8")
    expect(before).toContain("called")
    for (const label of ["stage-book", "targeted-book"]) {
      const seam = storyboardReviewSeam(label, root, webAssetsDir, applicationContext)!
      const descriptor = seam.readDescriptor(seam.source, seam.budget)
      expect(descriptor.complete, descriptor.gaps.join("; ")).toBe(true)
      expect(descriptor.reviewReuse).toEqual(applicationContext.reuse)
    }
    expect(fs.readFileSync(counter, "utf8")).toBe(before)
  })

  it("refuses a foreign root or a descriptor from a different startup context", async () => {
    const context = await createReviewApplicationContext({ webAssetsDir })
    const otherContext = await createReviewApplicationContext({ webAssetsDir })
    const first = storyboardReviewSeam("book", root, webAssetsDir, context)!
    const other = storyboardReviewSeam("book", root, webAssetsDir, otherContext)!
    const foreignRoot = storyboardReviewSeam("book", root, path.join(root, "different-assets"), context)!
    expect(() => foreignRoot.readDescriptor(foreignRoot.source, foreignRoot.budget)).toThrowError(
      expect.objectContaining({ code: "REVIEW_APPLICATION_CONTEXT_INVALID", reason: "foreign-source" }),
    )
    const descriptor = first.readDescriptor(first.source, first.budget)
    const injected = { contentStagingDir: first.contentStagingDir, applicationContext: otherContext }
    const prepared = await first.prepare(first.source, descriptor, injected)
    first.release(prepared)
    const unbound = storyboardReviewSeam("book", root, webAssetsDir)!
    await expect(async () => unbound.prepare(unbound.source, descriptor, { contentStagingDir: unbound.contentStagingDir })).rejects.toMatchObject({ reason: "missing" })
    await expect(other.prepare(other.source, descriptor, { contentStagingDir: other.contentStagingDir }))
      .rejects.toMatchObject({ code: "REVIEW_APPLICATION_CONTEXT_INVALID", reason: "foreign-context" })
  })

  it("preserves cancellation before attempting context acquisition or preparation", async () => {
    const context = await createReviewApplicationContext({ webAssetsDir })
    const seam = storyboardReviewSeam("book", root, webAssetsDir, context)!
    const descriptor = seam.readDescriptor(seam.source, seam.budget)
    const controller = new AbortController()
    const reason = new Error("operation cancelled")
    controller.abort(reason)
    await expect(async () => seam.prepare(seam.source, descriptor, {
      contentStagingDir: seam.contentStagingDir, signal: controller.signal,
    })).rejects.toBe(reason)
    const unbound = storyboardReviewSeam("book", root, webAssetsDir)!
    await expect(async () => unbound.prepare(unbound.source, descriptor, {
      contentStagingDir: unbound.contentStagingDir, signal: controller.signal,
    })).rejects.toBe(reason)
    expect(fs.existsSync(seam.contentStagingDir)).toBe(false)
  })
})

it("refuses changed real resource bytes rather than preparing from refreshed authority", async () => {
  const context = await createReviewApplicationContext({ webAssetsDir })
  const seam = storyboardReviewSeam("book", root, webAssetsDir, context)!
  const original = seam.readDescriptor(seam.source, seam.budget)
  expect(original.complete).toBe(true)
  fs.appendFileSync(path.join(webAssetsDir, "base.bundle.min.js"), '\nconst changed = true;')
  await expect(seam.prepare(seam.source, original, { contentStagingDir: seam.contentStagingDir })).rejects.toMatchObject({ code: "REVIEW_RESOURCES_UNAVAILABLE", reason: "changed" })
})
