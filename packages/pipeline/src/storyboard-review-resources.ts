/**
 * Source-scoped resources for Storyboard visual review
 * (`storyboard-review-explicit-sources-v2`).
 *
 * Two readers share one declaration of what a review is compiled from:
 *
 *  - `readStoryboardReviewDescriptor` is synchronous. It reads each declared
 *    file once within a budget, hashes it and lets the bytes go. It runs no
 *    compiler and no browser, writes nothing and returns evidence only.
 *  - `prepareStoryboardReviewResources` reads the same declaration but keeps
 *    the bytes. Its descriptor is computed from the bytes it holds; the
 *    caller's expected descriptor is only compared against it. It then
 *    compiles from private copies of those bytes, and the compiler's own
 *    report of what it read has to stay inside them.
 *
 * The declaration is literal, not discovered by a compiler: the entry
 * stylesheet, the stylesheets it imports (package manifests included), the
 * runtime source tree, the base bundle and source map, the two inlined fonts and whatever
 * the stylesheet names with `@source`. Tailwind's implicit scan of the base
 * directory is switched off for these builds (`source(none)`), so nothing
 * outside the declaration can contribute a class. What cannot be declared
 * exactly — an import form this module does not resolve the way the compiler
 * does — is a gap: the descriptor has no digest, and nothing is prepared or
 * reused. There is no fallback to reading the live directory.
 *
 * Both readers take the process's `ReviewApplicationContext`
 * (`review-application-context.ts`) explicitly. It was created for one review
 * source and classified that source's stylesheet once, at startup; neither
 * reader classifies or compiles to observe. Application code the stylesheet
 * names (`@plugin`, `@config`) is not a held resource: under a context that
 * classified the stylesheet as custom it is run from where it is installed,
 * and under any other context it is a gap. Whether reviews made this way may
 * be reused is the descriptor's `reviewReuse`, which is independent of
 * `complete` and `digest`: those still mean only that every required byte was
 * captured and is consistent.
 *
 * The legacy preview path (`buildPreviewTailwindCss`) is not touched by any
 * of this and keeps scanning the web assets directory.
 */
import fs from "node:fs"
import path from "node:path"
import {
  REVIEW_READ_BUDGET_CEILING,
  STORYBOARD_REVIEW_SCOPE_DEFINITION,
  ReviewDescriptor,
  ReviewReadBudget,
  ReviewResourceSource,
  SCREENSHOT_RESOURCE_EVIDENCE_DEFINITION,
  ScreenshotResourceEvidence,
  type AppConfig,
} from "@adt/types"
import {
  appendTypographyCss,
  previewSourceDirectives,
} from "./tailwind.js"
import {
  ScreenshotResourcesNotFrozenError,
  buildInlineFontCss,
  registerScreenshotReviewResources,
  type ScreenshotReviewResources,
} from "./screenshot-resources.js"

import { deepFreeze, projectReviewDescriptor } from "./review-resource-facts.js"
import { boundApplication, normalizeBudget, ReviewResourceCollection, itemKey, isInside, realpathOrNull, type Rewrite, type SnapshotLayout } from "./review-resource-collection.js"
export { createReviewApplicationContext, defaultReviewResourceSource } from "./review-resource-collection.js"
export { projectReviewDescriptor, scanStylesheetDirectives, type ReviewResourceFacts } from "./review-resource-facts.js"

import {
  ReviewApplicationContextError,
  boundReviewSource,
  type ReviewApplicationContext,
  type ReviewApplicationInternals,
} from "./review-application-context.js"

export interface PreparedReviewResources {
  /** Computed from the bytes the handle holds, never copied from a caller. */
  readonly descriptor: ReviewDescriptor
  /** Builds from those bytes only. It has no live fallback. */
  readonly resources: ScreenshotReviewResources
}

export type ReviewResourcesUnavailableReason =
  /** The caller's expected descriptor carries no digest. */
  | "expected-incomplete"
  /** The declared resources cannot all be read or resolved exactly. */
  | "incomplete"
  /** The bytes read differ from the descriptor they were to be checked against. */
  | "changed"
  /** A build from the held copies read something else, or did not compile. */
  | "uncertified"
  /** Review is enabled and nothing was prepared. */
  | "missing"
  /** The prepared handle was released or is not one this module made. */
  | "released"

