import { startContext, contextOf } from "./review-context-test-source.js"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import {
  AppConfig,
  REVIEW_READ_BUDGET_CEILING,
  ReviewDescriptor,
  STORYBOARD_REVIEW_SCOPE_DEFINITION,
  type ReviewResourceSource,
} from "@adt/types"

/** Counts compiler runs and lets a test act at the moment one starts. */
const compiler = vi.hoisted(() => ({
  runs: 0,
  froms: [] as string[],
  before: undefined as undefined | ((from: string) => void),
  /** Stands in for a compiler input that is not the one the module intends. */
  rewrite: undefined as undefined | ((input: string) => string),
}))
vi.mock("../tailwind.js", async importOriginal => {
  const actual = await importOriginal<typeof import("../tailwind.js")>()
  return {
    ...actual,
    compileTailwindCss: async (...args: Parameters<typeof actual.compileTailwindCss>) => {
      compiler.runs += 1
      compiler.froms.push(args[1].from)
      compiler.before?.(args[1].from)
      return actual.compileTailwindCss(compiler.rewrite ? compiler.rewrite(args[0]) : args[0], args[1])
    },
  }
})

import { buildScreenshotHtml, SCREENSHOT_SHELL_SCAN_SOURCE } from "../screenshot-html.js"
import { isScreenshotReviewResources, ScreenshotResourcesNotFrozenError } from "../screenshot-resources.js"
import {
  ReviewResourcesUnavailableError,
  defaultReviewResourceSource,
  prepareStoryboardReviewResources,
  projectReviewDescriptor,
  readStoryboardReviewDescriptor,
  releasePreparedReviewResources,
  scanStylesheetDirectives,
  storyboardReviewEnabled,
  validatePreparedReviewResources,
  type PreparedReviewResources,
} from "../storyboard-review-resources.js"
import { buildPreviewTailwindCss, compileTailwindCss, previewPackageResolutionBase } from "../tailwind.js"

const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url))
const REAL_WEB_ASSETS_DIR = path.join(REPO_ROOT, "assets", "adt")
const BUDGET = REVIEW_READ_BUDGET_CEILING
const SECTION = '<section data-section-id="s1"><p class="text-brand p-4 md:flex">Hello</p></section>'
const PLAIN_CONFIG = AppConfig.parse({ role_types: {}, structure_types: {} })
import { ENTRY, createWorkspace, type Workspace } from "./review-resource-workspace.js"

const describeNow = (workspace: Workspace, source: ReviewResourceSource = workspace.source) =>
  readStoryboardReviewDescriptor(source, BUDGET, contextOf(source))

const prepared: PreparedReviewResources[] = []
async function prepare(workspace: Workspace, expected = describeNow(workspace), source = workspace.source) {
  const result = await prepareStoryboardReviewResources(source, expected, { applicationContext: contextOf(source), contentStagingDir: workspace.contentStagingDir })
  prepared.push(result)
  return result
}

// Direct helper harness: compile pre-shell section HTML, as live preview does.
// Actual renderer normalization/image rewriting is tested downstream.
const documentFor = async (prepared: PreparedReviewResources, extra: { sectionHtml?: string; contentClassName?: string } = {}) => {
  const block = `<div id="content" class="${extra.contentClassName ?? ""}">${extra.sectionHtml ?? SECTION}</div>`
  const css = await prepared.resources.buildTailwindCss(extra.sectionHtml ?? SECTION)
  return `<style>${css}</style><style>${prepared.resources.fontCss()}</style>${block}`
}

async function rejection(run: () => Promise<unknown>): Promise<ReviewResourcesUnavailableError> {
  try {
    await run()
  } catch (error) {
    expect(error).toBeInstanceOf(ReviewResourcesUnavailableError)
    return error as ReviewResourcesUnavailableError
  }
  throw new Error("expected the call to reject")
}

/** `readFileSync` calls and bytes under the given roots while `run` executes. */
function readsDuring<T>(roots: readonly string[], run: () => T): { result: T; files: string[]; bytes: number } {
  const files: string[] = []
  let bytes = 0
  const real = fs.readFileSync
  const spy = vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof fs.readFileSync>) => {
    const result = real(...args)
    const file = path.resolve(String(args[0]))
    if (roots.some(root => file.startsWith(`${root}${path.sep}`))) {
      files.push(file)
      bytes += typeof result === "string" ? Buffer.byteLength(result) : result.byteLength
    }
    return result
  }) as typeof fs.readFileSync)
  try {
    return { result: run(), files, bytes }
  } finally {
    spy.mockRestore()
  }
}

/** Make `name` importable from `<root>/node_modules` the way an install does. */
function linkInstalledPackage(root: string, name: string) {
  const require = createRequire(path.join(previewPackageResolutionBase(), "package.json"))
  const manifest = (require.resolve.paths(name) ?? []).map(dir => path.join(dir, name, "package.json")).find(file => fs.existsSync(file))
  if (!manifest) throw new Error(`${name} is not installed`)
  fs.mkdirSync(path.join(root, "node_modules"), { recursive: true })
  fs.symlinkSync(fs.realpathSync(path.dirname(manifest)), path.join(root, "node_modules", name), "dir")
}

