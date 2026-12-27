import { startContext, contextOf } from "./review-context-test-source.js"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import {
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
import { defaultReviewResourceSource, readStoryboardReviewDescriptor } from "../storyboard-review-resources.js"
import { previewPackageResolutionBase } from "../tailwind.js"
import { ENTRY, createWorkspace, type Workspace } from "./review-resource-workspace.js"
const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url))
const REAL_WEB_ASSETS_DIR = path.join(REPO_ROOT, "assets", "adt")
const BUDGET = REVIEW_READ_BUDGET_CEILING
const describeNow = (workspace: Workspace, source: ReviewResourceSource = workspace.source) =>
  readStoryboardReviewDescriptor(source, BUDGET, contextOf(source))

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
  fs.rmSync(root, { recursive: true, force: true })
})

describe("readStoryboardReviewDescriptor", () => {
  it("describes the shipped layout completely, as evidence only", () => {
    const descriptor = describeNow(workspace)

    expect(descriptor.gaps).toEqual([])
    expect(descriptor.complete).toBe(true)
    expect(descriptor.digest).toMatch(/^[a-f0-9]{64}$/)
    expect(descriptor.definition).toBe(STORYBOARD_REVIEW_SCOPE_DEFINITION)
    expect(ReviewDescriptor.safeParse(descriptor).success).toBe(true)
    const names = (role: string) => descriptor.entries.filter(entry => entry.role === role).map(entry => entry.name)
    expect(names("stylesheet")).toEqual(["tailwind_css.css"])
    expect(names("asset")).toEqual(["base.bundle.min.js", "base.bundle.min.js.map"])
    expect(names("font")).toEqual(["italic", "regular"])
    expect(names("runtime-source")).toEqual(["ui/chrome.tsx"])
    expect(names("package")).toEqual(["tailwindcss/index.css", "tailwindcss/package.json"])
    expect(descriptor.namespaces).toEqual([{ name: "runtime-source", entries: ["ui/chrome.tsx"] }])
    expect(Object.keys(descriptor.toolchain)).toEqual(
      ["@tailwindcss/node", "@tailwindcss/oxide", "@tailwindcss/postcss", "postcss", "tailwindcss"])
    // Evidence only: plain data, no bytes, no functions, no local paths.
    expect(JSON.parse(JSON.stringify(descriptor))).toEqual(descriptor)
    expect(JSON.stringify(descriptor)).not.toContain(root)
    expect(JSON.stringify(descriptor)).not.toContain(REPO_ROOT.replace(/[\\/]$/, ""))
    expect(Object.isFrozen(descriptor) && Object.isFrozen(descriptor.entries)).toBe(true)
  })

  it("runs no compiler, writes nothing and lists only the runtime source tree", () => {
    const writers = ["writeFileSync", "mkdirSync", "mkdtempSync", "rmSync", "copyFileSync", "appendFileSync", "renameSync", "symlinkSync"] as const
    const writes = writers.map(name => vi.spyOn(fs, name))
    const listings = vi.spyOn(fs, "readdirSync")
    try {
      const result: unknown = readStoryboardReviewDescriptor(workspace.source, BUDGET, contextOf(workspace.source))

      expect(result).not.toBeInstanceOf(Promise)
      expect(compiler.runs).toBe(0)
      for (const spy of writes) expect(spy).not.toHaveBeenCalled()
      const listed = listings.mock.calls.map(call => String(call[0]))
      expect(listed.length).toBeGreaterThan(0)
      // The web assets directory is never listed: no implicit asset scan.
      for (const dir of listed) expect(dir === workspace.runtimeDir || dir.startsWith(`${workspace.runtimeDir}${path.sep}`)).toBe(true)
    } finally {
      for (const spy of [...writes, listings]) spy.mockRestore()
    }
  })

  it("reads each declared web-assets and runtime file exactly once", () => {
    const { result: descriptor, files, bytes } = readsDuring(
      [workspace.webAssetsDir, workspace.runtimeDir], () => describeNow(workspace))

    expect(new Set(files).size).toBe(files.length)
    expect([...files].sort()).toEqual(
      [workspace.files.stylesheet, workspace.files.bundle, workspace.files.regularFont, workspace.files.italicFont, workspace.files.runtime].sort())
    expect(files).not.toContain(workspace.files.stray)
    const declared = descriptor.entries.filter(entry => entry.role !== "package")
    expect(bytes).toBe(declared.reduce((sum, entry) => sum + entry.bytes, 0))
  })

  it("gives the same digest wherever the same bytes are installed", async () => {
    const first = describeNow(workspace)
    const elsewhere = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "review-resources-moved-")))
    try {
      const moved = createWorkspace(elsewhere)
      await startContext(moved.source)
      expect(describeNow(moved)).toEqual(first)
    } finally {
      fs.rmSync(elsewhere, { recursive: true, force: true })
    }
  })

  it("changes its digest for every kind of declared resource and for membership", () => {
    const initial = describeNow(workspace).digest
    const changed = (mutate: () => void) => {
      const before = describeNow(workspace).digest
      mutate()
      const after = describeNow(workspace)
      expect(after.complete).toBe(true)
      expect(after.digest).not.toBe(before)
      return after
    }
    changed(() => fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}.added { color: red; }\n`))
    changed(() => fs.writeFileSync(workspace.files.bundle, 'const a = "line-through";\n'))
    changed(() => fs.writeFileSync(workspace.files.regularFont, Buffer.from("regular-font-v2")))
    changed(() => fs.writeFileSync(workspace.files.runtime, 'export const Chrome = () => <nav className="uppercase" />\n'))
    const added = changed(() => fs.writeFileSync(path.join(workspace.runtimeDir, "added.tsx"), "export const x = 1\n"))
    expect(added.namespaces[0].entries).toEqual(["added.tsx", "ui/chrome.tsx"])
    const removed = changed(() => fs.rmSync(workspace.files.runtime))
    expect(removed.namespaces[0].entries).toEqual(["added.tsx"])
    const absent = changed(() => fs.rmSync(workspace.files.bundle))
    expect(absent.entries.find(entry => entry.role === "asset")).toEqual({ role: "asset", name: "base.bundle.min.js", sha256: null, bytes: 0 })
    // Swapping the two fonts is a different document even though the set of
    // bytes is the same.
    fs.writeFileSync(workspace.files.regularFont, Buffer.from("font-a"))
    fs.writeFileSync(workspace.files.italicFont, Buffer.from("font-b"))
    changed(() => {
      fs.writeFileSync(workspace.files.regularFont, Buffer.from("font-b"))
      fs.writeFileSync(workspace.files.italicFont, Buffer.from("font-a"))
    })
    expect(describeNow(workspace).digest).not.toBe(initial)
    // A file nothing names is not a resource: the implicit scan is off.
    const before = describeNow(workspace).digest
    fs.writeFileSync(workspace.files.stray, "p-[1px]\n")
    fs.writeFileSync(path.join(workspace.webAssetsDir, "another.txt"), "m-[2px]\n")
    expect(describeNow(workspace).digest).toBe(before)
  })

  it("covers the package stylesheet closure, manifest included", async () => {
    linkInstalledPackage(root, "tailwindcss")
    const fixture = writeFixturePackage(root)
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@import "review-fixture-css";\n`)
    const source = { ...workspace.source, packageResolutionBase: root }
    await startContext(source)

    const descriptor = describeNow(workspace, source)
    expect(descriptor.gaps).toEqual([])
    expect(descriptor.entries.filter(entry => entry.role === "package").map(entry => entry.name)).toEqual([
      "review-fixture-css/dist/main.css",
      "review-fixture-css/dist/part.css",
      "review-fixture-css/package.json",
      "tailwindcss/index.css",
      "tailwindcss/package.json",
    ])

    fs.writeFileSync(fixture.part, ".fixture-part { color: #101112; }\n")
    const afterPart = describeNow(workspace, source)
    expect(afterPart.digest).not.toBe(descriptor.digest)
    fs.writeFileSync(fixture.manifest, JSON.stringify({ name: "review-fixture-css", version: "1.0.1", style: "dist/main.css" }))
    expect(describeNow(workspace, source).digest).not.toBe(afterPart.digest)
  })

  it.each([
    ["a JavaScript plugin", '@plugin "./plugin.js";\n', /loads JavaScript/],
    ["a JavaScript config", '@config "./tailwind.config.js";\n', /loads JavaScript/],
    ["a package that is not installed", '@import "review-not-installed";\n', /is not installed/],
    ["an import outside the web assets directory", '@import "./beside-the-module.css";\n', /does not resolve to a regular file/],
  ])("has no digest for %s", (_name, css, gap) => {
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}${css}`)
    const descriptor = describeNow(workspace)

    expect(descriptor.complete).toBe(false)
    expect(descriptor.digest).toBeNull()
    expect(descriptor.gaps.join("\n")).toMatch(gap)
  })

  it("has no digest when the budget is too small or a member cannot be declared", () => {
    const small = readStoryboardReviewDescriptor(workspace.source, { maxFiles: 3, maxBytes: BUDGET.maxBytes }, contextOf(workspace.source))
    expect(small.digest).toBeNull()
    expect(small.gaps.join("\n")).toMatch(/read budget of 3 files/)
    const tiny = readStoryboardReviewDescriptor(workspace.source, { maxFiles: BUDGET.maxFiles, maxBytes: 16 }, contextOf(workspace.source))
    expect(tiny.digest).toBeNull()

    fs.symlinkSync(workspace.files.stray, path.join(workspace.runtimeDir, "linked.txt"))
    const linked = describeNow(workspace)
    expect(linked.digest).toBeNull()
    expect(linked.gaps.join("\n")).toMatch(/linked\.txt is a link or special file/)
  })

  it("treats a budget above the ceiling as the ceiling and rejects a malformed one", () => {
    expect(readStoryboardReviewDescriptor(workspace.source, { maxFiles: 10 ** 9, maxBytes: 10 ** 15 }, contextOf(workspace.source)).complete).toBe(true)
    expect(() => readStoryboardReviewDescriptor(workspace.source, { maxFiles: 0, maxBytes: 1 }, contextOf(workspace.source))).toThrow()
  })

})

describe("source-scoped review builds", () => {
  it.each([false, true])("fails closed when a source spans a standard root (negated=%s)", negated => {
    fs.writeFileSync(workspace.files.stylesheet, `${ENTRY}@source ${negated ? "not " : ""}"${root}/apps/**/*.tsx";`)
    const descriptor = describeNow(workspace)
    expect(descriptor.complete).toBe(false)
    expect(descriptor.gaps.join(" ")).toContain("spans a standard resource root")
  })

  it("bounds traversal of empty directories as well as file reads", () => {
    fs.writeFileSync(workspace.files.stylesheet, ".proof { color: red; }")
    for (let i = 0; i < 101; i++) fs.mkdirSync(path.join(workspace.runtimeDir, `empty-${i}`))
    const descriptor = readStoryboardReviewDescriptor(workspace.source, { maxFiles: 100, maxBytes: BUDGET.maxBytes }, contextOf(workspace.source))
    expect(descriptor.complete).toBe(false)
    expect(descriptor.gaps.join(" ")).toMatch(/directory.*budget/)
  })

})
describe("shipped web assets", () => {
  const source = defaultReviewResourceSource(REAL_WEB_ASSETS_DIR)
  beforeAll(async () => { await startContext(source) })
  const runtimeDir = source.runtimeSourceDir

  it("are described completely with one bounded read per declared file", () => {
    const { result: descriptor, files, bytes } = readsDuring([REAL_WEB_ASSETS_DIR, runtimeDir], () => readStoryboardReviewDescriptor(source, BUDGET, contextOf(source)))

    expect(descriptor.gaps).toEqual([])
    expect(descriptor.complete).toBe(true)
    expect(compiler.runs).toBe(0)
    const present = descriptor.entries.filter(entry => entry.role !== "package" && entry.sha256 !== null)
    expect(new Set(files).size).toBe(files.length)
    expect(files.length).toBe(present.length)
    expect(bytes).toBe(present.reduce((sum, entry) => sum + entry.bytes, 0))
    expect(files.length).toBeLessThan(BUDGET.maxFiles)
    // Only the entry stylesheet, bundle, optional source map and two fonts are read
    // from the web assets directory: no translations, sounds, icons or symbols.
    const fromAssets = files.filter(file => file.startsWith(`${REAL_WEB_ASSETS_DIR}${path.sep}`)).map(file => path.relative(REAL_WEB_ASSETS_DIR, file))
    expect(fromAssets.every(name => ["tailwind_css.css", "base.bundle.min.js", "base.bundle.min.js.map", path.join("fonts", "Merriweather-VariableFont.woff2"),
      path.join("fonts", "Merriweather-Italic-VariableFont.woff2")].includes(name))).toBe(true)
    expect(descriptor.entries.filter(entry => entry.role === "package").map(entry => entry.name)).toEqual([
      "tailwindcss/index.css", "tailwindcss/package.json", "tw-animate-css/dist/tw-animate.css", "tw-animate-css/package.json",
    ])
    expect(descriptor.namespaces.map(namespace => namespace.name)).toEqual(["runtime-source"])
  })

})