/**
 * Review resources cannot be used for what was asked. `changed`, `missing` and `released`
 * are answered by preparing again; the others need the cause in `gaps` fixed.
 */
export class ReviewResourcesUnavailableError extends Error {
  readonly code = "REVIEW_RESOURCES_UNAVAILABLE"
  constructor(
    readonly reason: ReviewResourcesUnavailableReason,
    detail: string,
    readonly gaps: readonly string[] = [],
  ) {
    super(`Storyboard review resources are unavailable (${reason}): ${detail}`)
    this.name = "ReviewResourcesUnavailableError"
  }

  get reprepare(): boolean {
    return this.reason === "changed" || this.reason === "missing" || this.reason === "released"
  }
}

function applyRewrites(css: string, rewrites: readonly Rewrite[], layout: SnapshotLayout): string {
  let out = css
  for (const rewrite of [...rewrites].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, rewrite.start) + rewrite.text(layout) + out.slice(rewrite.end)
  }
  return out
}

/* -------------------------------------------------------------- describe */

/**
 * Evidence of the review resources as they are now. Synchronous and bounded:
 * each declared file is read once and hashed, and the bytes are not kept. No
 * compiler, browser or provider runs, nothing is written, and no directory is
 * listed except the runtime source tree and directories the stylesheet itself
 * names with `@source`.
 *
 * A budget above `REVIEW_READ_BUDGET_CEILING` is treated as the ceiling.
 *
 * `applicationContext` is the process's context and has to be the one created
 * for `source`; anything else throws `ReviewApplicationContextError`. The
 * stylesheet is not classified here: the descriptor carries the context's
 * reuse capability as `reviewReuse`.
 */
export function readStoryboardReviewDescriptor(
  source: ReviewResourceSource,
  budget: ReviewReadBudget,
  applicationContext: ReviewApplicationContext,
): ReviewDescriptor {
  const bound = boundReviewSource(applicationContext, source)
  const collection = new ReviewResourceCollection(bound.source, normalizeBudget(budget), false, boundApplication(bound))
  const descriptor = projectReviewDescriptor(collection.facts())
  descriptorContexts.set(descriptor, applicationContext)
  return descriptor
}

/** The context each descriptor of this process was read under, by object
 * identity. Serialized/projected evidence is not authority to prepare or validate. */
const descriptorContexts = new WeakMap<object, ReviewApplicationContext>()

/** What only an implicit scan of the base directory can find. An empty base
 * directory would prove nothing: the compiler does not report scanning it. */
const IMPLICIT_SCAN_CANARY_FILE = "implicit-scan-canary.html"
const IMPLICIT_SCAN_CANARY_VALUE = "13371337px"
const IMPLICIT_SCAN_CANARY = Buffer.from(`<i class="p-[${IMPLICIT_SCAN_CANARY_VALUE}]"></i>\n`)

/** Content the certifying build compiles. Fixed text, not book content. */
const PROBE_HTML = '<div class="flex md:hidden p-4 text-red-500 adt-review-probe"></div>'

const liveSnapshots = new Set<string>()
let cleanupRegistered = false

function createSnapshotLayout(contentStagingDir: string): SnapshotLayout {
  // Explicit @source/import paths may contain book-owned data. Keep all held
  // copies beside the caller's book-local content staging, never in global tmp.
  const parent = path.dirname(contentStagingDir)
  fs.mkdirSync(parent, { recursive: true })
  const root = fs.realpathSync(fs.mkdtempSync(path.join(parent, "adt-review-resources-")))
  liveSnapshots.add(root)
  if (!cleanupRegistered) {
    cleanupRegistered = true
    process.once("exit", () => {
      for (const dir of liveSnapshots) {
        try {
          fs.rmSync(dir, { recursive: true, force: true })
        } catch {
          // Best effort: the directory remains in book-local staging.
        }
      }
    })
  }
  return {
    root,
    cssDir: path.join(root, "css"),
    sheetsDir: path.join(root, "css", "sheets"),
    assetsDir: path.join(root, "assets"),
    externalDir: path.join(root, "external"),
    runtimeDir: path.join(root, "runtime-src"),
    baseDir: path.join(root, "base"),
  }
}

interface FrozenCopy {
  path: string
  data: Buffer
  /** A stylesheet of the import closure: the compiler has to read it. */
  stylesheet: boolean
}

