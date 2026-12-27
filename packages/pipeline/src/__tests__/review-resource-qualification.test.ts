import { startContext, contextOf } from "./review-context-test-source.js"
import { createRequire } from "node:module"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { buildPreviewTailwindCss } from "../tailwind.js"
import * as tailwind from "../tailwind.js"
import { ScreenshotResourcesNotFrozenError } from "../screenshot-resources.js"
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
    await startContext(source)
    const descriptor = readStoryboardReviewDescriptor(source, { maxFiles: 5000, maxBytes: 128 * 1024 * 1024 }, contextOf(source))
    expect(descriptor.gaps).toEqual([])
    const prepared = await prepareStoryboardReviewResources(source, descriptor, { applicationContext: contextOf(source), contentStagingDir: path.join(root, "books", "book", ".cache", "review") })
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
    await startContext(source)
    const expected = readStoryboardReviewDescriptor(source, { maxFiles: 5000, maxBytes: 128 * 1024 * 1024 }, contextOf(source))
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
    const descriptor = readStoryboardReviewDescriptor(source, { maxFiles: 5000, maxBytes: 128 * 1024 * 1024 }, contextOf(source))
    expect(descriptor.complete).toBe(false)
    expect(descriptor.digest).toBeNull()
    expect(descriptor.gaps).toContain(`resource path could not be inspected (${code})`)
    await expect(prepareStoryboardReviewResources(source, descriptor, { applicationContext: contextOf(source),
      contentStagingDir: path.join(root, "book", ".cache", "review"),
    })).rejects.toMatchObject({ reason: "expected-incomplete" })
    await expect(prepareStoryboardReviewResources(source, expected, { applicationContext: contextOf(source),
      contentStagingDir: path.join(root, "book", ".cache", "review"),
    })).rejects.toMatchObject({ reason: "incomplete" })
  })


  it.each(["EACCES", "ELOOP", "EIO"].flatMap(code =>
    ["dependencies", "dirDependencies"].map(kind => ({ code, kind: kind as "dependencies" | "dirDependencies" }))
  ))("types actual-build $kind inspection failures ($code)", async ({ code, kind }) => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "adt-review-build-audit-")))
    roots.push(root)
    const assets = path.join(root, "assets")
    const runtime = path.join(root, "runtime")
    fs.mkdirSync(assets)
    fs.mkdirSync(runtime)
    fs.writeFileSync(path.join(runtime, "page.html"), '<p class="p-4">x</p>')
    const source = { ...defaultReviewResourceSource(assets), runtimeSourceDir: runtime }
    await startContext(source)
    const descriptor = readStoryboardReviewDescriptor(source, { maxFiles: 5000, maxBytes: 128 * 1024 * 1024 }, contextOf(source))
    const staging = path.join(root, "book", ".cache", "review")
    const prepared = await prepareStoryboardReviewResources(source, descriptor, { applicationContext: contextOf(source), contentStagingDir: staging })
    handles.push(prepared)
    // Run the real compiler first; fail only the following dependency audit.
    let selected: string | undefined
    const compile = tailwind.compileTailwindCss
    const compileSpy = vi.spyOn(tailwind, "compileTailwindCss").mockImplementation(async (...args) => {
      const result = await compile(...args)
      selected = result[kind][0]
      expect(selected).toBeTruthy()
      return result
    })
    const realpath = fs.realpathSync
    const pathSpy = vi.spyOn(fs, "realpathSync").mockImplementation(((file: fs.PathLike, ...args: unknown[]) => {
      if (selected && String(file) === selected) throw Object.assign(new Error("synthetic audit failure"), { code })
      return Reflect.apply(realpath, fs, [file, ...args])
    }) as typeof fs.realpathSync)
    const failure = await prepared.resources.buildTailwindCss('<p class="p-4">x</p>').catch(error => error)
    expect(failure).toBeInstanceOf(ScreenshotResourcesNotFrozenError)
    expect(failure.code).toBe("SCREENSHOT_RESOURCES_NOT_FROZEN")
    expect(failure.gaps).toContain(`resource path ${path.basename(selected!)} could not be inspected (${code})`)
    expect(fs.readdirSync(staging)).toEqual([])
    pathSpy.mockRestore()
    compileSpy.mockRestore()
    expect(await prepared.resources.buildTailwindCss('<p class="p-4">x</p>')).toContain(".p-4")
  })


})
