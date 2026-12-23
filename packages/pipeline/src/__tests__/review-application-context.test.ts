import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import postcss from "postcss"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  REVIEW_READ_BUDGET_CEILING,
  ReviewDescriptor,
  ReviewReuseCapability,
  STORYBOARD_REVIEW_SCOPE_DEFINITION,
  type ReviewResourceSource,
} from "@adt/types"

/** Counts compiler runs and lets a test act at the moment one starts. */
const compiler = vi.hoisted(() => ({ runs: 0, before: undefined as undefined | (() => void) }))
vi.mock("../tailwind.js", async importOriginal => {
  const actual = await importOriginal<typeof import("../tailwind.js")>()
  return {
    ...actual,
    compileTailwindCss: async (...args: Parameters<typeof actual.compileTailwindCss>) => {
      compiler.runs += 1
      compiler.before?.()
      return actual.compileTailwindCss(...args)
    },
  }
})

import {
  ReviewApplicationContextError,
  classifyReviewStylesheets,
  reviewApplicationInternals,
  type ReviewApplicationContext,
} from "../review-application-context.js"
import {
  ReviewResourcesUnavailableError,
  createReviewApplicationContext,
  defaultReviewResourceSource,
  prepareStoryboardReviewResources,
  readStoryboardReviewDescriptor,
  releasePreparedReviewResources,
  validatePreparedReviewResources,
  type PreparedReviewResources,
} from "../storyboard-review-resources.js"
import { AppConfig } from "@adt/types"
import { buildPreviewTailwindCss, compileTailwindCss, previewPackageResolutionBase } from "../tailwind.js"

// Observe the actual installed native scanner's constructor, before either
// compiler path imports it. This is the same CJS export the installed wrapper
// resolves, not a replacement scanner or a fabricated dependency report.
const nativeRequire = createRequire(import.meta.url)
const compilerRequire = createRequire(nativeRequire.resolve("@tailwindcss/postcss"))
const oxide = nativeRequire(compilerRequire.resolve("@tailwindcss/oxide"))
const NativeScanner = oxide.Scanner
const scannerInputs: Array<Array<{ base: string; pattern: string; negated: boolean }>> = []
oxide.Scanner = class extends NativeScanner {
  constructor(options: { sources: Array<{ base: string; pattern: string; negated: boolean }> }) {
    scannerInputs.push(options.sources.map(source => ({ ...source })))
    super(options)
  }
}

const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url))
const REAL_WEB_ASSETS_DIR = path.join(REPO_ROOT, "assets", "adt")
const BUDGET = REVIEW_READ_BUDGET_CEILING
const ENTRY = '@import "tailwindcss";\n'
const PAGE = '<p class="plugin-proof p-cfg p-4">x</p>'
const NOT_REUSABLE = { reusable: false, reason: "custom-application-code-without-identity" }
const SHIPPED = { reusable: true, identityKind: "shipped-bytes" }

/** `<root>/assets/adt` beside `<root>/apps/adt-runtime/src`, a book next to
 * them and a directory of application code outside all three. */
function createWorkspace(root: string) {
  const webAssetsDir = path.join(root, "assets", "adt")
  const runtimeDir = path.join(root, "apps", "adt-runtime", "src")
  const appDir = path.join(root, "application")
  const bookDir = path.join(root, "books", "book")
  for (const dir of [path.join(webAssetsDir, "fonts"), runtimeDir, appDir, bookDir]) fs.mkdirSync(dir, { recursive: true })
  const files = {
    stylesheet: path.join(webAssetsDir, "tailwind_css.css"),
    bundle: path.join(webAssetsDir, "base.bundle.min.js"),
    regularFont: path.join(webAssetsDir, "fonts", "Merriweather-VariableFont.woff2"),
    runtime: path.join(runtimeDir, "chrome.tsx"),
    plugin: path.join(appDir, "plugin.cjs"),
    nested: path.join(appDir, "nested.cjs"),
    config: path.join(appDir, "tailwind.config.cjs"),
  }
  fs.writeFileSync(files.stylesheet, ENTRY)
  fs.writeFileSync(files.bundle, 'const a = "underline";\n')
  fs.writeFileSync(files.regularFont, Buffer.from("regular-font-v1"))
  fs.writeFileSync(files.runtime, 'export const Chrome = () => <nav className="italic" />\n')
  // A normal CJS plugin with a nested require, and a normal CJS config.
  fs.writeFileSync(files.nested, 'module.exports = { padding: "173px" }\n')
  fs.writeFileSync(files.plugin, [
    'const nested = require("./nested.cjs")',
    // Counts every time the compiler runs the plugin, not just the first load.
    "module.exports = ({ addUtilities }) => {",
    "  globalThis.__adtReviewPluginRuns = (globalThis.__adtReviewPluginRuns ?? 0) + 1",
    '  addUtilities({ ".plugin-proof": { padding: nested.padding } })',
    "}",
    "",
  ].join("\n"))
  fs.writeFileSync(files.config, 'module.exports = { theme: { extend: { spacing: { cfg: "181px" } } } }\n')
  return {
    root, webAssetsDir, runtimeDir, appDir, bookDir, files,
    contentStagingDir: path.join(bookDir, ".cache", "screenshot-review"),
    source: defaultReviewResourceSource(webAssetsDir),
  }
}
type Workspace = ReturnType<typeof createWorkspace>

const pluginRuns = (): number => (globalThis as { __adtReviewPluginRuns?: number }).__adtReviewPluginRuns ?? 0
const start = (workspace: Workspace, extra: { suppliedIdentity?: string; buildProvenance?: string } = {}) =>
  createReviewApplicationContext({ webAssetsDir: workspace.webAssetsDir, ...extra })
const describeWith = (workspace: Workspace, context: ReviewApplicationContext, source: ReviewResourceSource = workspace.source) =>
  readStoryboardReviewDescriptor(source, BUDGET, context)