/** Everything a prepared handle holds. Private to this module. */
class HeldReviewResources {
  readonly layout: SnapshotLayout
  readonly copies: FrozenCopy[] = []
  readonly entryCss: string
  readonly bundlePath: string
  readonly bundleMapPath: string
  readonly scansContent: boolean
  readonly requiredSources: string[]
  /** Application code the stylesheet names, where it really is. Not held. */
  readonly applicationCode: ReadonlySet<string>
  /** Live roots of application-declared sources this handle holds copies of. */
  readonly replacedSourceDirs: ReadonlySet<string>
  released = false

  constructor(
    collection: ReviewResourceCollection,
    readonly contentStagingDir: string,
    private readonly application: ReviewApplicationInternals,
  ) {
    this.applicationCode = new Set([...collection.applicationCode].map(file => {
      try {
        return realpathOrNull(file) ?? file
      } catch {
        return file
      }
    }))
    this.replacedSourceDirs = new Set([...collection.replacedSourceTargets].map(location => {
      try {
        return realpathOrNull(location) ?? location
      } catch {
        return location
      }
    }))
    this.layout = createSnapshotLayout(contentStagingDir)
    const layout = this.layout
    this.scansContent = collection.scansContent
    this.requiredSources = collection.requiredSources.map(source => source(layout))
    this.bundleMapPath = path.join(layout.assetsDir, ...(collection.bundleMapName ?? "base.bundle.min.js.map").split("/"))
    this.entryCss = applyRewrites(collection.entryCss, collection.entryRewrites, layout)
    this.bundlePath = path.join(layout.assetsDir, ...(collection.bundleName ?? "base.bundle.min.js").split("/"))
    try {
      for (const [key, item] of collection.items) {
        if (!item.data || key === collection.entryKey) continue
        const parts = item.name.split("/")
        if (parts.some(part => !part || part === "." || part === "..")) {
          throw new ReviewResourcesUnavailableError("incomplete", `resource name ${item.name} cannot be laid out`)
        }
        switch (item.role) {
          case "package":
            this.copies.push({
              path: path.join(layout.cssDir, "node_modules", ...parts),
              data: item.name.endsWith("/package.json") ? item.data :
                Buffer.from(applyRewrites(item.data.toString("utf8"), collection.sheetRewrites.get(key) ?? [], layout)),
              stylesheet: !item.name.endsWith("/package.json"),
            })
            break
          case "stylesheet":
            this.copies.push({
              path: path.join(layout.sheetsDir, ...parts),
              data: Buffer.from(applyRewrites(item.data.toString("utf8"), collection.sheetRewrites.get(key) ?? [], layout)),
              stylesheet: true,
            })
            break
          case "asset":
            this.copies.push({ path: path.join(item.external ? layout.externalDir : layout.assetsDir, ...parts), data: item.data, stylesheet: false })
            break
          case "runtime-source":
            this.copies.push({ path: path.join(layout.runtimeDir, ...parts), data: item.data, stylesheet: false })
            break
          default:
            // Fonts are inlined from memory.
            break
        }
      }
    } catch (error) {
      cleanupAfterFailure(this)
      throw error
    }
  }

  release(): void {
    if (this.released) return
    this.released = true
    this.copies.length = 0
    try {
      fs.rmSync(this.layout.root, { recursive: true, force: true })
      liveSnapshots.delete(this.layout.root)
    } catch (error) {
      // Scanner handles may still be open on Windows. Keep the root in the
      // exit cleanup set; the handle remains unusable even if cleanup waits.
      if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
    }
  }

