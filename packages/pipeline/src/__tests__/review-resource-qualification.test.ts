import { createRequire } from "node:module"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { buildPreviewTailwindCss } from "../tailwind.js"
import {
  defaultReviewResourceSource,
  prepareStoryboardReviewResources,
  readStoryboardReviewDescriptor,
  releasePreparedReviewResources,
  type PreparedReviewResources,
} from "../storyboard-review-resources.js"

const roots: string[] = []
const handles: PreparedReviewResources[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const handle of handles.splice(0)) releasePreparedReviewResources(handle)
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe("review resource activation qualification", () => {
  it("preserves source(...) text inside an import URI when rewriting its scan-root modifier", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-review-import-offset-"))
    roots.push(root)
    const assets = path.join(root, "assets", "adt")
    const scan = path.join(root, "selected-classes")
    fs.mkdirSync(assets, { recursive: true })
    fs.mkdirSync(scan)
    fs.writeFileSync(path.join(scan, "page.html"), '<p class="p-[173px]">x</p>')
    // Resolve the package stylesheet from the same package base as the live
    // preview, while selecting a local URI containing a source(...) substring.
    const sheet = path.join(root, "source(fake).css")
    const tailwind = path.join(path.dirname(createRequire(import.meta.url).resolve("tailwindcss/package.json")), "index.css")
    fs.writeFileSync(sheet, `@import "${tailwind}";`)
    fs.writeFileSync(path.join(assets, "tailwind_css.css"), `@import "${sheet}" source("${scan}");`)
    const live = await buildPreviewTailwindCss('<p class="p-4">x</p>', assets)
    expect(live).toContain("173px")
    const source = defaultReviewResourceSource(assets)
    const descriptor = readStoryboardReviewDescriptor(source, { maxFiles: 5000, maxBytes: 128 * 1024 * 1024 })
    expect(descriptor.gaps).toEqual([])
    const prepared = await prepareStoryboardReviewResources(source, descriptor, { contentStagingDir: path.join(root, "books", "book", ".cache", "review") })
    handles.push(prepared)
    expect(await prepared.resources.buildTailwindCss('<p class="p-4">x</p>')).toContain("173px")
  })
  it.each(["EACCES", "ELOOP", "EIO"].flatMap(code =>
    ["runtime", "stylesheet", "font", "runtime-member"].map(target => ({ code, target }))
  ))("does not certify an unobservable $target ($code)", async ({ code, target }) => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "adt-review-path-error-")))
    roots.push(root)
    const assets = path.join(root, "assets")
    const runtime = path.join(root, "runtime")
    fs.mkdirSync(assets)
    fs.mkdirSync(runtime)
    const member = path.join(runtime, "page.html")
    fs.writeFileSync(member, '<p class="p-4">x</p>')
    const source = { ...defaultReviewResourceSource(assets), runtimeSourceDir: runtime }
    const expected = readStoryboardReviewDescriptor(source, { maxFiles: 5000, maxBytes: 128 * 1024 * 1024 })
    expect(expected.complete).toBe(true)
    const selected = target === "runtime" ? runtime : target === "stylesheet" ? source.entryCssPath
      : target === "font" ? source.inlineFontPaths[0] : member
    if (target === "runtime-member") {
      const stat = fs.statSync
      vi.spyOn(fs, "statSync").mockImplementation(((file: fs.PathLike, ...args: unknown[]) => {
        if (String(file) === selected) throw Object.assign(new Error("synthetic observation failure"), { code })
        return Reflect.apply(stat, fs, [file, ...args])
      }) as typeof fs.statSync)
    } else {
      const realpath = fs.realpathSync
      vi.spyOn(fs, "realpathSync").mockImplementation(((file: fs.PathLike, ...args: unknown[]) => {
        if (String(file) === selected) throw Object.assign(new Error("synthetic observation failure"), { code })
        return Reflect.apply(realpath, fs, [file, ...args])
      }) as typeof fs.realpathSync)
    }
    const descriptor = readStoryboardReviewDescriptor(source, { maxFiles: 5000, maxBytes: 128 * 1024 * 1024 })
    expect(descriptor.complete).toBe(false)
    expect(descriptor.digest).toBeNull()
    expect(descriptor.gaps).toContain(`resource path could not be inspected (${code})`)
    await expect(prepareStoryboardReviewResources(source, descriptor, {
      contentStagingDir: path.join(root, "book", ".cache", "review"),
    })).rejects.toMatchObject({ reason: "expected-incomplete" })
    await expect(prepareStoryboardReviewResources(source, expected, {
      contentStagingDir: path.join(root, "book", ".cache", "review"),
    })).rejects.toMatchObject({ reason: "incomplete" })
  })

  

})