const handles: PreparedReviewResources[] = []
async function prepareWith(workspace: Workspace, context: ReviewApplicationContext, expected = describeWith(workspace, context)) {
  const result = await prepareStoryboardReviewResources(workspace.source, expected,
    { contentStagingDir: workspace.contentStagingDir, applicationContext: context })
  handles.push(result)
  return result
}

async function failure(run: () => unknown): Promise<unknown> {
  try {
    await run()
  } catch (error) {
    return error
  }
  throw new Error("expected the call to fail")
}

const roots: string[] = []
function tempRoot(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)))
  roots.push(dir)
  return dir
}

let workspace: Workspace

beforeEach(() => {
  workspace = createWorkspace(tempRoot("review-context-"))
  compiler.runs = 0
  compiler.before = undefined
  delete (globalThis as { __adtReviewPluginRuns?: number }).__adtReviewPluginRuns
})

afterEach(() => {
  vi.restoreAllMocks()
  compiler.before = undefined
  for (const handle of handles.splice(0)) releasePreparedReviewResources(handle)
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe("stylesheet classification (installed PostCSS parser)", () => {
  const kindOf = async (css: string) => (await classifyReviewStylesheets([css])).kind

  it("finds the shipped stylesheet closure declarative, at-rule by at-rule", async () => {
    const context = await createReviewApplicationContext({ webAssetsDir: REAL_WEB_ASSETS_DIR })
    const internals = reviewApplicationInternals(context)
    expect(internals.stylesheet).toEqual({ kind: "declarative", findings: [] })
    expect(internals.classification).toBe("shipped-compatible")
    expect(context.reuse).toEqual(SHIPPED)

    // The closure is more than its two imports: the names below are what the
    // actual entry stylesheet and the packages it imports really contain.
    const pipelineModules = path.join(previewPackageResolutionBase(), "..", "node_modules")
    const sheets = [
      path.join(REAL_WEB_ASSETS_DIR, "tailwind_css.css"),
      path.join(pipelineModules, "tailwindcss", "index.css"),
      path.join(pipelineModules, "tw-animate-css", "dist", "tw-animate.css"),
    ]
    const names = new Set<string>()
    for (const sheet of sheets) postcss.parse(fs.readFileSync(sheet, "utf8")).walkAtRules(rule => void names.add(rule.name))
    expect(names.size).toBeGreaterThan(2)
    for (const name of ["import", "custom-variant", "theme", "utility", "layer", "media", "supports", "keyframes", "property"]) {
      expect(names).toContain(name)
    }
    expect((await classifyReviewStylesheets(sheets.map(sheet => fs.readFileSync(sheet, "utf8")))).findings).toEqual([])
  })

  it.each([
    ["media, supports and keyframes", "@media (min-width: 1px) { .a { color: red } }\n@supports (display: grid) { .b { display: grid } }\n@keyframes spin { to { rotate: 1turn } }"],
    ["font-face, property and container", '@font-face { font-family: "X"; src: url(x.woff2) }\n@property --x { syntax: "*"; inherits: false }\n@container (min-width: 1px) { .c { color: red } }'],
    ["layers, theme and utilities", '@layer theme, base;\n@layer base { :root { color: red } }\n@theme inline { --color-brand: #123456; }\n@utility tab-4 { tab-size: 4; }\n@custom-variant dark (&:is(.dark *));\n.x { @apply flex; }'],
    ["declared scan sources", '@source "../somewhere";\n@source inline("p-1");\n@source not "../other";'],
    ["a nested relative import and another package", '@import "./nested/sheet.css";\n@import "tw-animate-css";\n@import "tailwindcss" source(none);\n@reference "./other.css";'],
    ["loading syntax inside a string", '.a::after { content: "@plugin \\"./x.js\\""; }'],
    ["loading syntax inside a comment", '/* @plugin "./x.js"; @config "./c.js"; @pl\\75gin "x"; */\n.a { color: red }'],
  ])("classifies %s as declarative", async (_name, css) => {
    expect(await classifyReviewStylesheets([ENTRY, css])).toEqual({ kind: "declarative", findings: [] })
  })

  it.each([
    ["a plugin", '@plugin "./plugin.cjs";', "@plugin"],
    ["a config", '@config "./tailwind.config.cjs";', "@config"],
    ["a plugin with options", '@plugin "./plugin.cjs" { strategy: "class"; }', "@plugin"],
    ["a plugin after a comment", '@plugin/**/"./plugin.cjs";', "@plugin"],
  ])("classifies %s as application code", async (_name, css, name) => {
    expect(await classifyReviewStylesheets([ENTRY, css])).toEqual({
      kind: "application-code",
      findings: [{ kind: "application-code", name, line: 1 }],
    })
  })

  it.each([
    ["an escape inside the name", '@pl\\75gin "./x.js";', "escaped-at-rule", "@pl\\75gin"],
    ["an escape ending the name", '@plugin\\ "./x.js";', "escaped-at-rule", "@plugin\\"],
    ["an escaped config", '@con\\66ig "./c.js";', "escaped-at-rule", "@con\\66ig"],
    ["an escaped import", '@import\\ "x.css";', "escaped-at-rule", "@import\\"],
    ["a nested escape", '@media screen { @pl\\75gin "./x.js"; }', "escaped-at-rule", "@pl\\75gin"],
    ["an upper-case directive", '@PLUGIN "./x.js";', "unrecognized-at-rule", "@PLUGIN"],
    ["an at-rule nobody knows", "@frobnicate x;", "unrecognized-at-rule", "@frobnicate"],
  ])("recognizes %s conservatively", async (_name, css, kind, name) => {
    const result = await classifyReviewStylesheets([ENTRY, css])
    expect(result.kind).toBe("unrecognized")
    expect(result.findings).toEqual([{ kind, name, line: 1 }])
  })

  it("treats what the parser rejects as unrecognized rather than failing", async () => {
    // A leading escape leaves no at-rule name: the installed parser throws.
    for (const css of ['@\\70lugin "./x.js";', "body {"]) {
      const result = await classifyReviewStylesheets([ENTRY, css])
      expect(result.kind).toBe("unrecognized")
      expect(result.findings.map(finding => finding.kind)).toEqual(["unparsed-stylesheet"])
    }
  })

  it("keeps unrecognized syntax unrecognized beside plain application code, and an unread closure too", async () => {
    expect(await kindOf('@plugin "./a.cjs";\n@pl\\75gin "./b.cjs";')).toBe("unrecognized")
    expect((await classifyReviewStylesheets([ENTRY], ["package import is not installed"])).kind).toBe("unrecognized")
    expect(await kindOf('@media screen { @plugin "./a.cjs"; }')).toBe("application-code")
  })
})

describe("createReviewApplicationContext", () => {
  it("makes one immutable, factory-branded context", async () => {
    const context = await start(workspace)
    expect(context).toEqual({ reuse: SHIPPED, suppliedIdentity: null, buildProvenance: null })
    expect(Object.isFrozen(context)).toBe(true)
    expect(Object.isFrozen(context.reuse)).toBe(true)
    expect(() => { (context as { suppliedIdentity: string | null }).suppliedIdentity = "forged" }).toThrow(TypeError)
    expect(() => { (context.reuse as { reusable: boolean }).reusable = false }).toThrow(TypeError)

    // A look-alike is not a context, and leaving the context out is an error:
    // neither is read as "review is switched off" or as missing resources.
    for (const [value, reason] of [[{ ...context }, "not-a-context"], [undefined, "missing"], [null, "missing"]] as const) {
      const forged = value as unknown as ReviewApplicationContext
      const described = await failure(() => readStoryboardReviewDescriptor(workspace.source, BUDGET, forged))
      expect(described).toBeInstanceOf(ReviewApplicationContextError)
      expect(described).not.toBeInstanceOf(ReviewResourcesUnavailableError)
      expect(described).toMatchObject({ reason, code: "REVIEW_APPLICATION_CONTEXT_INVALID" })
      const prepared = await failure(() => prepareStoryboardReviewResources(workspace.source, describeWith(workspace, context),
        { contentStagingDir: workspace.contentStagingDir, applicationContext: forged }))
      expect(prepared).toMatchObject({ reason })
    }
    expect(compiler.runs).toBe(0)
    expect(fs.existsSync(workspace.contentStagingDir)).toBe(false)
  })

  it("compiles nothing at startup for a declarative stylesheet", async () => {
    const read: string[] = []
    const real = fs.readFileSync
    vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof fs.readFileSync>) => {
      const file = path.resolve(String(args[0]))
      if (file.startsWith(`${workspace.root}${path.sep}`)) read.push(path.relative(workspace.root, file))
      return real(...args)
    }) as typeof fs.readFileSync)
    const context = await start(workspace)
    expect(read).toEqual([path.join("assets", "adt", "tailwind_css.css")])
    expect(reviewApplicationInternals(context).discovery).toEqual({ modulePaths: new Map(), sources: [], error: null })
    expect(compiler.runs).toBe(0)
    expect(fs.existsSync(path.join(workspace.bookDir, ".cache"))).toBe(false)
  })

  it("compiles a custom stylesheet once at startup, application only: no page, no scan source, no staging", async () => {
    fs.writeFileSync(workspace.files.bundle, '<i class="p-[141px]"></i>\n')
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@plugin "${workspace.files.plugin}";\n`)
    const opened: string[] = []
    const record = (file: unknown) => {
      const resolved = path.resolve(String(file))
      if (resolved.startsWith(`${workspace.root}${path.sep}`)) opened.push(path.relative(workspace.root, resolved))
    }
    const [readSync, readAsync] = [fs.readFileSync, fs.promises.readFile]
    vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof fs.readFileSync>) => {
      record(args[0])
      return readSync(...args)
    }) as typeof fs.readFileSync)
    vi.spyOn(fs.promises, "readFile").mockImplementation(((...args: Parameters<typeof fs.promises.readFile>) => {
      record(args[0])
      return readAsync(...args)
    }) as typeof fs.promises.readFile)
    const context = await start(workspace)
    vi.restoreAllMocks()

    // The plugin callback ran once (ESM module initialization may run twice).
    // The observed JavaScript reads opened nothing of the review inventory or
    // the book was opened: not the bundle, fonts, runtime sources or a page.
    expect(pluginRuns()).toBe(1)
    expect(opened).toContain(path.join("assets", "adt", "tailwind_css.css"))
    // (The module system looks for a package.json above the code it loads.)
    expect(opened.filter(file => !file.startsWith("application") && path.basename(file) !== "package.json"
      && file !== path.join("assets", "adt", "tailwind_css.css"))).toEqual([])
    expect(opened.some(file => /^(books|apps)[\\/]|base\.bundle|fonts/.test(file))).toBe(false)
    expect(context.reuse).toEqual(NOT_REUSABLE)
    expect(reviewApplicationInternals(context).discovery.error).toBeNull()
    // No held build ran and nothing was staged or written for a book.
    expect(compiler.runs).toBe(0)
    expect(fs.existsSync(path.join(workspace.bookDir, ".cache"))).toBe(false)
  })

  it("classifies and discovers once: status reads reuse the metadata and never parse, compile or run application code", async () => {
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@plugin "${workspace.files.plugin}";\n`)
    const context = await start(workspace)
    expect(pluginRuns()).toBe(1)
    const parse = vi.spyOn(postcss, "parse")
    const first = describeWith(workspace, context)
    for (let i = 0; i < 3; i += 1) expect(describeWith(workspace, context)).toEqual(first)
    expect(first.complete).toBe(true)
    expect(first.reviewReuse).toEqual(context.reuse)
    expect(parse).not.toHaveBeenCalled()
    expect(compiler.runs).toBe(0)
    expect(pluginRuns()).toBe(1)
    expect(fs.existsSync(path.join(workspace.bookDir, ".cache"))).toBe(false)

    // The classification is the startup one. A later edit does not change it.
    fs.writeFileSync(workspace.files.stylesheet, ENTRY)
    expect(context.reuse).toEqual(NOT_REUSABLE)
    expect(describeWith(workspace, context).reviewReuse).toEqual(NOT_REUSABLE)
    expect(parse).not.toHaveBeenCalled()
    expect(pluginRuns()).toBe(1)
  })

  it("does not let a shipped-classified context run code that appeared after startup", async () => {
    const context = await start(workspace)
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@plugin "${workspace.files.plugin}";\n`)
    const descriptor = describeWith(workspace, context)
    expect(descriptor).toMatchObject({ complete: false, digest: null, reviewReuse: SHIPPED })
    expect(descriptor.gaps.join("\n")).toMatch(/loads JavaScript .* did not classify as application code at startup/)
    await expect(prepareWith(workspace, context, descriptor)).rejects.toMatchObject({ reason: "expected-incomplete" })
    expect(pluginRuns()).toBe(0)
  })

  it("rejects malformed options and never invents an identity", async () => {
    await expect(createReviewApplicationContext({ webAssetsDir: workspace.webAssetsDir, suppliedIdentity: "" })).rejects.toThrow()
    await expect(createReviewApplicationContext({ webAssetsDir: workspace.webAssetsDir, buildProvenance: "" })).rejects.toThrow()
    const elsewhere = createWorkspace(tempRoot("review-context-other-"))
    await expect(createReviewApplicationContext({ webAssetsDir: workspace.webAssetsDir, source: elsewhere.source }))
      .rejects.toMatchObject({ reason: "invalid-options" })

    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@plugin "${workspace.files.plugin}";\n`)
    const [first, second] = [await start(workspace), await start(workspace)]
    expect(first).not.toBe(second)
    expect(first).toEqual({ reuse: NOT_REUSABLE, suppliedIdentity: null, buildProvenance: null })
    expect(second).toEqual(first)
    // Nothing per-process or per-call is in the identity.
    expect(describeWith(workspace, second).digest).toBe(describeWith(workspace, first).digest)
  })

  it("takes a supplied identity exactly as given, whatever its form", async () => {
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@plugin "${workspace.files.plugin}";\n`)
    const labels = ["acme", " acme ", "acme\nline two", "configuración-ü", "x".repeat(500)]
    const digests = new Set<string | null>()
    for (const suppliedIdentity of labels) {
      const context = await start(workspace, { suppliedIdentity })
      expect(context.suppliedIdentity).toBe(suppliedIdentity)
      expect(context.reuse).toEqual({ reusable: true, identityKind: "supplied-custom" })
      digests.add(describeWith(workspace, context).digest)
    }
    expect(digests.size).toBe(labels.length)
  })
})

describe("context and source association", () => {
  it("rejects a context created for another root, for descriptor and preparation alike", async () => {
    const context = await start(workspace)
    const other = createWorkspace(tempRoot("review-context-foreign-"))
    const otherContext = await start(other)

    const described = await failure(() => describeWith(other, context))
    expect(described).toBeInstanceOf(ReviewApplicationContextError)
    expect(described).toMatchObject({ reason: "foreign-source" })
    expect((described as Error).message).toMatch(/web assets directory/)
    await expect(prepareStoryboardReviewResources(other.source, describeWith(other, otherContext),
      { contentStagingDir: other.contentStagingDir, applicationContext: context })).rejects.toMatchObject({ reason: "foreign-source" })
    expect(compiler.runs).toBe(0)
    expect(fs.existsSync(other.contentStagingDir)).toBe(false)
  })

  it("never lets a context classified for shipped assets certify custom assets", async () => {
    const shipped = await start(workspace)
    const custom = createWorkspace(tempRoot("review-context-custom-"))
    fs.writeFileSync(custom.files.stylesheet, `${ENTRY}@plugin "${custom.files.plugin}";\n`)
    await expect(failure(() => describeWith(custom, shipped))).resolves.toMatchObject({ reason: "foreign-source" })
    expect(describeWith(custom, await start(custom)).reviewReuse).toEqual(NOT_REUSABLE)
  })

  it("rejects a mismatched package resolution base and each other mismatched field", async () => {
    const context = await start(workspace)
    const cases: Array<[Partial<ReviewResourceSource>, RegExp]> = [
      [{ packageResolutionBase: workspace.root }, /package resolution base differs/],
      [{ runtimeSourceDir: path.join(workspace.root, "other-runtime") }, /runtime source directory differs/],
      [{ entryCssPath: path.join(workspace.webAssetsDir, "other.css") }, /entry stylesheet differs/],
      [{ inlineFontPaths: [...workspace.source.inlineFontPaths].reverse() }, /inline fonts differ/],
      [{ baseBundleMapPath: path.join(workspace.webAssetsDir, "other.map") }, /base bundle source map differs/],
    ]
    for (const [change, message] of cases) {
      const error = await failure(() => describeWith(workspace, context, { ...workspace.source, ...change }))
      expect(error).toMatchObject({ reason: "foreign-source" })
      expect((error as Error).message).toMatch(message)
    }
  })

  it("associates by canonical location: an alias of the same places is the same source, a look-alike is not", async () => {
    const context = await start(workspace)
    const expected = describeWith(workspace, context)

    // The whole root under another name: every field lands on the same place.
    const aliasParent = tempRoot("review-context-alias-")
    const aliasRoot = path.join(aliasParent, "root")
    fs.symlinkSync(workspace.root, aliasRoot, "dir")
    const alias = defaultReviewResourceSource(path.join(aliasRoot, "assets", "adt"))
    expect(alias.webAssetsDir).not.toBe(workspace.source.webAssetsDir)
    expect(describeWith(workspace, context, alias)).toEqual(expected)

    // A link to the web assets directory alone: the runtime sources and the
    // rest are derived from where the link is, so it is another source.
    const lone = path.join(aliasParent, "a", "b", "adt")
    fs.mkdirSync(path.dirname(lone), { recursive: true })
    fs.symlinkSync(workspace.webAssetsDir, lone, "dir")
    const error = await failure(() => describeWith(workspace, context, defaultReviewResourceSource(lone)))
    expect(error).toMatchObject({ reason: "foreign-source" })
    expect((error as Error).message).toMatch(/runtime source directory differs/)
    expect((error as Error).message).not.toMatch(/web assets directory/)
  })

  it("rejects an alias that was pointed elsewhere after startup, though it is written the same", async () => {
    const aliasRoot = path.join(tempRoot("review-context-retarget-"), "root")
    fs.symlinkSync(workspace.root, aliasRoot, "dir")
    const alias = defaultReviewResourceSource(path.join(aliasRoot, "assets", "adt"))
    const context = await createReviewApplicationContext({ webAssetsDir: alias.webAssetsDir })
    const expected = describeWith(workspace, context, alias)
    expect(expected.complete).toBe(true)

    // Same bytes elsewhere, same paths as written: still not the context's source.
    const other = createWorkspace(tempRoot("review-context-retarget-other-"))
    fs.unlinkSync(aliasRoot)
    fs.symlinkSync(other.root, aliasRoot, "dir")
    const error = await failure(() => describeWith(workspace, context, alias))
    expect(error).toBeInstanceOf(ReviewApplicationContextError)
    expect(error).toMatchObject({ reason: "foreign-source" })
    await expect(prepareStoryboardReviewResources(alias, expected,
      { contentStagingDir: workspace.contentStagingDir, applicationContext: context })).rejects.toMatchObject({ reason: "foreign-source" })
    expect(compiler.runs).toBe(0)
  })

  it("never takes a location it cannot inspect to be the context's: the evidence is incomplete instead", async () => {
    const context = await start(workspace)
    const whole = describeWith(workspace, context)
    expect(whole.complete).toBe(true)
    // The package resolution base is a field no reader inspects on its own.
    const realpath = fs.realpathSync
    vi.spyOn(fs, "realpathSync").mockImplementation(((file: fs.PathLike, ...args: unknown[]) => {
      if (String(file) === workspace.source.packageResolutionBase) throw Object.assign(new Error("denied"), { code: "EACCES" })
      return Reflect.apply(realpath, fs, [file, ...args])
    }) as typeof fs.realpathSync)
    const descriptor = describeWith(workspace, context)
    expect(descriptor).toMatchObject({ complete: false, digest: null })
    expect(descriptor.gaps).toContain("resource path could not be inspected (EACCES)")
    await expect(prepareWith(workspace, context, whole)).rejects.toMatchObject({ reason: "incomplete" })
    expect(compiler.runs).toBe(0)
  })

  it("binds expected and prepared identity to the exact context instance", async () => {
    const [first, second] = [await start(workspace), await start(workspace)]
    const fromFirst = describeWith(workspace, first)
    const fromSecond = describeWith(workspace, second)
    expect(fromSecond).toEqual(fromFirst)

    // Equal by value, and still not interchangeable.
    await expect(prepareWith(workspace, second, fromFirst)).rejects.toMatchObject({ reason: "foreign-context" })
    await expect(prepareWith(workspace, first, ReviewDescriptor.parse({ ...fromFirst }))).rejects.toMatchObject({ reason: "foreign-context" })
    expect(compiler.runs).toBe(0)
    const prepared = await prepareWith(workspace, first, fromFirst)
    const config = AppConfig.parse({ role_types: {}, structure_types: {} })
    expect(() => validatePreparedReviewResources(prepared, config, fromFirst)).not.toThrow()
    expect(() => validatePreparedReviewResources({ ...prepared, descriptor: ReviewDescriptor.parse({ ...prepared.descriptor }) }, config, fromFirst)).toThrow(/not the one the handle was certified with/)
    expect(() => validatePreparedReviewResources(prepared, config, describeWith(workspace, first))).not.toThrow()
    expect(() => validatePreparedReviewResources(prepared, config, fromSecond)).toThrow(ReviewApplicationContextError)
    // A copied descriptor cannot strip the original context binding.
    expect(() => validatePreparedReviewResources(prepared, config, ReviewDescriptor.parse({ ...fromSecond }))).toThrow(ReviewApplicationContextError)
  })
})

describe("identity and reuse", () => {
  const legacyDigest = (descriptor: ReviewDescriptor): string => createHash("sha256").update(JSON.stringify({
    definition: STORYBOARD_REVIEW_SCOPE_DEFINITION,
    entries: descriptor.entries.map(entry => [entry.role, entry.name, entry.sha256, entry.bytes]),
    namespaces: descriptor.namespaces.map(namespace => [namespace.name, namespace.entries]),
    toolchain: descriptor.toolchain,
  })).digest("hex")

  it("keeps the shipped identity the held bytes alone, source map or its absence included", async () => {
    const context = await start(workspace)
    const withoutMap = describeWith(workspace, context)
    expect(withoutMap.reviewReuse).toEqual(SHIPPED)
    expect(withoutMap.entries.find(entry => entry.name === "base.bundle.min.js.map")).toMatchObject({ sha256: null, bytes: 0 })
    expect(withoutMap.digest).toBe(legacyDigest(withoutMap))

    fs.writeFileSync(workspace.source.baseBundleMapPath, '{"sourcesContent":[]}')
    const withMap = describeWith(workspace, context)
    expect(withMap.digest).toBe(legacyDigest(withMap))
    expect(withMap.digest).not.toBe(withoutMap.digest)
    fs.unlinkSync(workspace.source.baseBundleMapPath)
    expect(describeWith(workspace, context).digest).toBe(withoutMap.digest)
  })

  it("adds provenance to the identity without replacing a single held byte", async () => {
    const plain = describeWith(workspace, await start(workspace))
    const built = await start(workspace, { buildProvenance: "build-2026.12.22+abc" })
    expect(built).toEqual({ reuse: SHIPPED, suppliedIdentity: null, buildProvenance: "build-2026.12.22+abc" })
    const withProvenance = describeWith(workspace, built)
    expect(withProvenance.entries).toEqual(plain.entries)
    expect(withProvenance.namespaces).toEqual(plain.namespaces)
    expect(withProvenance.reviewReuse).toEqual(SHIPPED)
    expect(withProvenance.digest).not.toBe(plain.digest)
    expect(describeWith(workspace, await start(workspace, { buildProvenance: "build-other" })).digest).not.toBe(withProvenance.digest)

    // The same provenance over different bytes is a different identity.
    fs.writeFileSync(workspace.files.bundle, 'const a = "line-through";\n')
    expect(describeWith(workspace, built).digest).not.toBe(withProvenance.digest)
  })

  it("refuses missing required bytes whatever identity or provenance is supplied", async () => {
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@plugin "${workspace.files.plugin}";\n@import "review-not-installed";\n`)
    const context = await start(workspace, { suppliedIdentity: "acme-config-1", buildProvenance: "build-1" })
    expect(context.reuse).toEqual({ reusable: true, identityKind: "supplied-custom" })
    const descriptor = describeWith(workspace, context)
    expect(descriptor).toMatchObject({ complete: false, digest: null })
    expect(descriptor.gaps.join("\n")).toMatch(/is not installed/)
    await expect(prepareWith(workspace, context, descriptor)).rejects.toMatchObject({ reason: "expected-incomplete" })
    const claimed = ReviewDescriptor.parse({ ...descriptor, complete: true, digest: "a".repeat(64), gaps: [] })
    await expect(prepareWith(workspace, context, claimed)).rejects.toMatchObject({ reason: "foreign-context" })
    expect(compiler.runs).toBe(0)
    expect(pluginRuns()).toBe(0)
  })

  it("refuses a required file that cannot be captured, under a custom context as under any other", async () => {
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@plugin "${workspace.files.plugin}";\n`)
    const context = await start(workspace, { suppliedIdentity: "acme-config-1", buildProvenance: "build-1" })
    const whole = describeWith(workspace, context)
    expect(whole.complete).toBe(true)
    fs.symlinkSync(workspace.files.bundle, path.join(workspace.runtimeDir, "linked.js"))
    await expect(prepareWith(workspace, context, whole)).rejects.toMatchObject({ reason: "incomplete" })
    expect(describeWith(workspace, context)).toMatchObject({ complete: false, digest: null })
    expect(compiler.runs).toBe(0)
  })

  it("renders an unidentified custom plugin and config from held inputs, and does not call it reusable", async () => {
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@plugin "${workspace.files.plugin}";\n@config "${workspace.files.config}";\n`)
    const live = await buildPreviewTailwindCss(PAGE, workspace.webAssetsDir)
    expect(live).toContain("173px")
    expect(live).toContain("181px")

    const context = await start(workspace)
    expect(reviewApplicationInternals(context).classification).toBe("unidentified-custom")
    const descriptor = describeWith(workspace, context)
    // Complete bytes and a digest; reuse is a separate answer.
    expect(descriptor).toMatchObject({ complete: true, gaps: [], reviewReuse: NOT_REUSABLE })
    expect(descriptor.digest).toMatch(/^[a-f0-9]{64}$/)
    // Application code is run, not captured: it is no entry of the evidence.
    expect(descriptor.entries.map(entry => entry.name).join("\n")).not.toMatch(/plugin\.cjs|nested\.cjs|tailwind\.config/)

    const prepared = await prepareWith(workspace, context, descriptor)
    expect(prepared.descriptor).toEqual(descriptor)
    expect(prepared.descriptor.reviewReuse).toEqual(NOT_REUSABLE)
    const css = await prepared.resources.buildTailwindCss(PAGE)
    expect(css).toContain("173px")
    expect(css).toContain("181px")
    expect(css).toContain(".p-4")
    expect(pluginRuns()).toBeGreaterThan(0)

    // A second eligible run is in the same position: still nothing to reuse on.
    expect(describeWith(workspace, context).reviewReuse).toEqual(NOT_REUSABLE)
    expect(ReviewReuseCapability.parse(prepared.descriptor.reviewReuse)).toEqual(NOT_REUSABLE)
  })

  it("reaches a plugin through a nested stylesheet's relative location, with another package beside it", async () => {
    const pkg = path.join(workspace.root, "node_modules", "review-extra-css")
    fs.mkdirSync(pkg, { recursive: true })
    fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "review-extra-css", version: "1.0.0", style: "extra.css" }))
    fs.writeFileSync(path.join(pkg, "extra.css"), ".extra-proof { padding: 191px; }\n")
    const tailwindIndex = path.join(previewPackageResolutionBase(), "..", "node_modules", "tailwindcss", "index.css")
    fs.mkdirSync(path.join(workspace.webAssetsDir, "nested"))
    fs.copyFileSync(workspace.files.plugin, path.join(workspace.webAssetsDir, "nested", "plugin.js"))
    fs.copyFileSync(workspace.files.nested, path.join(workspace.webAssetsDir, "nested", "nested.cjs"))
    // Written without its extension, so the compiler's own rules find plugin.js.
    fs.writeFileSync(path.join(workspace.webAssetsDir, "nested", "custom.css"), '@import "review-extra-css";\n@plugin "./plugin";\n')
    fs.writeFileSync(workspace.files.stylesheet,
      `@import "${fs.realpathSync(tailwindIndex)}";\n@import "${path.join(workspace.webAssetsDir, "nested", "custom.css")}";\n`)
    const live = await buildPreviewTailwindCss(PAGE, workspace.webAssetsDir)
    expect(live).toContain("173px")
    expect(live).toContain("191px")

    const context = await start(workspace)
    const descriptor = describeWith(workspace, context)
    expect(descriptor.gaps).toEqual([])
    expect(descriptor.entries.filter(entry => entry.role === "package").map(entry => entry.name)).toEqual(
      ["review-extra-css/extra.css", "review-extra-css/package.json"])
    const css = await (await prepareWith(workspace, context, descriptor)).resources.buildTailwindCss(PAGE)
    expect(css).toContain("173px")
    expect(css).toContain("191px")
  })

  it("permits reuse only under the supplied identity, and never carries evidence across identities", async () => {
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@plugin "${workspace.files.plugin}";\n`)
    const unidentified = await start(workspace)
    const one = await start(workspace, { suppliedIdentity: "acme-config-1" })
    const two = await start(workspace, { suppliedIdentity: "acme-config-2" })
    expect(reviewApplicationInternals(one).classification).toBe("identified-custom")
    expect(one).toEqual({ reuse: { reusable: true, identityKind: "supplied-custom" }, suppliedIdentity: "acme-config-1", buildProvenance: null })

    const [none, first, second] = [unidentified, one, two].map(context => describeWith(workspace, context))
    expect(first.entries).toEqual(none.entries)
    expect(new Set([none.digest, first.digest, second.digest]).size).toBe(3)
    expect(first.reviewReuse).toEqual({ reusable: true, identityKind: "supplied-custom" })
    expect(none.reviewReuse).toEqual(NOT_REUSABLE)
    // The same value again is the same identity: that is what reuse rests on.
    expect(describeWith(workspace, await start(workspace, { suppliedIdentity: "acme-config-1" })).digest).toBe(first.digest)

    // Evidence under one identity is not accepted under another, whether the
    // descriptor is the object that was read or a copy rebuilt from data.
    await expect(prepareWith(workspace, two, first)).rejects.toMatchObject({ reason: "foreign-context" })
    await expect(prepareWith(workspace, two, ReviewDescriptor.parse({ ...first }))).rejects.toMatchObject({ reason: "foreign-context" })
    await expect(prepareWith(workspace, one, ReviewDescriptor.parse({ ...none }))).rejects.toMatchObject({ reason: "foreign-context" })
    expect(compiler.runs).toBe(0)

    const prepared = await prepareWith(workspace, one, first)
    expect(prepared.descriptor.digest).toBe(first.digest)
    expect(await prepared.resources.buildTailwindCss(PAGE)).toContain("173px")
  })

  it.each([
    ["an escaped at-rule name", '@pl\\75gin "./missing.cjs";\n'],
    ["an upper-case directive", '@PLUGIN "/nowhere/missing.cjs";\n'],
    ["an at-rule nobody knows", "@frobnicate x;\n"],
  ])("renders %s with conservative reuse instead of refusing", async (_name, css) => {
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}${css}`)
    const context = await start(workspace)
    expect(context.reuse).toEqual(NOT_REUSABLE)
    const descriptor = describeWith(workspace, context)
    expect(descriptor).toMatchObject({ complete: true, gaps: [], reviewReuse: NOT_REUSABLE })
    const css2 = await (await prepareWith(workspace, context, descriptor)).resources.buildTailwindCss(PAGE)
    expect(css2).toContain(".p-4")
    expect(css2).not.toContain("173px")
  })

  it("retains startup compilation failure without projecting local paths", async () => {
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@plugin "${path.join(workspace.appDir, "absent.cjs")}";\n`)
    // Startup is not made unavailable by a custom stylesheet's own error.
    const context = await start(workspace, { suppliedIdentity: "acme-config-1" })
    expect(reviewApplicationInternals(context).discovery.error).toMatch(/absent\.cjs/)

    // The raw diagnostic stays private; projected evidence contains no paths.
    const descriptor = describeWith(workspace, context)
    expect(descriptor).toMatchObject({ complete: false, digest: null })
    expect(descriptor.gaps).toContain("the application stylesheet did not compile at startup")
    expect(reviewApplicationInternals(context).discovery.error).toMatch(/absent\.cjs/)
    expect(JSON.stringify(descriptor)).not.toContain(workspace.root)
    expect(JSON.stringify(descriptor)).not.toContain(previewPackageResolutionBase())
    const error = await failure(() => prepareWith(workspace, context, descriptor))
    expect(error).toMatchObject({ reason: "expected-incomplete" })
    expect((error as Error).message).toMatch(/did not compile at startup/)
    expect(compiler.runs).toBe(0)
  })

  it("does not pretend malformed CSS renders", async () => {
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@plugin "${workspace.files.plugin}";\n.broken {\n`)
    const context = await start(workspace)
    expect(context.reuse).toEqual(NOT_REUSABLE)
    const descriptor = describeWith(workspace, context)
    expect(descriptor).toMatchObject({ complete: false, digest: null })
    expect(descriptor.gaps.join("\n")).toMatch(/did not compile at startup/)
    await expect(prepareWith(workspace, context, descriptor)).rejects.toMatchObject({ reason: "expected-incomplete" })
  })

  it("loads a package-named plugin from the file the compiler itself resolves, as the live preview does", async () => {
    // Installed where the entry stylesheet's packages are resolved from. Its
    // exports give a different file to `import` than to `require`; the
    // compiler asks for `import` first, which a guess would not reproduce.
    const base = path.join(workspace.root, "resolution")
    const pkg = path.join(base, "node_modules", "@acme", "review-plugin")
    fs.mkdirSync(path.join(pkg, "lib"), { recursive: true })
    fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({
      name: "@acme/review-plugin", version: "1.0.0",
      exports: { ".": { import: "./lib/plugin.mjs", require: "./lib/plugin.cjs" } },
    }))
    fs.writeFileSync(path.join(pkg, "lib", "nested.cjs"), 'module.exports = { padding: "167px" }\n')
    fs.writeFileSync(path.join(pkg, "lib", "plugin.mjs"), [
      'import { createRequire } from "node:module"',
      'const nested = createRequire(import.meta.url)("./nested.cjs")',
      'export default ({ addUtilities }) => addUtilities({ ".package-proof": { padding: nested.padding } })',
      "",
    ].join("\n"))
    fs.writeFileSync(path.join(pkg, "lib", "plugin.cjs"), 'module.exports = ({ addUtilities }) => addUtilities({ ".package-proof": { padding: "169px" } })\n')
    const tailwindIndex = fs.realpathSync(path.join(previewPackageResolutionBase(), "..", "node_modules", "tailwindcss", "index.css"))
    fs.writeFileSync(workspace.files.stylesheet, `@import "${tailwindIndex}";\n@plugin "@acme/review-plugin";\n`)
    const source = { ...workspace.source, packageResolutionBase: base }
    const page = '<p class="package-proof p-4">x</p>'

    // What the compiler does with this stylesheet from that base, unheld.
    const direct = await compileTailwindCss(`@source inline("package-proof");\n${fs.readFileSync(workspace.files.stylesheet, "utf8")}`,
      { from: path.join(base, "_direct.css"), base: path.join(workspace.root, "empty") })
    expect(direct.css).toContain("167px")
    compiler.runs = 0

    const context = await createReviewApplicationContext({ webAssetsDir: workspace.webAssetsDir, source })
    expect([...reviewApplicationInternals(context).discovery.modulePaths.values()]).toEqual([fs.realpathSync(path.join(pkg, "lib", "plugin.mjs"))])
    const descriptor = readStoryboardReviewDescriptor(source, BUDGET, context)
    expect(descriptor).toMatchObject({ complete: true, gaps: [], reviewReuse: NOT_REUSABLE })
    expect(descriptor.entries.map(entry => entry.name).join("\n")).not.toMatch(/review-plugin/)
    expect(compiler.runs).toBe(0)

    const prepared = await prepareStoryboardReviewResources(source, descriptor,
      { contentStagingDir: workspace.contentStagingDir, applicationContext: context })
    handles.push(prepared)
    const css = await prepared.resources.buildTailwindCss(page)
    expect(css).toContain("167px")
    expect(css).not.toContain("169px")
    expect(css).toContain(".p-4")
  })

  it("has no digest for a package plugin the compiler did not load at startup", async () => {
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@plugin "${workspace.files.plugin}";\n`)
    const context = await start(workspace)
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@plugin "${workspace.files.plugin}";\n@plugin "added-after-startup";\n`)
    const descriptor = describeWith(workspace, context)
    expect(descriptor).toMatchObject({ complete: false, digest: null })
    expect(descriptor.gaps).toEqual([expect.stringMatching(/@plugin "added-after-startup" names an application module the compiler did not load at startup/)])
  })
})