  /**
   * Make the private directory hold exactly the held copies again. The held
   * bytes are the authority: a file that was changed, added or removed there
   * since the last build is put back, so a build never compiles anything else.
   */
  #restore(): Set<string> {
    const layout = this.layout
    const ensureDirectory = (dir: string): void => {
      if (dir !== layout.root && !isInside(layout.root, dir)) throw new Error("snapshot directory escaped its root")
      if (dir !== layout.root) ensureDirectory(path.dirname(dir))
      try {
        const stat = fs.lstatSync(dir)
        if (stat.isDirectory()) return
        fs.rmSync(dir, { recursive: true, force: true })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      }
      fs.mkdirSync(dir)
    }
    for (const dir of [layout.cssDir, layout.sheetsDir, layout.assetsDir, layout.externalDir, layout.runtimeDir, layout.baseDir]) {
      ensureDirectory(dir)
    }
    const paths = new Set<string>()
    const canary = path.join(layout.baseDir, IMPLICIT_SCAN_CANARY_FILE)
    for (const copy of [...this.copies, { path: canary, data: IMPLICIT_SCAN_CANARY }]) {
      paths.add(copy.path)
      ensureDirectory(path.dirname(copy.path))
      let current: Buffer | null = null
      try {
        const stat = fs.lstatSync(copy.path)
        if (stat.isFile() && stat.nlink === 1) current = fs.readFileSync(copy.path)
        else fs.rmSync(copy.path, { recursive: true, force: true })
      } catch {
        // Missing: written below.
      }
      if (current?.equals(copy.data)) continue
      ensureDirectory(path.dirname(copy.path))
      fs.rmSync(copy.path, { force: true })
      fs.writeFileSync(copy.path, copy.data)
    }
    const prune = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) prune(full)
        else if (!paths.has(full)) fs.rmSync(full, { force: true })
      }
    }
    prune(layout.root)
    // The canary is there to be left alone, not to be read.
    paths.delete(canary)
    return paths
  }

  /** Compile `content` from the held copies and report every way the
   * compiler's reads left them. */
  compile(content: string): Promise<{ css: string; problems: string[] }> {
    // One build at a time. The compiler keeps mutable state per input location
    // and all builds of a handle share one location, so two pages compiled
    // together could otherwise see each other's state. A location per build
    // would avoid that too, but each would stay in the compiler's cache.
    const run = this.#queue.then(() => this.#compileNow(content)).catch(error => {
      if (this.released) throw new ScreenshotResourcesNotFrozenError("the prepared review resources were released")
      throw error
    })
    this.#queue = run.then(() => undefined, () => undefined)
    return run
  }

  #queue: Promise<void> = Promise.resolve()

  async #compileNow(content: string): Promise<{ css: string; problems: string[] }> {
    if (this.released) throw new ScreenshotResourcesNotFrozenError("the prepared review resources were released")
    const layout = this.layout
    const copies = this.#restore()
    // Page content is book data: staged inside the caller's directory only.
    fs.mkdirSync(this.contentStagingDir, { recursive: true })
    const stageDir = fs.realpathSync(fs.mkdtempSync(path.join(this.contentStagingDir, "screenshot-content-")))
    const staged = path.join(stageDir, "preview-content.html")
    // The input is virtual: no file is ever at this location (anything put
    // there was just removed), which is what makes the compiler start every
    // build from nothing instead of from what an earlier build left.
    const from = path.join(layout.cssDir, "_review_input.css")
    try {
      fs.writeFileSync(staged, content)
      const directives = previewSourceDirectives(staged, layout.runtimeDir, this.bundlePath, this.bundleMapPath)
      // The context's compiler capability. Whatever application code it may
      // run, its inputs here are the held copies and the staged page only.
      const result = await this.application.compile(`${directives}\n${this.entryCss}`, { from, base: layout.baseDir, heldSourceRoots: [layout.root, stageDir] })
      const problems: string[] = []
      const real = (file: string): string => {
        try {
          return realpathOrNull(file) ?? file
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code
          if (!code) throw error
          problems.push(`resource path ${path.basename(file)} could not be inspected (${code})`)
          return file
        }
      }
      const read = new Set(result.dependencies.map(real))
      if (this.scansContent && !read.has(staged)) problems.push("the staged page content was not read")
      for (const copy of this.copies) {
        if (copy.stylesheet && !read.has(copy.path)) problems.push(`declared stylesheet ${path.basename(copy.path)} was not read`)
      }
      const inBase = (location: string) => location === layout.baseDir || isInside(layout.baseDir, location)
      const scannedDirs = result.dirDependencies.map(real)
      if (this.scansContent) {
        for (const source of this.requiredSources) {
          if (!read.has(source) && !scannedDirs.includes(source)) {
            problems.push(`declared scan source ${path.basename(source)} was not reported`)
          }
        }
      }
      if ([...read].some(inBase) || scannedDirs.some(inBase) || result.css.includes(IMPLICIT_SCAN_CANARY_VALUE)) {
        problems.push("the implicit base-directory scan was not switched off")
      }
      for (const file of read) {
        if (file === staged || copies.has(file) || inBase(file)) continue
        // Application code the stylesheet names is declared, and is the only
        // file outside the held copies a build may report. Any other file the
        // compiler reports reading is refused. What application code reads
        // without the compiler reporting it is not seen here.
        if (this.applicationCode.has(file)) continue
        // A source named for something absent (no base bundle, no runtime
        // sources) still points at its place in the private directory.
        if (!fs.existsSync(file) && isInside(layout.root, file)) continue
        problems.push(`read ${path.basename(file)}, which is not a declared resource`)
      }
      for (const dir of scannedDirs) {
        if (inBase(dir)) continue
        // An application-declared source is excluded by the held stylesheet,
        // which names its copy instead. The compiler still lists the excluded
        // location as a glob root. Listing is all that is let through: a file
        // it actually read from there is reported above and refused.
        if ([...this.replacedSourceDirs].some(replaced => dir === replaced || isInside(replaced, dir))) continue
        if (!(dir === layout.root || isInside(layout.root, dir) || dir === stageDir || isInside(stageDir, dir))) {
          problems.push(`scanned ${path.basename(dir)}, which is not a declared resource`)
        }
      }
      return { css: result.css, problems }
    } finally {
      fs.rmSync(stageDir, { recursive: true, force: true })
    }
  }
}