/** A stylesheet package the workspace owns, so its bytes can be changed. */
function writeFixturePackage(root: string) {
  const dir = path.join(root, "node_modules", "review-fixture-css")
  fs.mkdirSync(path.join(dir, "dist"), { recursive: true })
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "review-fixture-css", version: "1.0.0", style: "dist/main.css" }))
  fs.writeFileSync(path.join(dir, "dist", "main.css"), '@import "./part.css";\n.fixture-main { color: #0a0b0c; }\n')
  fs.writeFileSync(path.join(dir, "dist", "part.css"), ".fixture-part { color: #0d0e0f; }\n")
  return { dir, part: path.join(dir, "dist", "part.css"), manifest: path.join(dir, "package.json") }
}

let root: string
let workspace: Workspace

beforeEach(async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "review-resources-")))
  workspace = createWorkspace(root)
  await startContext(workspace.source)
  compiler.runs = 0
  compiler.froms = []
  compiler.before = undefined
  compiler.rewrite = undefined
})

afterEach(() => {
  compiler.before = undefined
  compiler.rewrite = undefined
  for (const item of prepared.splice(0)) releasePreparedReviewResources(item)
  fs.rmSync(root, { recursive: true, force: true })
})

describe("prepareStoryboardReviewResources", () => {
  it("computes its descriptor from the bytes it holds and agrees with the synchronous one", async () => {
    const expected = describeNow(workspace)
    const result = await prepare(workspace, expected)

    expect(result.descriptor).toEqual(expected)
    expect(result.descriptor).not.toBe(expected)
    expect(result.resources.frozen).toBe(true)
    expect(result.resources.sourceScope).toBe(STORYBOARD_REVIEW_SCOPE_DEFINITION)
    expect(result.resources.evidence.digest).toBe(expected.digest)
    expect(isScreenshotReviewResources(result.resources)).toBe(true)
    expect(compiler.runs).toBe(1)
  })

  it("does not take the caller's descriptor for what was read", async () => {
    const stale = describeNow(workspace)
    fs.writeFileSync(workspace.files.runtime, 'export const Chrome = () => <nav className="uppercase" />\n')

    const error = await rejection(() => prepare(workspace, stale))
    expect(error.reason).toBe("changed")
    expect(error.reprepare).toBe(true)
    expect(error.message).toMatch(/runtime-source ui\/chrome\.tsx changed/)
    // Nothing was compiled for bytes that were not the expected ones.
    expect(compiler.runs).toBe(0)

    // A forged expectation with the right shape is not accepted either.
    const forged = ReviewDescriptor.parse({ ...describeNow(workspace), digest: "f".repeat(64) })
    await expect(prepare(workspace, forged)).rejects.toMatchObject({ reason: "foreign-context" })
    expect(compiler.runs).toBe(0)
  })

  it("keeps the captured bytes when every live resource changes while it prepares and afterwards", async () => {
    const expected = describeNow(workspace)
    const mutate = () => {
      fs.writeFileSync(workspace.files.stylesheet, '@import "tailwindcss";\n@theme { --color-brand: #abcdef; }\n.injected { color: red; }\n')
      fs.writeFileSync(workspace.files.bundle, 'const a = "line-through";\n')
      fs.writeFileSync(workspace.files.runtime, 'export const Chrome = () => <nav className="uppercase" />\n')
      fs.writeFileSync(path.join(workspace.runtimeDir, "added.tsx"), 'export const Added = () => <i className="lowercase" />\n')
      fs.writeFileSync(workspace.files.regularFont, Buffer.from("regular-font-v2"))
      fs.rmSync(workspace.files.italicFont)
    }
    // The certifying build starts after the capture: change everything then.
    compiler.before = () => {
      compiler.before = undefined
      mutate()
    }
    const result = await prepare(workspace, expected)
    expect(result.descriptor).toEqual(expected)

    const liveReads = readsDuring([workspace.webAssetsDir, workspace.runtimeDir], () => undefined)
    const real = fs.readFileSync
    const spy = vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof fs.readFileSync>) => {
      const file = path.resolve(String(args[0]))
      if (file.startsWith(`${workspace.webAssetsDir}${path.sep}`) || file.startsWith(`${workspace.runtimeDir}${path.sep}`)) liveReads.files.push(file)
      return real(...args)
    }) as typeof fs.readFileSync)
    let document: string
    try {
      document = await documentFor(result)
    } finally {
      spy.mockRestore()
    }
    expect(liveReads.files).toEqual([])
    const b64 = (text: string) => Buffer.from(text).toString("base64")
    for (const original of ["#123456", ".underline", ".italic", b64("regular-font-v1"), b64("italic-font-v1")]) expect(document).toContain(original)
    for (const later of ["#abcdef", "injected", ".line-through", ".uppercase", ".lowercase", b64("regular-font-v2")]) expect(document).not.toContain(later)

    // The fresh evidence shows the change, so admission rejects the preparation.
    const current = describeNow(workspace)
    expect(current.digest).not.toBe(expected.digest)
    expect(() => validatePreparedReviewResources(result, PLAIN_CONFIG, current)).toThrow(/changed after they were prepared/)
  })

  it("prepares nothing from incomplete or unsupported evidence, before any compile", async () => {
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@plugin "./plugin.js";\n`)
    const incomplete = describeNow(workspace)
    expect((await rejection(() => prepare(workspace, incomplete))).reason).toBe("expected-incomplete")

    // Even with an expectation that claims completeness the capture decides.
    const claimed = ReviewDescriptor.parse({ ...incomplete, complete: true, digest: "a".repeat(64), gaps: [] })
    await expect(prepare(workspace, claimed)).rejects.toMatchObject({ reason: "foreign-context" })
    expect(incomplete.gaps.join("\n")).toMatch(/loads JavaScript/)
    expect(compiler.runs).toBe(0)
    expect(fs.existsSync(workspace.contentStagingDir)).toBe(false)
  })

  it("returns no handle when the stylesheet does not compile from the held copies", async () => {
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}.broken { @apply not-a-real-utility-class; }\n`)
    const silenced = vi.spyOn(console, "error").mockImplementation(() => undefined)
    try {
      const error = await rejection(() => prepare(workspace))
      expect(error.reason).toBe("uncertified")
    } finally {
      silenced.mockRestore()
    }
    // The private copies of a failed preparation are removed.
    const snapshotRoot = path.dirname(path.dirname(compiler.froms[0]))
    expect(fs.existsSync(snapshotRoot)).toBe(false)
  })

  it("certifies nothing when the compiler scans implicitly or reads outside the declared resources", async () => {
    // The implicit scan left on: the base directory's canary gives it away.
    compiler.rewrite = input => {
      expect(input).toContain('@import "tailwindcss" source(none);')
      return input.replace(" source(none)", "")
    }
    const implicit = await rejection(() => prepare(workspace))
    expect(implicit.reason).toBe("uncertified")
    expect(implicit.gaps).toContain("the implicit base-directory scan was not switched off")

    // A source the declaration does not hold: the compiler reports reading it.
    compiler.rewrite = input => `@source "${workspace.files.stray.replace(/\\/g, "/")}";\n${input}`
    const outside = await rejection(() => prepare(workspace))
    expect(outside.reason).toBe("uncertified")
    expect(outside.gaps).toEqual(["read notes.txt, which is not a declared resource"])

    // The same holds for a build made later through a certified handle.
    compiler.rewrite = undefined
    const result = await prepare(workspace)
    compiler.rewrite = input => input.replace(" source(none)", "")
    await expect(documentFor(result)).rejects.toThrow(/implicit base-directory scan was not switched off/)
  })

  it("refuses certification when the staged page content was not read", async () => {
    const positive = await prepare(workspace)
    expect(await positive.resources.buildTailwindCss('<p class="p-[173px]">held page</p>')).toContain("173px")

    compiler.rewrite = input => {
      const rewritten = input.replace(/@source "[^"]*preview-content\.html";/, "")
      expect(rewritten).not.toBe(input)
      return rewritten
    }
    const error = await rejection(() => prepare(workspace))
    expect(error.reason).toBe("uncertified")
    expect(error.gaps).toEqual(["the staged page content was not read"])
  })

  it("refuses certification when a declared stylesheet was not read", async () => {
    fs.writeFileSync(path.join(workspace.webAssetsDir, "required.css"), ".required-sheet { padding: 179px; }\n")
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@import "${path.join(workspace.webAssetsDir, "required.css").replace(/\\/g, "/")}";\n`)
    const positive = await prepare(workspace)
    expect(await positive.resources.buildTailwindCss(SECTION)).toContain("179px")

    compiler.rewrite = input => {
      const rewritten = input.replace(/@import "[^"]*required\.css";/, "")
      expect(rewritten).not.toBe(input)
      return rewritten
    }
    const error = await rejection(() => prepare(workspace))
    expect(error.reason).toBe("uncertified")
    expect(error.gaps).toEqual(["declared stylesheet required.css was not read"])
  })

  it("refuses certification when the required source map was not read", async () => {
    fs.writeFileSync(workspace.source.baseBundleMapPath, JSON.stringify({
      sourcesContent: ['<p class="p-[271px]">map-only candidate</p>'],
    }))
    const positive = await prepare(workspace)
    expect(await positive.resources.buildTailwindCss("<p>Page</p>")).toMatch(/padding:\s*271px/)

    compiler.rewrite = input => {
      const mapSource = /@source "[^"]*base\.bundle\.min\.js\.map";/g
      expect(input.match(mapSource)).toHaveLength(1)
      return input.replace(mapSource, "")
    }
    const error = await rejection(() => prepare(workspace))
    expect(error.reason).toBe("uncertified")
    expect(error.gaps).toEqual(["declared scan source base.bundle.min.js.map was not reported"])
  })

  it("honours an abort signal and leaves nothing behind", async () => {
    const aborted = AbortSignal.abort(new Error("cancelled"))
    await expect(prepareStoryboardReviewResources(workspace.source, describeNow(workspace),
      { applicationContext: contextOf(workspace.source), contentStagingDir: workspace.contentStagingDir, signal: aborted })).rejects.toThrow("cancelled")
    expect(compiler.runs).toBe(0)

    const controller = new AbortController()
    compiler.before = () => controller.abort(new Error("cancelled during prepare"))
    await expect(prepareStoryboardReviewResources(workspace.source, describeNow(workspace),
      { applicationContext: contextOf(workspace.source), contentStagingDir: workspace.contentStagingDir, signal: controller.signal })).rejects.toThrow("cancelled during prepare")
    expect(fs.existsSync(path.dirname(path.dirname(compiler.froms[0])))).toBe(false)
    expect(fs.readdirSync(workspace.contentStagingDir)).toEqual([])
  })
})

describe("source-scoped review builds", () => {
  it("scans supplied section HTML and declared sources without adding wrapper candidates", async () => {
    // Live preview finds the class by accident, in a file nothing names.
    const live = await buildPreviewTailwindCss(SECTION, workspace.webAssetsDir)
    expect(live).toContain("137px")
    expect(live).toContain("91px")

    // Naive narrowing: implicit scan off, only the section staged. The class
    // of the `#content` wrapper is gone — the counterexample.
    const sectionFile = path.join(root, "section-only.html")
    fs.writeFileSync(sectionFile, SECTION)
    const emptyBase = path.join(root, "empty-base")
    fs.mkdirSync(emptyBase)
    const naive = await compileTailwindCss(
      `@source "${sectionFile.replace(/\\/g, "/")}";\n${ENTRY.replace('@import "tailwindcss";', '@import "tailwindcss" source(none);')}`,
      { from: path.join(previewPackageResolutionBase(), "_naive_input.css"), base: emptyBase })
    expect(naive.css).not.toContain("137px")
    expect(naive.css).not.toContain(".min-h-screen")

    // The wrapper remains markup; only section HTML and declared sources contribute.
    const result = await prepare(workspace)
    const document = await documentFor(result, {
      sectionHtml: '<section data-section-id="s1"><p data-id="t1" class="p-[139px]">One [[blank:item-1:answer]]</p></section>',
      contentClassName: "p-[137px]",
    })
    expect(document).toContain('<div id="content" class="p-[137px]">')
    const css = document.match(/<style>([\s\S]*?)<\/style>/)![1]
    expect(css).toContain(String.raw`.p-\[139px\]`)
    expect(css).not.toContain(String.raw`.p-\[137px\]`)
    for (const shell of [".min-h-screen", ".items-center", ".justify-center", ".w-full", ".border-gray-400", ".bg-transparent", ".border-b-2"]) {
      expect(css).not.toContain(shell)
    }
    // What only the implicit scan found, and the document does not use, is gone.
    expect(document).not.toContain("91px")
    // Legacy shell inventory remains a version pin, not an injected scan source.
    for (const name of ["min-h-screen", "flex", "items-center", "justify-center", "w-full", "fitb-inline-input"]) {
      expect(SCREENSHOT_SHELL_SCAN_SOURCE).toContain(name)
    }
  })

  it("leaves the live preview document as it was", async () => {
    const document = await buildScreenshotHtml({
      sectionHtml: SECTION, label: "book", images: new Map(), language: "en",
      webAssetsDir: workspace.webAssetsDir, contentClassName: "p-[137px]",
    })
    expect(document).toContain('<body class="min-h-screen flex items-center justify-center">')
    expect(document).toContain('<main class="w-full">')
    expect(document).toContain("137px")
    expect(document).toContain("91px")
    expect(document).toContain(Buffer.from("regular-font-v1").toString("base64"))
  })

  it("records the unresolved supported-plugin compatibility boundary", async () => {
    const plugin = path.join(root, "selected-plugin.cjs")
    fs.writeFileSync(plugin, 'module.exports = function({ addUtilities }) { addUtilities({ ".plugin-proof": { padding: "173px" } }); };')
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@plugin "${plugin}";`)
    const live = await buildPreviewTailwindCss('<p class="plugin-proof">x</p>', workspace.webAssetsDir)
    expect(live).toContain("173px")
    const descriptor = describeNow(workspace)
    expect(descriptor.complete).toBe(false)
    expect(descriptor.gaps.join(" ")).toContain("loads JavaScript")
    // This is a compatibility gate, not acceptance of dropping plugin support.
    // The dormant helper must not falsely certify this legacy-supported path.
    await expect(prepare(workspace, descriptor)).rejects.toMatchObject({ reason: "expected-incomplete" })
  })

  it("rejects a compiler rewrite that drops a declared source", async () => {
    const external = path.join(root, "required-source")
    fs.mkdirSync(external)
    fs.writeFileSync(path.join(external, "one.html"), '<div class="p-[173px]"></div>')
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@source "${external}";`)
    compiler.rewrite = input => input.replace(/@source "[^"]*external-source-0\/root";/, "")
    const error = await rejection(() => prepare(workspace))
    expect(error.message).toMatch(/declared scan source root was not reported/)
  })

  it("captures an explicitly selected external source and notices membership changes", async () => {
    const external = path.join(root, "explicit-classes")
    fs.mkdirSync(external)
    fs.writeFileSync(path.join(external, "one.html"), '<div class="p-[173px]"></div>')
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@source "${external}";`)
    const before = describeNow(workspace)
    expect(before.gaps).toEqual([])
    const captured = await prepare(workspace, before)
    expect(await documentFor(captured)).toContain("173px")
    fs.writeFileSync(path.join(external, "two.html"), '<div class="m-[179px]"></div>')
    expect(describeNow(workspace).digest).not.toBe(before.digest)
    expect(await documentFor(captured)).not.toContain("179px")
    expect(await documentFor(await prepare(workspace))).toContain("179px")
  })

  it.each(["nested", "broader", "asset-isolation"])("preserves external include/exclude overlap: %s", async mode => {
    const external = path.join(root, "external-overlap")
    fs.mkdirSync(path.join(external, "sub", "excluded"), { recursive: true })
    fs.writeFileSync(path.join(external, "sub", "one.html"), '<p class="p-[173px]">x</p>')
    fs.writeFileSync(path.join(external, "sub", "excluded", "two.txt"), 'm-[179px]')
    const directives = mode === "nested"
      ? `@source "${external}/sub"; @source "${external}"; @source not "${external}/sub/excluded";`
      : mode === "broader"
        ? `@source "${external}/sub"; @source not "${external}/**/*.txt";`
        : `@source "${external}/sub/*.html"; @source "${workspace.webAssetsDir}";`
    fs.writeFileSync(workspace.files.stylesheet, ENTRY + directives)
    const live = await buildPreviewTailwindCss(SECTION, workspace.webAssetsDir)
    expect(live).toContain("173px")
    expect(live).not.toContain("179px")
    const css = await (await prepare(workspace)).resources.buildTailwindCss(SECTION)
    expect(css).toContain("173px")
    expect(css).not.toContain("179px")
  })

  it("preserves an external exclusion declared before its included root", async () => {
    const external = path.join(root, "explicit-exclusions")
    fs.mkdirSync(path.join(external, "excluded"), { recursive: true })
    fs.writeFileSync(path.join(external, "one.html"), '<div class="p-[173px]"></div>')
    fs.writeFileSync(path.join(external, "excluded", "two.html"), '<div class="m-[179px]"></div>')
    fs.writeFileSync(workspace.files.stylesheet,
      `${ENTRY}@source not "${external}/excluded"; @source "${external}";`)
    const captured = await prepare(workspace)
    const css = await captured.resources.buildTailwindCss(SECTION)
    expect(css).toContain("173px")
    expect(css).not.toContain("179px")
  })

  it("resolves package imports from an external stylesheet copy", async () => {
    const pkg = path.join(root, "node_modules", "selected-review-style")
    fs.mkdirSync(pkg, { recursive: true })
    fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "selected-review-style", style: "index.css" }))
    fs.writeFileSync(path.join(pkg, "index.css"), '.package-proof { padding: 181px; }')
    const external = path.join(root, "selected.css")
    fs.writeFileSync(external, '@import "selected-review-style";')
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@import "${external}";`)
    expect(await documentFor(await prepare(workspace))).toContain("181px")
  })

  it("captures a reference-only stylesheet without requiring emitted utilities", async () => {
    fs.writeFileSync(workspace.files.stylesheet, '@reference "tailwindcss"; .proof { color: red; }')
    expect(await documentFor(await prepare(workspace))).toContain(".proof")
  })

  it("resolves repeated package imports without rereading their manifest", async () => {
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@import "tailwindcss/utilities";`)
    expect(describeNow(workspace).gaps).toEqual([])
    expect(await documentFor(await prepare(workspace))).toContain(".p-4")
  })

  it.each([";", " ;", ""])("preserves an explicit import source root with suffix %j", async suffix => {
    const external = path.join(root, "import-root")
    fs.mkdirSync(external)
    fs.writeFileSync(path.join(external, "one.html"), '<div class="p-[173px]"></div>')
    fs.writeFileSync(workspace.files.stylesheet, `@import "tailwindcss" source("${external}")${suffix}`)
    expect(describeNow(workspace).gaps).toEqual([])
    const live = await buildPreviewTailwindCss(SECTION, workspace.webAssetsDir)
    const captured = await prepare(workspace)
    expect(live).toContain("173px")
    expect(await documentFor(captured)).toContain("173px")
  })

  it("captures external stylesheet imports and their relative children", async () => {
    const external = path.join(root, "custom-css")
    fs.mkdirSync(external)
    const child = path.join(external, "child.css")
    fs.writeFileSync(child, '.external-proof { padding: 173px; }')
    fs.writeFileSync(path.join(external, "entry.css"), '@import "./child.css";')
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@import "${external}/entry.css";`)
    const before = describeNow(workspace)
    expect(before.gaps).toEqual([])
    const captured = await prepare(workspace, before)
    expect(await documentFor(captured)).toContain("173px")
    fs.writeFileSync(child, '.external-proof { padding: 179px; }')
    expect(describeNow(workspace).digest).not.toBe(before.digest)
    expect(await documentFor(captured)).toContain("173px")
    expect(await documentFor(await prepare(workspace))).toContain("179px")
  })

  it("preserves explicit sources and imports of the stylesheet, and sees files added to them", async () => {
    const assets = workspace.webAssetsDir.replace(/\\/g, "/")
    fs.mkdirSync(path.join(workspace.webAssetsDir, "snippets", "deep"), { recursive: true })
    fs.writeFileSync(path.join(workspace.webAssetsDir, "snippets", "one.html"), '<i class="bg-[#111aaa]"></i>')
    fs.writeFileSync(path.join(workspace.webAssetsDir, "snippets", "deep", "two.txt"), "bg-[#222bbb]")
    fs.writeFileSync(path.join(workspace.webAssetsDir, "candidate.txt"), "bg-[#123abc]")
    fs.writeFileSync(path.join(workspace.webAssetsDir, "extra.css"), ".from-extra { color: #333ccc; }\n")
    fs.writeFileSync(workspace.files.stylesheet, [
      ENTRY,
      `@import "${assets}/extra.css";`,
      '@source inline("bg-[#456def]");',
      `@source "${assets}/candidate.txt";`,
      `@source "${assets}/snippets";`,
      `@source "${assets}/later/**/*.html";`,
      "",
    ].join("\n"))

    const descriptor = describeNow(workspace)
    expect(descriptor.gaps).toEqual([])
    expect(descriptor.namespaces).toEqual([
      { name: "runtime-source", entries: ["ui/chrome.tsx"] },
      { name: "source:asset:later", entries: [] },
      { name: "source:asset:snippets", entries: ["snippets/deep/two.txt", "snippets/one.html"] },
    ])
    expect(descriptor.entries.filter(entry => entry.role === "stylesheet").map(entry => entry.name)).toEqual(["extra.css", "tailwind_css.css"])
    expect(descriptor.entries.filter(entry => entry.role === "asset").map(entry => entry.name)).toEqual(
      ["base.bundle.min.js", "base.bundle.min.js.map", "candidate.txt", "later", "snippets/deep/two.txt", "snippets/one.html"])

    const result = await prepare(workspace, descriptor)
    const document = await documentFor(result)
    for (const kept of ["#456def", "#123abc", "#111aaa", "#222bbb", "#333ccc"]) expect(document).toContain(kept)
    expect(document).not.toContain("91px")

    // New files in a named source, and a source that comes into existence.
    fs.writeFileSync(path.join(workspace.webAssetsDir, "snippets", "three.html"), '<i class="bg-[#444ddd]"></i>')
    const withAdded = describeNow(workspace)
    expect(withAdded.digest).not.toBe(descriptor.digest)
    expect(withAdded.namespaces[2].entries).toContain("snippets/three.html")
    fs.mkdirSync(path.join(workspace.webAssetsDir, "later"))
    fs.writeFileSync(path.join(workspace.webAssetsDir, "later", "new.html"), '<i class="bg-[#555eee]"></i>')
    const withLater = describeNow(workspace)
    expect(withLater.digest).not.toBe(withAdded.digest)
    expect(withLater.namespaces[1]).toEqual({ name: "source:asset:later", entries: ["later/new.html"] })
    expect(() => validatePreparedReviewResources(result, PLAIN_CONFIG, withLater)).toThrow(ReviewResourcesUnavailableError)

    // The handle prepared earlier still builds from what it captured.
    const again = await documentFor(result)
    expect(again).not.toContain("#444ddd")
    expect(again).not.toContain("#555eee")
    const fresh = await prepare(workspace, withLater)
    const freshDocument = await documentFor(fresh)
    expect(freshDocument).toContain("#444ddd")
    expect(freshDocument).toContain("#555eee")
  })

  it("compiles package stylesheets from held copies, not from the installation", async () => {
    linkInstalledPackage(root, "tailwindcss")
    const fixture = writeFixturePackage(root)
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@import "review-fixture-css";\n`)
    const source = { ...workspace.source, packageResolutionBase: root }
    await startContext(source)
    const result = await prepare(workspace, describeNow(workspace, source), source)

    fs.writeFileSync(fixture.part, ".fixture-part { color: #999999; }\n")
    const document = await documentFor(result)
    expect(document).toContain("#0a0b0c")
    expect(document).toContain("#0d0e0f")
    expect(document).not.toContain("#999999")
  })

  it("does not let one page's classes into another page built at the same time", async () => {
    const result = await prepare(workspace)
    const page = (color: string) => documentFor(result, { sectionHtml: `<section><p class="bg-[#${color}]">x</p></section>` })
    const [first, second, third] = await Promise.all([page("a1a1a1"), page("b2b2b2"), page("c3c3c3")])

    expect(first).toContain("#a1a1a1")
    expect(first).not.toMatch(/#b2b2b2|#c3c3c3/)
    expect(second).toContain("#b2b2b2")
    expect(second).not.toMatch(/#a1a1a1|#c3c3c3/)
    expect(third).toContain("#c3c3c3")
    expect(third).not.toMatch(/#a1a1a1|#b2b2b2/)
    // A second handle compiles somewhere else entirely.
    const other = await prepare(workspace)
    expect(new Set(compiler.froms).size).toBe(2)
    expect(await page("d4d4d4")).not.toMatch(/#a1a1a1|#b2b2b2|#c3c3c3/)
    expect(await documentFor(other)).not.toMatch(/#a1a1a1|#b2b2b2|#c3c3c3|#d4d4d4/)
  })

  it("stages page content only inside the book and restores its private copies before every build", async () => {
    const result = await prepare(workspace)
    const snapshotRoot = path.dirname(path.dirname(compiler.froms[0]))
    expect(snapshotRoot.startsWith(workspace.bookDir + path.sep)).toBe(true)
    const staged: string[] = []
    compiler.before = () => {
      staged.push(...fs.readdirSync(workspace.contentStagingDir).map(name => path.join(workspace.contentStagingDir, name)))
    }
    // Tamper with the private copies: a changed file, a removed one, an extra.
    fs.writeFileSync(path.join(snapshotRoot, "runtime-src", "ui", "chrome.tsx"), 'export const C = () => <nav className="uppercase" />\n')
    fs.rmSync(path.join(snapshotRoot, "assets", "base.bundle.min.js"))
    fs.writeFileSync(path.join(snapshotRoot, "runtime-src", "planted.tsx"), 'export const P = () => <i className="lowercase" />\n')
    fs.writeFileSync(path.join(snapshotRoot, "base", "planted.html"), '<i class="line-through"></i>')
    // A real file at the virtual input's location would let the compiler
    // reuse an earlier build's state.
    fs.writeFileSync(compiler.froms[0], "@import 'tailwindcss';")

    const document = await documentFor(result)
    expect(document).toContain(".italic")
    expect(document).toContain(".underline")
    for (const planted of [".uppercase", ".lowercase", ".line-through"]) expect(document).not.toContain(planted)
    expect(staged).toHaveLength(1)
    expect(staged[0].startsWith(`${workspace.bookDir}${path.sep}`)).toBe(true)
    expect(fs.readdirSync(workspace.contentStagingDir)).toEqual([])
    // No page content in the private directory of shared resources: its only
    // HTML is the canary that proves the implicit scan is off.
    const everything = fs.readdirSync(snapshotRoot, { recursive: true }).map(String)
    expect(everything.filter(name => name.endsWith(".html"))).toEqual([path.join("base", "implicit-scan-canary.html")])
  })

  it("repairs hard-linked copies without changing the unrelated inode", async () => {
    const result = await prepare(workspace)
    const snapshot = path.dirname(path.dirname(compiler.froms[0]))
    const target = path.join(snapshot, "runtime-src", "ui", "chrome.tsx")
    const external = path.join(root, "unrelated.txt")
    fs.writeFileSync(external, "external sentinel")
    fs.rmSync(target)
    fs.linkSync(external, target)
    expect(await documentFor(result)).toContain(".italic")
    expect(fs.readFileSync(external, "utf8")).toBe("external sentinel")
    expect(fs.statSync(target).nlink).toBe(1)
  })

  it("scans held sources when the book staging directory is gitignored", async () => {
    execFileSync("git", ["init", "--quiet", root])
    fs.writeFileSync(path.join(root, ".gitignore"), "books/\n")
    const result = await prepare(workspace)
    const css = await result.resources.buildTailwindCss(SECTION)
    expect(css).toContain(".italic")
    expect(css).toContain(".underline")
    expect(css).toContain(".p-4")
  })



  it("preserves the typed preparation failure when cleanup also fails", async () => {
    compiler.rewrite = () => '@import "review-package-that-does-not-exist";'
    const original = fs.rmSync
    const remove = vi.spyOn(fs, "rmSync").mockImplementation((file, options) => {
      if (path.basename(String(file)).startsWith("adt-review-resources-")) throw Object.assign(new Error("disk error"), { code: "EIO" })
      return original(file, options)
    })
    await expect(prepare(workspace)).rejects.toMatchObject({ reason: "uncertified" })
    remove.mockRestore()
  })

  it("invalidates a released handle even if Windows defers directory removal", async () => {
    const result = await prepare(workspace)
    const snapshot = path.dirname(path.dirname(compiler.froms[0]))
    const original = fs.rmSync
    const remove = vi.spyOn(fs, "rmSync").mockImplementation((file, options) => {
      if (String(file) === snapshot) throw Object.assign(new Error("busy"), { code: "EBUSY" })
      return original(file, options)
    })
    expect(() => releasePreparedReviewResources(result)).not.toThrow()
    expect(result.resources.frozen).toBe(false)
    expect(fs.existsSync(snapshot)).toBe(true)
    remove.mockRestore()
  })

  it("supports an empty runtime namespace", async () => {
    fs.rmSync(workspace.runtimeDir, { recursive: true })
    fs.mkdirSync(workspace.runtimeDir)
    expect(await documentFor(await prepare(workspace))).toContain(".p-4")
  })



  it.each(["missing-parent", "exact-staging", "symlink"])("rejects staging/source overlap before compile: %s", async mode => {
    let sourceDir = path.dirname(workspace.contentStagingDir)
    if (mode === "exact-staging") {
      sourceDir = workspace.contentStagingDir
      fs.mkdirSync(sourceDir, { recursive: true })
    }
    if (mode === "symlink") {
      const alias = path.join(root, "book-alias")
      fs.symlinkSync(workspace.bookDir, alias)
      workspace.contentStagingDir = path.join(alias, ".cache", "screenshot-review")
    }
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@source "${sourceDir}";`)
    await expect(prepare(workspace)).rejects.toThrow(/staging overlaps a declared source tree/)
    expect(compiler.runs).toBe(0)
  })

  it("rejects preparation when its own staging would enter the declared tree", async () => {
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@source "${workspace.bookDir}";`)
    expect(describeNow(workspace).complete).toBe(true)
    await expect(prepare(workspace)).rejects.toThrow(/staging overlaps a declared source tree/)
    expect(compiler.runs).toBe(0)
  })

  it("repairs a symlinked snapshot directory without writing outside its copies", async () => {
    const result = await prepare(workspace)
    const snapshotRoot = path.dirname(path.dirname(compiler.froms[0]))
    const external = path.join(root, "unrelated")
    fs.mkdirSync(external)
    const sentinel = path.join(external, "chrome.tsx")
    fs.writeFileSync(sentinel, "unchanged external file")
    const directory = path.join(snapshotRoot, "runtime-src", "ui")
    fs.rmSync(directory, { recursive: true })
    fs.symlinkSync(external, directory)
    expect(await documentFor(result)).toContain(".italic")
    expect(fs.readFileSync(sentinel, "utf8")).toBe("unchanged external file")
    expect(fs.lstatSync(directory).isSymbolicLink()).toBe(false)
  })

  it("rejects a build released while compilation is in flight", async () => {
    const result = await prepare(workspace)
    compiler.before = () => releasePreparedReviewResources(result)
    await expect(result.resources.buildTailwindCss(SECTION)).rejects.toThrow()
    expect(result.resources.frozen).toBe(false)
    expect(fs.readdirSync(workspace.contentStagingDir)).toEqual([])
  })

  it("stops building once released", async () => {
    const result = await prepare(workspace)
    const snapshotRoot = path.dirname(path.dirname(compiler.froms[0]))
    releasePreparedReviewResources(result)

    expect(result.resources.frozen).toBe(false)
    expect(fs.existsSync(snapshotRoot)).toBe(false)
    await expect(documentFor(result)).rejects.toBeInstanceOf(ScreenshotResourcesNotFrozenError)
    expect(() => result.resources.fontCss()).toThrow(ScreenshotResourcesNotFrozenError)
    expect(() => validatePreparedReviewResources(result, PLAIN_CONFIG, describeNow(workspace))).toThrow(/not a live handle/)
  })
})

describe("validatePreparedReviewResources", () => {
  const reviewing = AppConfig.parse({
    role_types: {},
    structure_types: {},
    render_strategies: { llm: { render_type: "llm", config: { prompt: "render", visual_refinement: { enabled: true } } } },
  })
  const reasonOf = (run: () => void) => {
    try {
      run()
    } catch (error) {
      expect(error).toBeInstanceOf(ReviewResourcesUnavailableError)
      return (error as ReviewResourcesUnavailableError).reason
    }
    return "accepted"
  }

  it("requires a preparation exactly when review is enabled", () => {
    expect(storyboardReviewEnabled(reviewing)).toBe(true)
    expect(storyboardReviewEnabled(PLAIN_CONFIG)).toBe(false)
    expect(storyboardReviewEnabled(AppConfig.parse({ ...reviewing, storyboard_effort: "relaxed" }))).toBe(false)
    expect(reasonOf(() => validatePreparedReviewResources(undefined, reviewing, describeNow(workspace)))).toBe("missing")
    expect(reasonOf(() => validatePreparedReviewResources(undefined, PLAIN_CONFIG, undefined))).toBe("accepted")
  })

  it("accepts only a live handle whose own digest matches complete current evidence", async () => {
    const result = await prepare(workspace)
    const current = describeNow(workspace)
    const reads = readsDuring([workspace.webAssetsDir, workspace.runtimeDir, os.tmpdir()],
      () => reasonOf(() => validatePreparedReviewResources(result, reviewing, current)))
    expect(reads.result).toBe("accepted")
    expect(reads.files).toEqual([])

    expect(reasonOf(() => validatePreparedReviewResources(result, reviewing, undefined))).toBe("incomplete")
    const incomplete = readStoryboardReviewDescriptor(workspace.source, { maxFiles: 1, maxBytes: 1 }, contextOf(workspace.source))
    expect(reasonOf(() => validatePreparedReviewResources(result, reviewing, incomplete))).toBe("incomplete")

    // A descriptor placed beside the handle does not speak for it.
    fs.writeFileSync(workspace.files.bundle, 'const a = "line-through";\n')
    const later = describeNow(workspace)
    expect(reasonOf(() => validatePreparedReviewResources(result, reviewing, later))).toBe("changed")
    const forged = { descriptor: later, resources: result.resources }
    expect(reasonOf(() => validatePreparedReviewResources(forged, reviewing, later))).toBe("changed")
    const impostor = { descriptor: later, resources: { ...result.resources, frozen: true } as PreparedReviewResources["resources"] }
    expect(reasonOf(() => validatePreparedReviewResources(impostor, reviewing, later))).toBe("released")
  })
})

describe("shipped web assets", () => {
  const source = defaultReviewResourceSource(REAL_WEB_ASSETS_DIR)
  beforeAll(async () => { await startContext(source) })
  const runtimeDir = source.runtimeSourceDir



  it("materialize to the same identity and compile only from the held copies", async () => {
    const expected = readStoryboardReviewDescriptor(source, BUDGET, contextOf(source))
    const result = await prepareStoryboardReviewResources(source, expected, { applicationContext: contextOf(source), contentStagingDir: workspace.contentStagingDir })
    prepared.push(result)
    expect(result.descriptor).toEqual(expected)

    // The compiler's own report: everything it read is a held copy or the
    // staged page, and the implicit scan root was never registered. A build
    // that left the declared scope would throw here instead of returning.
    const live: string[] = []
    const real = fs.readFileSync
    const spy = vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof fs.readFileSync>) => {
      const file = path.resolve(String(args[0]))
      if (file.startsWith(`${REAL_WEB_ASSETS_DIR}${path.sep}`) || file.startsWith(`${runtimeDir}${path.sep}`)) live.push(file)
      return real(...args)
    }) as typeof fs.readFileSync)
    let document: string
    try {
      document = await documentFor(result, {
        sectionHtml: '<section class="grid md:grid-cols-3 bg-[#123abc] animate-in fade-in"><p data-id="t1">[[blank:item-1]]</p></section>',
        contentClassName: "p-[137px]",
      })
    } finally {
      spy.mockRestore()
    }
    expect(live).toEqual([])
    const css = document.match(/<style>([\s\S]*?)<\/style>/)![1]
    expect(css).not.toContain(String.raw`.p-\[137px\]`)
    // Shell utilities here come from held declared runtime/bundle/map sources.
    for (const used of ["#123abc", ".min-h-screen", ".border-gray-400", "grid-template-columns"]) expect(css).toContain(used)
    expect(document).toContain("Merriweather")
    // The animation package's stylesheet was part of the held closure.
    expect(document).toMatch(/fade-in|--tw-enter-opacity/)
  })
})