describe("source binding across observation", () => {
  it("does not follow an alias retargeted after the scope check", async () => {
    const other = createWorkspace(tempRoot("review-context-race-other-"))
    fs.writeFileSync(other.files.bundle, 'const foreign = "p-[211px]";')
    const aliases = tempRoot("review-context-race-alias-")
    const alias = path.join(aliases, "workspace")
    fs.symlinkSync(workspace.root, alias, "dir")
    const source = defaultReviewResourceSource(path.join(alias, "assets", "adt"))
    const context = await createReviewApplicationContext({ webAssetsDir: source.webAssetsDir, source })
    const expected = readStoryboardReviewDescriptor(source, BUDGET, context)
    const realpath = fs.realpathSync
    let checked = false
    const spy = vi.spyOn(fs, "realpathSync").mockImplementation(((file, ...rest) => {
      const result = realpath(file, ...rest)
      // The final field in scopeOf is the package-resolution location. The
      // scope has been observed, but the collector has not begun its reads.
      if (!checked && String(file) === source.packageResolutionBase) {
        checked = true
        fs.unlinkSync(alias)
        fs.symlinkSync(other.root, alias, "dir")
      }
      return result
    }) as typeof fs.realpathSync)
    try {
      const observed = readStoryboardReviewDescriptor(source, BUDGET, context)
      expect(checked).toBe(true)
      expect(observed.complete).toBe(true)
      expect(observed.digest).toBe(expected.digest)
    } finally { spy.mockRestore() }
  })
})