/** Keep the original typed/abort failure when best-effort cleanup also fails.
 * release() already retains failed removals in the exit cleanup set. Public
 * explicit release still reports unexpected filesystem errors. */
function cleanupAfterFailure(resources: HeldReviewResources): void {
  try {
    resources.release()
  } catch {
    // The original operation failure takes precedence over cleanup failure.
  }
}

const summarize = (items: readonly string[]): string =>
  items.length > 3 ? `${items.slice(0, 3).join("; ")}; and ${items.length - 3} more` : items.join("; ")

/** Digest each handle of this module was certified with, by object identity. */
const certifiedDigests = new WeakMap<object, string>()
/** The exact context each handle was prepared under. */
const handleContexts = new WeakMap<object, ReviewApplicationContext>()
const handleDescriptors = new WeakMap<object, ReviewDescriptor>()
const heldByHandle = new WeakMap<object, HeldReviewResources>()

class SourceScopedReviewResources implements ScreenshotReviewResources {
  readonly kind = "screenshot-review-resources" as const
  readonly sourceScope = STORYBOARD_REVIEW_SCOPE_DEFINITION
  readonly #held: HeldReviewResources
  readonly #fonts: { regular: Buffer | null; italic: Buffer | null }
  #fontCss: string | undefined

  constructor(
    readonly webAssetsDir: string,
    readonly evidence: ScreenshotResourceEvidence,
    held: HeldReviewResources,
    fonts: { regular: Buffer | null; italic: Buffer | null },
  ) {
    this.#held = held
    this.#fonts = fonts
    Object.freeze(this)
  }

  get frozen(): boolean {
    return !this.#held.released
  }

  assertFrozen(): void {
    if (!this.frozen) throw new ScreenshotResourcesNotFrozenError("the prepared review resources were released")
  }

  async buildTailwindCss(contentHtml: string, typographyCss?: string): Promise<string> {
    this.assertFrozen()
    // Scan exactly the caller's held HTML and the declared held resources.
    const build = await this.#held.compile(contentHtml)
    this.assertFrozen()
    if (build.problems.length > 0) {
      throw new ScreenshotResourcesNotFrozenError(`the build ${summarize(build.problems)}`, build.problems)
    }
    return appendTypographyCss(build.css, typographyCss)
  }

  fontCss(): string {
    this.assertFrozen()
    return this.#fontCss ??= buildInlineFontCss(this.#fonts)
  }
}

/**
 * Capture the declared review resources and certify a build from them.
 *
 * Order matters and is fixed: the bytes are read first; the descriptor is
 * computed from the bytes held; `expected` is compared with it; only then is
 * anything compiled, and only from private copies of the held bytes. The live
 * files are not read again after the capture, so a change made while this
 * runs cannot enter the handle, and one made before the capture shows as
 * `changed` instead of being accepted under the caller's expectation.
 *
 * Known capture/certification failures throw `ReviewResourcesUnavailableError`;
 * cancellation and staging filesystem failures may propagate their original
 * errors. No handle is ever returned uncertified. Runs no provider call.
 * Page content of later builds is staged
 * only under `contentStagingDir`, which belongs inside the book's directory.
 * Release the result with `releasePreparedReviewResources` when the run ends.
 */