it("rechecks the pinned package base when collection begins", async () => {
  const base = path.join(workspace.root, "resolution")
  const other = path.join(workspace.root, "other-resolution")
  fs.mkdirSync(base)
  fs.mkdirSync(other)
  fs.writeFileSync(workspace.files.stylesheet, ".fixed { color: red; }")
  const source = { ...workspace.source, packageResolutionBase: base }
  const context = await createReviewApplicationContext({ webAssetsDir: source.webAssetsDir, source })
  expect(readStoryboardReviewDescriptor(source, BUDGET, context).complete).toBe(true)
  const realpath = fs.realpathSync
  let retargeted = false
  const spy = vi.spyOn(fs, "realpathSync").mockImplementation(((file, ...rest) => {
    const result = realpath(file, ...rest)
    if (!retargeted && String(file) === base) {
      retargeted = true
      fs.renameSync(base, `${base}-original`)
      fs.symlinkSync(other, base, "dir")
    }
    return result
  }) as typeof fs.realpathSync)
  try {
    const descriptor = readStoryboardReviewDescriptor(source, BUDGET, context)
    expect(retargeted).toBe(true)
    expect(descriptor.complete).toBe(false)
    expect(descriptor.gaps).toContain("package resolution base changed or could not be inspected while its source was observed")
  } finally { spy.mockRestore() }
})