export async function prepareStoryboardReviewResources(
  source: ReviewResourceSource,
  expected: ReviewDescriptor,
  options: { contentStagingDir: string; applicationContext: ReviewApplicationContext; signal?: AbortSignal },
): Promise<PreparedReviewResources> {
  options.signal?.throwIfAborted()
  // The pairing is checked before anything is read. A wrong or missing
  // context is a caller error and says nothing about the resources.
  const bound = boundReviewSource(options.applicationContext, source)
  const expectedContext = descriptorContexts.get(expected)
  if (expectedContext !== options.applicationContext) {
    throw new ReviewApplicationContextError("foreign-context",
      "the expected descriptor was read under another review application context")
  }
  if (!expected.complete || expected.digest === null) {
    throw new ReviewResourcesUnavailableError("expected-incomplete",
      `the expected descriptor is incomplete (${summarize(expected.gaps)})`, expected.gaps)
  }
  const collection = new ReviewResourceCollection(bound.source, { ...REVIEW_READ_BUDGET_CEILING }, true, boundApplication(bound))
  const descriptor = projectReviewDescriptor(collection.heldFacts())
  if (!descriptor.complete || descriptor.digest === null) {
    throw new ReviewResourcesUnavailableError("incomplete", summarize(descriptor.gaps), descriptor.gaps)
  }
  if (descriptor.digest !== expected.digest) {
    throw new ReviewResourcesUnavailableError("changed",
      `the resources read differ from the expected descriptor (${summarize(describeDifference(expected, descriptor))})`)
  }

  // Resolve the existing prefix so aliases such as /tmp and symlinked book
  // roots compare in the same namespace even when .cache does not exist yet.
  const canonicalLocation = (location: string): string => {
    const missing: string[] = []
    let at = path.resolve(location)
    for (;;) {
      const real = realpathOrNull(at)
      if (real) return path.join(real, ...missing.reverse())
      const parent = path.dirname(at)
      if (parent === at) return path.resolve(location)
      missing.push(path.basename(at))
      at = parent
    }
  }
  const staging = canonicalLocation(options.contentStagingDir)
  const snapshotParent = path.dirname(staging)
  if ([...collection.sourceTrees, ...collection.sourceTargets].some(target => {
    const root = canonicalLocation(target)
    return [snapshotParent, staging].some(location => root === location || isInside(root, location))
  })) {
    throw new ReviewResourcesUnavailableError("incomplete", "book-local staging overlaps a declared source tree")
  }
  // Application code is run where it is installed. It may not be something
  // inside the book's staging area, where only held book inputs belong.
  if ([...collection.applicationCode].some(file => {
    const at = canonicalLocation(file)
    return [snapshotParent, staging].some(location => at === location || isInside(location, at))
  })) {
    throw new ReviewResourcesUnavailableError("incomplete", "the stylesheet names application code inside book-local staging")
  }
  const held = new HeldReviewResources(collection, staging, bound.internals)
  try {
    let probe: { css: string; problems: string[] }
    try {
      probe = await held.compile(PROBE_HTML)
    } catch (error) {
      throw new ReviewResourcesUnavailableError("uncertified",
        `the held resources do not compile: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (probe.problems.length > 0) {
      throw new ReviewResourcesUnavailableError("uncertified", `the build ${summarize(probe.problems)}`, probe.problems)
    }
    options.signal?.throwIfAborted()
  } catch (error) {
    cleanupAfterFailure(held)
    throw error
  }

  const font = (slot: string) => collection.items.get(itemKey("font", slot))?.data ?? null
  const handle = new SourceScopedReviewResources(
    collection.webAssetsDir,
    deepFreeze(ScreenshotResourceEvidence.parse({
      // Informational receipt for this declared-resource handle. Admission
      // uses the accompanying full descriptor, which includes namespaces.
      definition: SCREENSHOT_RESOURCE_EVIDENCE_DEFINITION,
      complete: true,
      digest: descriptor.digest,
      gaps: [],
      entries: descriptor.entries,
      toolchain: descriptor.toolchain,
    })),
    held,
    { regular: font("regular"), italic: font("italic") },
  )
  registerScreenshotReviewResources(handle)
  certifiedDigests.set(handle, descriptor.digest)
  heldByHandle.set(handle, held)
  descriptorContexts.set(descriptor, options.applicationContext)
  handleContexts.set(handle, options.applicationContext)
  handleDescriptors.set(handle, descriptor)
  return Object.freeze({ descriptor, resources: handle })
}

function describeDifference(expected: ReviewDescriptor, actual: ReviewDescriptor): string[] {
  const index = (descriptor: ReviewDescriptor) =>
    new Map(descriptor.entries.map(entry => [`${entry.role} ${entry.name}`, entry.sha256]))
  const before = index(expected)
  const after = index(actual)
  const differences: string[] = []
  for (const [name, hash] of after) {
    if (!before.has(name)) differences.push(`${name} was added`)
    else if (before.get(name) !== hash) differences.push(`${name} changed`)
  }
  for (const name of before.keys()) if (!after.has(name)) differences.push(`${name} was removed`)
  if (JSON.stringify(expected.toolchain) !== JSON.stringify(actual.toolchain)) differences.push("the compiler toolchain changed")
  if (differences.length === 0) differences.push("the descriptors were not computed the same way")
  return differences
}

/** Remove a prepared handle's private copies. Its builds throw afterwards. */
export function releasePreparedReviewResources(prepared: PreparedReviewResources | undefined): void {
  if (prepared) heldByHandle.get(prepared.resources)?.release()
}

/** Whether the configuration asks any Storyboard render for a visual review. */
export function storyboardReviewEnabled(config: AppConfig): boolean {
  if (config.storyboard_effort === "relaxed") return false
  return Object.values(config.render_strategies ?? {})
    .some(strategy => strategy.config?.visual_refinement?.enabled === true)
}

/**
 * The synchronous check made at a fresh admission: is what was prepared still
 * what a review would be compiled from now? `currentDescriptor` is the
 * caller's fresh bounded descriptor; this function reads nothing itself.
 *
 * Throws `ReviewResourcesUnavailableError` for resource failures or
 * `ReviewApplicationContextError` for invalid authority, and never repairs: a stale
 * preparation is prepared again by the caller, outside the writer.
 */
export function validatePreparedReviewResources(
  prepared: PreparedReviewResources | undefined,
  freshConfig: AppConfig,
  currentDescriptor: ReviewDescriptor | undefined,
): void {
  if (!prepared) {
    if (storyboardReviewEnabled(freshConfig)) {
      throw new ReviewResourcesUnavailableError("missing", "visual review is enabled and no review resources were prepared")
    }
    return
  }
  const certified = certifiedDigests.get(prepared.resources)
  if (certified === undefined || !prepared.resources.frozen) {
    throw new ReviewResourcesUnavailableError("released", "the prepared handle is not a live handle of this process")
  }
  // The handle's own digest is the authority; the descriptor beside it has to
  // be the one it was certified with.
  if (prepared.descriptor !== handleDescriptors.get(prepared.resources) || prepared.descriptor.digest !== certified) {
    throw new ReviewResourcesUnavailableError("changed", "the prepared descriptor is not the one the handle was certified with")
  }
  if (!currentDescriptor) {
    throw new ReviewResourcesUnavailableError("incomplete", "no current descriptor was supplied to validate against")
  }
  // The preparation is bound to the exact context it was made under. A
  // descriptor read under another one does not speak for it, equal or not.
  const currentContext = descriptorContexts.get(currentDescriptor)
  if (currentContext !== handleContexts.get(prepared.resources)) {
    throw new ReviewApplicationContextError("foreign-context",
      "the current descriptor was read under another review application context than the preparation")
  }
  if (!currentDescriptor.complete || currentDescriptor.digest === null) {
    throw new ReviewResourcesUnavailableError("incomplete",
      `the current descriptor is incomplete (${summarize(currentDescriptor.gaps)})`, currentDescriptor.gaps)
  }
  if (currentDescriptor.digest !== certified) {
    throw new ReviewResourcesUnavailableError("changed",
      `the review resources changed after they were prepared (${summarize(describeDifference(prepared.descriptor, currentDescriptor))})`)
  }
}
