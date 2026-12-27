import fs from "node:fs"
import path from "node:path"
import { REVIEW_READ_BUDGET_CEILING, ReviewDescriptor, ReviewReadBudget, ReviewResourceSource, STORYBOARD_REVIEW_SCOPE_DEFINITION, ReviewApplicationContextOptions, type ReviewApplicationIdentity, type ReviewReuseCapability, type ScreenshotResourceRole } from "@adt/types"
import { DEFAULT_TAILWIND_INPUT_CSS, previewPackageResolutionBase, previewRuntimeSourceDir, previewSourceDirectives, tailwindToolchainVersions, toPosix } from "./tailwind.js"
import { sha256, byText, projectReviewDescriptor, scanStylesheetDirectives, skipString, leadingQuoted, scanRootArgument, GLOB_SEGMENT, type ReviewResourceFacts, type Directive } from "./review-resource-facts.js"

import {
  ReviewApplicationContextError,
  observeReviewSource,
  isPinnedReviewLocation,
  classifyReviewStylesheets,
  canonicalReviewLocation,
  discoverReviewApplication,
  modulePathKey,
  registerReviewApplicationContext,
  sameWebAssetsDir,
  type ReviewApplicationContext,
  type ReviewApplicationDiscovery,
  type ReviewApplicationInternals,
  type ReviewApplicationSource,
} from "./review-application-context.js"

/** The review source the shipped application uses for a web assets directory. */
export function defaultReviewResourceSource(webAssetsDir: string): ReviewResourceSource {
  return {
    webAssetsDir,
    runtimeSourceDir: previewRuntimeSourceDir(webAssetsDir),
    baseBundlePath: path.join(webAssetsDir, "base.bundle.min.js"),
    baseBundleMapPath: path.join(webAssetsDir, "base.bundle.min.js.map"),
    entryCssPath: path.join(webAssetsDir, "tailwind_css.css"),
    inlineFontPaths: [
      path.join(webAssetsDir, "fonts", "Merriweather-VariableFont.woff2"),
      path.join(webAssetsDir, "fonts", "Merriweather-Italic-VariableFont.woff2"),
    ],
    packageResolutionBase: previewPackageResolutionBase(),
    scopeDefinition: STORYBOARD_REVIEW_SCOPE_DEFINITION,
  }
}

type SourceRoot = "asset" | "runtime-source"

export interface HeldResource {
  role: ScreenshotResourceRole
  name: string
  sha256: string | null
  bytes: number
  /** Kept only by a materializing collection; null when absent or not kept. */
  data: Buffer | null
  external?: boolean
}

export interface SnapshotLayout {
  root: string
  /** Import resolution starts here; `node_modules` holds package stylesheets. */
  cssDir: string
  /** Stylesheets the entry imports from the web assets directory. */
  sheetsDir: string
  assetsDir: string
  externalDir: string
  runtimeDir: string
  /**
   * Tailwind's base directory. No source names it, so with the implicit scan
   * off nothing in it is read. It holds one canary file: a build that reads
   * the canary, or emits its class, did scan implicitly and is rejected.
   */
  baseDir: string
}

/** A change made to a stylesheet's text when it is laid out for the compiler. */
export interface Rewrite {
  start: number
  end: number
  text(layout: SnapshotLayout): string
}

function applyRewrites(css: string, rewrites: readonly Rewrite[], layout: SnapshotLayout): string {
  let out = css
  for (const rewrite of [...rewrites].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, rewrite.start) + rewrite.text(layout) + out.slice(rewrite.end)
  }
  return out
}

const posixName = (relative: string): string => relative.split(path.sep).join("/")

export function isInside(root: string, file: string): boolean {
  const relative = path.relative(root, file)
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
}

export function realpathOrNull(file: string): string | null {
  try {
    return fs.realpathSync(file)
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return null
    throw error
  }
}

function statOrNull(file: string): fs.Stats | null {
  try {
    return fs.statSync(file)
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return null
    throw error
  }
}

export const itemKey = (role: ScreenshotResourceRole, name: string): string => `${role}\u0000${name}`

/**
 * How a collection treats the application side of the stylesheet.
 *
 *  - `classify` is the startup pass of a context being created: only the
 *    stylesheet closure is read, so its text can be classified. Nothing else
 *    is inventoried and no descriptor comes of it.
 *  - `bound` is every later pass, made under a context. `applicationCode` is
 *    that context's compiler capability, `discovery` and `applicationSources`
 *    are what its startup compile found, and `associationGaps` are locations
 *    of the source that could not be confirmed to be the context's.
 */
export type CollectionApplication =
  | { mode: "classify" }
  | {
    mode: "bound"
    applicationCode: boolean
    reviewReuse: ReviewReuseCapability
    identity: ReviewApplicationIdentity
    discovery: ReviewApplicationDiscovery
    applicationSources: readonly ReviewApplicationSource[]
    associationGaps: readonly string[]
  }

export const boundApplication = (bound: { internals: ReviewApplicationInternals; gaps: readonly string[] }): CollectionApplication => ({
  mode: "bound",
  applicationCode: bound.internals.applicationCode,
  reviewReuse: bound.internals.context.reuse,
  identity: bound.internals.identity,
  discovery: bound.internals.discovery,
  applicationSources: bound.internals.applicationSources,
  associationGaps: bound.gaps,
})

/** A pattern split where its first glob segment starts. */
function splitSourcePattern(absolute: string): { target: string; remainder: string[] } {
  const segments = absolute.split("/")
  const firstGlob = segments.findIndex(segment => GLOB_SEGMENT.test(segment))
  return {
    target: path.resolve((firstGlob < 0 ? segments : segments.slice(0, firstGlob)).join("/") || "/"),
    remainder: firstGlob < 0 ? [] : segments.slice(firstGlob),
  }
}

interface SheetContext {
  kind: "entry" | "asset-sheet" | "package"
  /** Directory relative imports and sources of this stylesheet resolve from. */
  baseDir: string
  package?: { name: string; root: string }
  rewrites: Rewrite[]
}

/**
 * One bounded pass over the declared resources. `retain` decides whether the
 * bytes are kept (materializing) or dropped once hashed (describing); nothing
 * else differs, so the two readers cannot disagree about what is declared.
 */
export class ReviewResourceCollection {
  readonly gaps: string[] = []
  readonly items = new Map<string, HeldResource>()
  readonly namespaces = new Map<string, Set<string>>()
  readonly sourceTrees = new Set<string>()
  readonly sourceTargets = new Set<string>()
  /** Application code the stylesheet names by location. It is executed where
   * it is, never copied, and is not part of the held resources. */
  readonly applicationCode = new Set<string>()
  /** `@source` patterns the stylesheets themselves write, absolutely. */
  readonly stylesheetSourcePatterns = new Map<string, number>()
  /** Live locations of application-declared sources that a held build is told
   * not to scan, because it scans the held copies instead. */
  readonly replacedSourceTargets = new Set<string>()
  /** Positive scanner registrations. A directory report does not imply every
   * member contributes: configured globs/exclusions and scanner rules still apply. */
  readonly requiredSources: Array<(layout: SnapshotLayout) => string> = []
  readonly sheetRewrites = new Map<string, Rewrite[]>()
  readonly toolchain: Record<string, string | null>
  entryRewrites: Rewrite[] = []
  entryCss = DEFAULT_TAILWIND_INPUT_CSS
  entryKey: string | null = null
  bundleName: string | null = null
  bundleMapName: string | null = null
  /** Some stylesheet of the closure emits utilities, so content is scanned. */
  scansContent = false
  readonly webAssetsDir: string

  readonly #resourceLocations = new Map<string, string | null>()
  readonly #manifests = new Map<string, Record<string, unknown>>()
  readonly #externalSources = new Map<string, string>()
  readonly #externalSheets = new Map<string, string>()
  #directories = 0
  #files = 0
  #bytes = 0
  #exhausted = false
  readonly #read = new Map<string, { sha256: string; bytes: number; data: Buffer | null }>()
  readonly #packages = new Map<string, string>()
  readonly #sheets = new Map<string, boolean | "open">()
  readonly #realAssets: string | null
  #realRuntime: string | null = null

  constructor(
    private readonly source: ReviewResourceSource,
    private readonly budget: ReviewReadBudget,
    private readonly retain: boolean,
    private readonly application: CollectionApplication,
  ) {
    this.webAssetsDir = path.resolve(source.webAssetsDir)
    this.toolchain = tailwindToolchainVersions()
    for (const [name, version] of Object.entries(this.toolchain)) {
      if (version === null) this.gaps.push(`compiler package version unknown: ${name}`)
    }
    if (typeof (globalThis as { __tw_resolve?: unknown }).__tw_resolve === "function") {
      this.gaps.push("a custom stylesheet resolver is installed, so imports cannot be resolved exactly")
    }
    if (application.mode === "bound") {
      this.gaps.push(...application.associationGaps)
      // What the application declares is known only from a startup compile
      // that succeeded. Without it nothing can be called complete, and the
      // compiler's own message is the diagnostic.
      if (application.discovery.error !== null) {
        if (application.discovery.sourceInspectionErrors?.length) {
          for (const code of application.discovery.sourceInspectionErrors) {
            this.gaps.push(`declared application source cannot be inspected (${code})`)
          }
        } else this.gaps.push("the application stylesheet did not compile at startup")
      }
    }
    this.#realAssets = null
    try {
      if (!isPinnedReviewLocation(source.packageResolutionBase)) {
        this.gaps.push("package resolution base changed or could not be inspected while its source was observed")
        return
      }
      this.#realAssets = realpathOrNull(this.webAssetsDir)
      if (this.#realAssets && this.#realAssets !== this.webAssetsDir) {
        this.gaps.push("web assets directory changed while its source was observed")
        return
      }
      if (!this.#realAssets || !statOrNull(this.#realAssets)?.isDirectory()) {
        this.#realAssets = null
        this.gaps.push("web assets directory is missing")
        return
      }
      this.#collect()
    } catch (error) {
      // Only missing paths establish absence. An unobservable path cannot
      // certify an empty namespace or an absent font/stylesheet.
      const code = (error as NodeJS.ErrnoException).code
      if (typeof code !== "string") throw error
      this.gaps.push(`resource path could not be inspected (${code})`)
    }
  }

  facts(): ReviewResourceFacts {
    if (this.application.mode !== "bound") throw new Error("a classifying collection describes nothing")
    return {
      entries: [...this.items.values()],
      namespaces: [...this.namespaces].map(([name, entries]) => ({ name, entries: [...entries] })),
      toolchain: this.toolchain,
      gaps: this.gaps,
      reviewReuse: this.application.reviewReuse,
      application: this.application.identity,
    }
  }

  /** Text of every stylesheet of the closure, the entry first. Only a
   * retaining collection has it. */
  stylesheetTexts(): string[] {
    const texts = [this.entryCss]
    for (const [key, item] of this.items) {
      if (key === this.entryKey || !item.data) continue
      if (item.role === "stylesheet" || (item.role === "package" && !item.name.endsWith("/package.json"))) {
        texts.push(item.data.toString("utf8"))
      }
    }
    return texts
  }

  /** Facts recomputed from the bytes held: what the descriptor of a
   * materialization is made of. Hashes taken while reading are not reused. */
  heldFacts(): ReviewResourceFacts {
    return {
      ...this.facts(),
      entries: [...this.items.values()].map(item => ({
        role: item.role,
        name: item.name,
        sha256: item.data ? sha256(item.data) : null,
        bytes: item.data ? item.data.length : 0,
      })),
    }
  }

  /* ------------------------------------------------------------ reading */

  /**
   * Read a resolved regular file once, within the budget. A file declared
   * under two names is still read once. `needText` is for a stylesheet or
   * manifest that has to be parsed; those are always the first to be read.
   */
  #readFile(real: string, label: string, needText: boolean): { sha256: string; bytes: number; data: Buffer | null } | null {
    const known = this.#read.get(real)
    if (known && (known.data || !needText)) return known
    if (this.#exhausted) return null
    const stat = statOrNull(real)
    if (!stat?.isFile()) return null
    if (!known && (this.#files + 1 > this.budget.maxFiles || this.#bytes + stat.size > this.budget.maxBytes)) {
      this.#exhausted = true
      this.gaps.push(`read budget of ${this.budget.maxFiles} files / ${this.budget.maxBytes} bytes reached before ${label}`)
      return null
    }
    let data: Buffer
    try {
      data = fs.readFileSync(real)
    } catch {
      return null
    }
    if (known) {
      // Asked for again only because its text is needed and was not kept. The
      // bytes must still be the ones already declared.
      if (sha256(data) !== known.sha256) {
        this.gaps.push(`${label} changed while it was being read`)
        return null
      }
      return { ...known, data }
    }
    if (this.#bytes + data.length > this.budget.maxBytes) {
      this.#exhausted = true
      this.gaps.push(`read byte budget exceeded while reading ${label}`)
      return null
    }
    this.#files += 1
    this.#bytes += data.length
    const entry = { sha256: sha256(data), bytes: data.length, data: this.retain ? data : null }
    this.#read.set(real, entry)
    return { ...entry, data }
  }

  /** Declare a resource. `real` is null for one that is absent. Returns the
   * bytes for a caller that parses them; they are not otherwise kept. */
  #declare(role: ScreenshotResourceRole, name: string, real: string | null, label = name, needText = false, external = false): Buffer | null {
    const key = itemKey(role, name)
    const existing = this.items.get(key)
    if (existing) {
      if (this.#resourceLocations.get(key) !== real) this.gaps.push(`resource name collision: ${role}/${name}`)
      return existing.data
    }
    this.#resourceLocations.set(key, real)
    const read = real ? this.#readFile(real, label, needText) : null
    if (real && !read && !this.#exhausted) this.gaps.push(`${label} could not be read`)
    this.items.set(key, {
      role,
      name,
      sha256: read?.sha256 ?? null,
      bytes: read?.bytes ?? 0,
      data: this.retain ? read?.data ?? null : null,
      external,
    })
    return read?.data ?? null
  }

  /** A named file that has to live inside the web assets directory. */
  #assetFile(file: string, label: string): { name: string; real: string | null } | null {
    const resolved = path.resolve(file)
    if (!isInside(this.webAssetsDir, resolved)) {
      this.gaps.push(`${label} is outside the web assets directory`)
      return null
    }
    const name = posixName(path.relative(this.webAssetsDir, resolved))
    const real = realpathOrNull(resolved)
    if (real && real !== resolved) {
      this.gaps.push(`${label} changed while its source was observed`)
      return null
    }
    if (real && !isInside(this.#realAssets!, real)) {
      this.gaps.push(`${label} resolves outside the web assets directory`)
      return null
    }
    // #readFile checks regular-file status and size immediately before reading.
    return { name, real }
  }

  /** Every regular file under `dir`, as a namespace whose membership is part
   * of the evidence. Links and special files are not followed: they are gaps. */
  #declareTree(namespace: string, role: SourceRoot, realRoot: string, dir: string, prefix = "", external = false): void {
    this.sourceTrees.add(dir)
    const members = this.namespaces.get(namespace) ?? new Set<string>()
    this.namespaces.set(namespace, members)
    const walk = (current: string) => {
      if (this.#exhausted) return
      if (++this.#directories > this.budget.maxFiles) {
        this.#exhausted = true
        this.gaps.push(`directory budget of ${this.budget.maxFiles} reached in ${namespace}`)
        return
      }
      let entries: fs.Dirent[]
      try {
        entries = fs.readdirSync(current, { withFileTypes: true })
      } catch {
        this.gaps.push(`${namespace}: a directory could not be listed`)
        return
      }
      if (entries.length > this.budget.maxFiles) {
        this.#exhausted = true
        this.gaps.push(`directory entry budget of ${this.budget.maxFiles} reached in ${namespace}`)
        return
      }
      for (const entry of entries.sort((a, b) => byText(a.name, b.name))) {
        if (this.#exhausted) return
        const full = path.join(current, entry.name)
        if (/^(adt-review-resources-|screenshot-content-)/.test(entry.name)) {
          this.gaps.push(`${namespace}: generated review staging overlaps a declared source`)
          continue
        }
        const name = prefix + posixName(path.relative(realRoot, full))
        if (entry.isDirectory()) walk(full)
        else if (entry.isFile()) {
          members.add(name)
          this.#declare(role, name, full, `${namespace}/${name}`, false, external)
        } else {
          this.gaps.push(`${namespace}: ${name} is a link or special file, which cannot be declared`)
        }
      }
    }
    walk(dir)
  }

  /* ------------------------------------------------------------ closure */

  #collect(): void {
    const realAssets = this.#realAssets!
    if (this.application.mode === "bound") {
      for (const source of this.application.applicationSources) this.#queueApplicationSource(source)
    }
    const entry = this.#assetFile(this.source.entryCssPath, "entry stylesheet")
    if (entry) {
      this.entryKey = itemKey("stylesheet", entry.name)
      const data = this.#declare("stylesheet", entry.name, entry.real, "entry stylesheet", true)
      if (data) this.entryCss = data.toString("utf8")
      else if (entry.real) return
      if (entry.real) this.#sheets.set(entry.real, "open")
      this.scansContent = this.#processSheet(this.entryCss, {
        kind: "entry",
        baseDir: path.resolve(this.source.packageResolutionBase),
        rewrites: this.entryRewrites,
      })
      if (entry.real) this.#sheets.set(entry.real, this.scansContent)
    }
    if (this.application.mode === "classify") {
      // Classification needs the stylesheet closure and nothing else: the
      // bundle, fonts, runtime tree and scan sources are inventoried by the
      // readers, once each, and not here as well.
      this.#pendingSources.length = 0
      return
    }

    const bundle = this.#assetFile(this.source.baseBundlePath, "base bundle")
    if (bundle) {
      this.bundleName = bundle.name
      this.#declare("asset", bundle.name, bundle.real, "base bundle")
      if (bundle.real) this.requiredSources.push(layout => path.join(layout.assetsDir, bundle.name))
    }

    const bundleMap = this.#assetFile(this.source.baseBundleMapPath, "base bundle source map")
    if (bundleMap) {
      this.bundleMapName = bundleMap.name
      this.#declare("asset", bundleMap.name, bundleMap.real, "base bundle source map")
      if (bundleMap.real) this.requiredSources.push(layout => path.join(layout.assetsDir, bundleMap.name))
    }

    const slots = ["regular", "italic"] as const
    if (this.source.inlineFontPaths.length > slots.length) {
      this.gaps.push(`the screenshot document inlines ${slots.length} fonts, but ${this.source.inlineFontPaths.length} were named`)
    }
    slots.forEach((slot, index) => {
      const file = this.source.inlineFontPaths[index]
      const font = file === undefined ? { real: null } : this.#assetFile(file, `${slot} font`)
      // The slot is the name: swapping the two files is a different document.
      if (font) this.#declare("font", slot, font.real, `${slot} font`)
    })

    const runtimeDir = path.resolve(this.source.runtimeSourceDir)
    this.sourceTargets.add(runtimeDir)
    const realRuntime = realpathOrNull(runtimeDir)
    if (realRuntime && realRuntime !== runtimeDir) {
      this.gaps.push("runtime source directory changed while its source was observed")
    } else if (realRuntime && !statOrNull(realRuntime)?.isDirectory()) {
      this.gaps.push("runtime source location is not a directory")
    } else if (realRuntime && (realRuntime === realAssets || isInside(realAssets, realRuntime) || isInside(realRuntime, realAssets))) {
      this.gaps.push("runtime source directory overlaps the web assets directory")
    } else {
      this.#realRuntime = realRuntime
      // An absent tree is an empty namespace: a file appearing later shows.
      if (realRuntime) {
        this.#declareTree("runtime-source", "runtime-source", realRuntime, realRuntime)
        this.requiredSources.push(layout => layout.runtimeDir)
      }
      else this.namespaces.set("runtime-source", new Set())
    }
    // Explicit sources are declared last: they may name the runtime tree.
    // Coalesce external include/exclude bases before copying anything. A
    // broader negation must share the same layout as each nested inclusion.
    const externalTargets = this.#pendingSources.map(pending => realpathOrNull(pending.target) ?? pending.target)
      .filter(target => ![realAssets, this.#realRuntime].some(root => root && (root === target || isInside(root, target))))
    const bases: string[] = []
    for (const target of [...externalTargets].sort((a, b) => a.split(path.sep).length - b.split(path.sep).length || byText(a, b))) {
      if (!bases.some(base => base === target || isInside(base, target))) bases.push(target)
    }
    const firstDeclaration = (base: string) => externalTargets.findIndex(target => base === target || isInside(base, target))
    for (const base of bases.sort((a, b) => firstDeclaration(a) - firstDeclaration(b))) {
      this.#externalSources.set(base, `external-source-${this.#externalSources.size}`)
    }
    for (const pending of this.#pendingSources.splice(0).sort((a, b) => Number(a.negated) - Number(b.negated))) pending.run()

  }

  /**
   * A class source the application code declares (a config's `content`),
   * found by the context's startup compile. It is declared and held like a
   * source the stylesheet writes itself. The code still declares the live
   * location in every build, so the held stylesheet both excludes that
   * location and names the copy.
   */
  #queueApplicationSource(source: ReviewApplicationSource): void {
    if (/["\\\n]/.test(source.pattern)) {
      this.gaps.push("the application code declares a class source whose location cannot be written in a stylesheet")
      return
    }
    const { target, remainder } = splitSourcePattern(source.pattern)
    const generated: SheetContext = { kind: "entry", baseDir: path.resolve(this.source.packageResolutionBase), rewrites: [] }
    this.#pendingSources.push({ target, negated: source.negated, run: () => {
      this.#declareSource(target, remainder, source.negated, { start: 0, end: 0 }, generated, path.basename(source.pattern))
      const rewrite = generated.rewrites[0]
      if (!rewrite) return
      if (!source.negated) this.replacedSourceTargets.add(target)
      this.entryRewrites.push({ start: 0, end: 0, text: layout => source.negated
        ? `@source not "${rewrite.text(layout)}";\n`
        : `@source not "${source.pattern}";\n@source "${rewrite.text(layout)}";\n` })
    } })
  }

  readonly #pendingSources: Array<{ target: string; negated: boolean; run: () => void }> = []

  /** Returns whether the stylesheet, with everything it imports, emits
   * utilities (holds `@tailwind utilities`). */
  #processSheet(css: string, context: SheetContext): boolean {
    let utilities = false
    for (const directive of scanStylesheetDirectives(css)) {
      if (directive.name === "plugin" || directive.name === "config") {
        // Classified from the parsed text, not from this scan.
        if (this.application.mode === "classify") continue
        if (!this.application.applicationCode) {
          // The context classified a stylesheet that loads no code. One that
          // does now was changed since, or belongs to another configuration.
          this.gaps.push("stylesheet loads JavaScript (@plugin or @config), which cannot be frozen and which " +
            "this process's review application context did not classify as application code at startup")
          continue
        }
        this.#processApplicationCode(directive, context)
        continue
      }
      if (directive.opaque) {
        this.gaps.push(`@${directive.name} is written with a comment or escape that cannot be read exactly`)
        continue
      }
      const paramsEnd = directive.paramsStart + directive.params.trimEnd().length
      const scopeOff = (text: string): boolean => {
        const root = scanRootArgument(text)
        if (root !== null && root !== "none") {
          const quotedRoot = leadingQuoted(root)
          if (!quotedRoot || quotedRoot.rest.trim()) {
            this.gaps.push("source(root) must name one quoted directory")
            return true
          }
          // Match only the modifier tail, not source(...) text inside the
          // import URI. Offsets remain relative to the original stylesheet.
          const match = /(?:^|\s)source\(([^)]*)\)/.exec(text)!
          const leading = match[0].indexOf("source(")
          const start = directive.paramsStart + directive.params.length - text.length + match.index + leading
          const target = path.resolve(context.baseDir, quotedRoot.value)
          // Keep the explicit source as a declared namespace while disabling
          // implicit discovery. The source is appended outside the import rule.
          context.rewrites.push({ start, end: start + match[0].length - leading, text: () => "source(none)" })
          const generated: SheetContext = { ...context, rewrites: [] }
          this.#pendingSources.push({ target, negated: false, run: () => {
            this.#declareSource(target, [], false, { start: 0, end: 0 }, generated, path.basename(target))
            const rewrite = generated.rewrites[0]
            if (rewrite) this.entryRewrites.push({ start: 0, end: 0,
              text: layout => `@source "${rewrite.text(layout)}";\n` })
          } })
        }
        return root !== null
      }
      const turnScanOff = () => {
        if (context.kind === "entry") context.rewrites.push({ start: paramsEnd, end: paramsEnd, text: () => " source(none)" })
      }

      if (directive.name === "tailwind") {
        if (!/^\s*utilities(?:\s|$)/.test(directive.params)) continue
        utilities = true
        if (!scopeOff(directive.params)) turnScanOff()
        continue
      }

      if (directive.name === "source") {
        this.#processSource(directive, context)
        continue
      }

      // @import / @reference. Anything but a quoted location is left in the
      // CSS by the compiler (`url(...)`), so it names no file.
      const quoted = leadingQuoted(directive.params)
      if (!quoted) continue
      const uri = quoted.value
      if (uri.startsWith("data:") || uri.startsWith("http://") || uri.startsWith("https://")) continue
      const explicitScope = scopeOff(quoted.rest)
      const imported = this.#processImport(uri, directive, quoted, context)
      if (imported && directive.name !== "reference") {
        utilities = true
        if (!explicitScope) turnScanOff()
      }
    }
    return utilities
  }

  /**
   * `@plugin` / `@config` under a context whose compiler capability covers
   * application code. The code stays where it is installed and runs from
   * there, as it does for the live preview; only how the stylesheet names it
   * is adjusted, because the stylesheet itself is compiled from a held copy
   * in another directory.
   *
   * Every module location is rewritten to the file the compiler resolved
   * it to, from this
   * stylesheet's directory, in the context's startup compile; this module
   * resolves no package. A name the compiler did not resolve then is a gap.
   * Parameters that cannot be read exactly are left for the compiler, which
   * reports what it makes of them.
   */
  #processApplicationCode(directive: Directive, context: SheetContext): void {
    // Keep offsets in the original CSS while skipping only comments/space
    // before the string. Resolution and interpretation of its spelling are
    // the installed compiler's startup result, never a second path resolver.
    let offset = 0
    while (offset < directive.params.length) {
      if (/\s/.test(directive.params[offset])) { offset += 1; continue }
      if (!directive.params.startsWith("/*", offset)) break
      const close = directive.params.indexOf("*/", offset + 2)
      if (close < 0) return
      offset = close + 2
    }
    const quote = directive.params[offset]
    if (quote !== '"' && quote !== "'") return
    const end = skipString(directive.params, offset)
    if (directive.params[end - 1] !== quote || end <= offset + 1) return
    const uri = directive.params.slice(offset + 1, end - 1)
    if (!uri || this.application.mode !== "bound") return
    const key = modulePathKey(context.baseDir, uri)
    const resolved = this.application.discovery.modulePaths.get(key)
    if (resolved === undefined) {
      if (this.application.discovery.error === null) {
        this.gaps.push(`@${directive.name} "${path.basename(uri)}" names an application module the compiler did not load at startup, ` +
          "so the file it resolves to is not known")
      }
      return
    }
    this.applicationCode.add(resolved)
    context.rewrites.push({
      start: directive.paramsStart + offset + 1,
      end: directive.paramsStart + end - 1,
      text: () => toPosix(resolved),
    })
  }

  #processImport(
    uri: string,
    directive: Directive,
    quoted: { start: number; end: number },
    context: SheetContext,
  ): boolean {
    const relative = uri.startsWith("./") || uri.startsWith("../")
    if (!relative && !path.isAbsolute(uri)) return this.#processPackageImport(uri, context.baseDir)

    const target = path.resolve(context.baseDir, uri)
    if (context.kind === "package" && relative && isInside(context.package!.root, target)) {
      return this.#processPackageFile(context.package!, target)
    }

    // Explicit local imports are captured even outside the standard roots.
    // Each imported file is rewritten to its held copy, including children.
    const file = [target, `${target}.css`].find(candidate => statOrNull(candidate)?.isFile())
    const real = file ? realpathOrNull(file) : null
    if (!real) {
      this.gaps.push(`stylesheet import "${path.basename(uri)}" does not resolve to a regular file`)
      return false
    }
    let name: string
    if (isInside(this.#realAssets!, real)) name = posixName(path.relative(this.#realAssets!, real))
    else {
      name = this.#externalSheets.get(real) ?? `external-import-${this.#externalSheets.size}/sheet.css`
      this.#externalSheets.set(real, name)
    }
    const key = itemKey("stylesheet", name)
    {
      // Named by a location on this machine: point it at the copy.
      context.rewrites.push({
        start: directive.paramsStart + quoted.start,
        end: directive.paramsStart + quoted.end,
        text: layout => toPosix(path.join(layout.sheetsDir, ...name.split("/"))),
      })
    }
    const seen = this.#sheets.get(real)
    if (seen === "open") {
      this.gaps.push(`stylesheet ${name} imports itself`)
      return false
    }
    if (seen !== undefined) return seen
    this.#sheets.set(real, "open")
    const data = this.#declare("stylesheet", name, real, name, true)
    const rewrites: Rewrite[] = []
    this.sheetRewrites.set(key, rewrites)
    const utilities = data
      ? this.#processSheet(data.toString("utf8"), { kind: "asset-sheet", baseDir: path.dirname(real), rewrites })
      : false
    this.#sheets.set(real, utilities)
    return utilities
  }

  /**
   * Resolve a package import the way the compiler's stylesheet resolver does
   * for the forms handled here: nearest `node_modules` upwards, then the
   * manifest's `exports` under the `style` condition, or its `style` field,
   * or `index.css`. Any other form is a gap rather than a guess.
   */
  #processPackageImport(specifier: string, fromDir: string): boolean {
    const parts = specifier.split("/")
    const nameParts = specifier.startsWith("@") ? parts.slice(0, 2) : parts.slice(0, 1)
    const subpath = parts.slice(nameParts.length).join("/")
    const name = nameParts.join("/")
    const unsupported = (why: string): false => {
      this.gaps.push(`package import "${specifier}" ${why}`)
      return false
    }
    if (nameParts.length < (specifier.startsWith("@") ? 2 : 1) || [...nameParts, ...parts.slice(nameParts.length)]
      .some(part => !part || part === "." || part === "..")) {
      return unsupported("is not a package location this module resolves")
    }

    let located: string | null = null
    for (let dir = path.resolve(fromDir); ; dir = path.dirname(dir)) {
      const candidate = path.join(dir, "node_modules", ...nameParts)
      if (statOrNull(candidate)?.isDirectory()) {
        located = candidate
        break
      }
      if (path.dirname(dir) === dir) break
    }
    const root = located ? realpathOrNull(located) : null
    if (!root) return unsupported("is not installed where the stylesheet is resolved from")
    const known = this.#packages.get(name)
    if (known !== undefined && known !== root) return unsupported("resolves to two different installations")
    this.#packages.set(name, root)

    let manifest = this.#manifests.get(root)
    if (!manifest) {
      const manifestReal = realpathOrNull(path.join(root, "package.json"))
      const manifestData = manifestReal && isInside(root, manifestReal)
        ? this.#declare("package", `${name}/package.json`, manifestReal, `${name}/package.json`, true)
        : null
      if (!manifestData) return unsupported("has no readable package manifest")
      try {
        const parsed: unknown = JSON.parse(manifestData.toString("utf8"))
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return unsupported("has an invalid package manifest")
        manifest = parsed as Record<string, unknown>
        this.#manifests.set(root, manifest)
      } catch {
        return unsupported("has a package manifest that is not JSON")
      }
    }

    let file: string | undefined
    if (manifest.exports !== undefined) {
      const target = exportTarget(manifest.exports, subpath ? `./${subpath}` : ".")
      if (!target) return unsupported("is not exported as a stylesheet in a form this module resolves")
      file = path.join(root, target)
    } else if (subpath) {
      file = [path.join(root, subpath), `${path.join(root, subpath)}.css`].find(candidate => statOrNull(candidate)?.isFile())
    } else if (typeof manifest.style === "string") {
      file = path.join(root, manifest.style)
    } else {
      file = path.join(root, "index.css")
    }
    if (!file) return unsupported("names no stylesheet file")
    return this.#processPackageFile({ name, root }, file)
  }

  #processPackageFile(pkg: { name: string; root: string }, file: string): boolean {
    const candidate = [file, `${file}.css`].find(option => statOrNull(option)?.isFile())
    const real = candidate ? realpathOrNull(candidate) : null
    if (!real || !isInside(pkg.root, real) || path.extname(real).toLowerCase() !== ".css") {
      this.gaps.push(`package ${pkg.name}: "${path.basename(file)}" is not a stylesheet inside the package`)
      return false
    }
    const seen = this.#sheets.get(real)
    if (seen === "open") {
      this.gaps.push(`package ${pkg.name}: a stylesheet imports itself`)
      return false
    }
    if (seen !== undefined) return seen
    this.#sheets.set(real, "open")
    const packageFile = `${pkg.name}/${posixName(path.relative(pkg.root, real))}`
    const data = this.#declare("package", packageFile, real, packageFile, true)
    const rewrites: Rewrite[] = []
    this.sheetRewrites.set(itemKey("package", packageFile), rewrites)
    const utilities = data
      ? this.#processSheet(data.toString("utf8"), { kind: "package", baseDir: path.dirname(real), package: pkg, rewrites })
      : false
    this.#sheets.set(real, utilities)
    return utilities
  }

  /* ------------------------------------------------------------ sources */

  #processSource(directive: Directive, context: SheetContext): void {
    let offset = /^\s*/.exec(directive.params)![0].length
    const negated = directive.params.startsWith("not ", offset)
    if (negated) offset += 4
    // Inline candidates are part of the stylesheet's own bytes.
    if (directive.params.startsWith("inline(", offset)) return
    const quoted = leadingQuoted(directive.params, offset)
    if (!quoted || quoted.rest.trim() !== "") {
      this.gaps.push("@source is not written as one quoted location")
      return
    }
    const pattern = toPosix(quoted.value)
    const absolute = path.isAbsolute(pattern) ? pattern : toPosix(path.resolve(context.baseDir, pattern))
    const sourceKey = `${negated ? "!" : ""}${absolute}`
    this.stylesheetSourcePatterns.set(sourceKey, (this.stylesheetSourcePatterns.get(sourceKey) ?? 0) + 1)
    const { target, remainder } = splitSourcePattern(absolute)
    const start = directive.paramsStart + quoted.start
    const end = directive.paramsStart + quoted.end
    // The runtime root is known only after the stylesheet closure is read.
    this.#pendingSources.push({ target, negated, run: () => this.#declareSource(target, remainder, negated, { start, end }, context, path.basename(pattern)) })
  }

  #declareSource(
    target: string,
    remainder: string[],
    negated: boolean,
    span: { start: number; end: number },
    context: SheetContext,
    label: string,
  ): void {
    const roots: Array<{ role: SourceRoot; given: string; real: string | null; dir: (layout: SnapshotLayout) => string }> = [
      { role: "asset", given: this.webAssetsDir, real: this.#realAssets, dir: layout => layout.assetsDir },
      { role: "runtime-source", given: path.resolve(this.source.runtimeSourceDir), real: this.#realRuntime, dir: layout => layout.runtimeDir },
    ]
    const real = realpathOrNull(target)
    const resolvedTarget = real ?? target
    if (!negated) this.sourceTargets.add(resolvedTarget)
    if (roots.some(root => {
      const base = root.real ?? root.given
      return resolvedTarget !== base && isInside(resolvedTarget, base)
    })) {
      this.gaps.push(`@source "${label}" spans a standard resource root and cannot be rewritten exactly`)
      return
    }
    let located: { root: (typeof roots)[number]; relative: string } | null = null
    for (const root of roots) {
      // A location that exists is placed by where it really is; one that does
      // not exist yet can only be placed by how it is written.
      const base = real ? root.real : root.given
      const at = real ?? target
      if (base && (at === base || isInside(base, at))) {
        located = { root, relative: posixName(path.relative(base, at)) }
        break
      }
    }
    if (!located) {
      // Explicitly named external roots are bounded like the existing roots.
      // Their logical names depend on declaration order, never absolute paths.
      const at = real ?? target
      let external = [...this.#externalSources].find(([base]) => at === base || isInside(base, at))
      if (!external) {
        const prefix = `external-source-${this.#externalSources.size}`
        external = [at, prefix]
        this.#externalSources.set(at, prefix)
      }
      const [base, prefix] = external
      const relative = posixName(path.relative(base, at))
      const logical = `${prefix}/root${relative ? `/${relative}` : ""}`
      context.rewrites.push({ ...span, text: layout => toPosix(path.join(layout.externalDir, logical, ...remainder)) })
      if (negated) return
      if (real) this.requiredSources.push(layout => path.join(layout.externalDir, logical))
      const stat = real ? statOrNull(real) : null
      if (stat?.isDirectory()) this.#declareTree(`source:asset:${logical}`, "asset", real!, real!, `${logical}/`, true)
      else if (stat?.isFile() && !remainder.length) this.#declare("asset", logical, real, logical, false, true)
      else if (!stat) {
        this.#declare("asset", logical, null, logical, false, true)
        this.namespaces.set(`source:asset:${logical}`, new Set())
      } else this.gaps.push(`@source "${label}" is not a regular source`)
      return
    }
    const { root, relative } = located
    context.rewrites.push({
      ...span,
      text: layout => toPosix(path.join(root.dir(layout), ...(relative ? relative.split("/") : []), ...remainder)),
    })
    if (negated) return
    if (real) this.requiredSources.push(layout => path.join(root.dir(layout), relative))

    const stat = real ? statOrNull(real) : null
    if (stat?.isDirectory()) {
      this.#declareTree(`source:${root.role}:${relative || "."}`, root.role, root.real!, real!)
    } else if (stat?.isFile() && remainder.length === 0 && relative) {
      this.#declare(root.role, relative, real)
    } else if (!stat) {
      // Absent now: declared as absent, so its appearance changes the digest
      // whether it turns out to be a file or a directory.
      if (relative) this.#declare(root.role, relative, null)
      this.namespaces.set(`source:${root.role}:${relative || "."}`, new Set())
    } else {
      this.gaps.push(`@source "${label}" is neither a file nor a directory that can be declared`)
    }
  }
}

/** The file a package manifest's `exports` gives for `key` under the `style`
 * condition. Null for anything but a plain, literal mapping. */
function exportTarget(exportsField: unknown, key: string): string | null {
  const pick = (node: unknown): string | null => {
    if (typeof node === "string") return node
    if (!node || typeof node !== "object" || Array.isArray(node)) return null
    for (const [condition, value] of Object.entries(node)) {
      if (condition === "style" || condition === "default") return pick(value)
    }
    return null
  }
  const isSubpathMap = typeof exportsField === "object" && exportsField !== null && !Array.isArray(exportsField) &&
    Object.keys(exportsField).some(name => name.startsWith("."))
  const node = isSubpathMap ? (exportsField as Record<string, unknown>)[key] : key === "." ? exportsField : undefined
  const target = pick(node)
  return target && target.startsWith("./") && !target.includes("*") ? target : null
}

export function normalizeBudget(budget: ReviewReadBudget): ReviewReadBudget {
  const parsed = ReviewReadBudget.parse(budget)
  return {
    maxFiles: Math.min(parsed.maxFiles, REVIEW_READ_BUDGET_CEILING.maxFiles),
    maxBytes: Math.min(parsed.maxBytes, REVIEW_READ_BUDGET_CEILING.maxBytes),
  }
}

/* ---------------------------------------------------------------- context */

/**
 * Create the process's review application context. Call it once, at startup,
 * before anything observes or prepares review resources, and pass the result
 * explicitly from there on.
 *
 * It reads the stylesheet closure of the source — the entry stylesheet and
 * what it imports, nothing else — and classifies that text once with the
 * installed PostCSS parser. A declarative closure is not compiled at all.
 *
 * Any other closure is compiled once, here, with the installed compiler. That
 * compile is of the application stylesheet only: no page content, no class
 * source and no book is read, nothing is staged, and no CSS is built. It runs
 * the application code the stylesheet names, and records which file each
 * application module resolved to and which class sources that code
 * declares. Observing review resources afterwards never compiles.
 *
 * The classification, the source, the supplied identity and what the compile
 * found are then fixed: the returned object is frozen and nothing
 * reclassifies or rediscovers later.
 *
 * `suppliedIdentity` permits reuse of a custom configuration's reviews under
 * exactly that value; without it a custom configuration renders and is
 * reviewed, and is not reusable. No identity is generated on the operator's
 * behalf. `buildProvenance` is added to the identity and stands in for no
 * held byte.
 *
 * A stylesheet that cannot be classified, or that does not compile, does not
 * fail this call: startup is not held up by it. An unclassified stylesheet is
 * treated as custom. A compile failure is kept, and every descriptor read
 * under the context is incomplete and says why. Malformed options throw.
 */
export async function createReviewApplicationContext(
  options: ReviewApplicationContextOptions,
): Promise<ReviewApplicationContext> {
  const parsed = ReviewApplicationContextOptions.parse(options)
  const requestedSource = parsed.source ?? defaultReviewResourceSource(parsed.webAssetsDir)
  const observedSource = observeReviewSource(requestedSource)
  const source = observedSource.source
  if (!sameWebAssetsDir(source.webAssetsDir, parsed.webAssetsDir)) {
    throw new ReviewApplicationContextError("invalid-options", "the source does not describe the given web assets directory")
  }
  let texts: string[] = []
  let closureGaps: readonly string[]
  let stylesheetSources: ReadonlyMap<string, number> = new Map()
  try {
    const closure = new ReviewResourceCollection(source, { ...REVIEW_READ_BUDGET_CEILING }, true, { mode: "classify" })
    texts = closure.stylesheetTexts()
    closureGaps = closure.gaps
    stylesheetSources = closure.stylesheetSourcePatterns
  } catch (error) {
    closureGaps = [`the stylesheet closure could not be read (${error instanceof Error ? error.message : String(error)})`]
  }
  const stylesheet = await classifyReviewStylesheets(texts, closureGaps)
  // The entry text is what the closure read (or the default for an absent
  // entry); it is compiled from where the live preview compiles it.
  let discovery: ReviewApplicationDiscovery | undefined = stylesheet.kind === "declarative" ? undefined
    : texts.length === 0 ? { modulePaths: new Map(), sources: [], error: "the stylesheet closure could not be read" }
      : await discoverReviewApplication(texts[0], path.resolve(source.packageResolutionBase))
  const remainingStylesheetSources = new Map(stylesheetSources)
  const applicationSources: ReviewApplicationSource[] = []
  const fixedApplicationSources: ReviewApplicationSource[] = []
  const applicationLocations: Array<{ given: string; canonical: string }> = []
  const excludedDeclarations: Array<{ entryStylesheet: string; sourceOrdinal: number }> = []
  const assets = canonicalReviewLocation(source.webAssetsDir)
  const runtime = statOrNull(source.runtimeSourceDir)?.isDirectory() ? canonicalReviewLocation(source.runtimeSourceDir) : null
  const roots = [assets, runtime].filter((root): root is string => typeof root === "string")
  for (const [index, found] of (discovery?.sources ?? []).entries()) {
    const key = `${found.negated ? "!" : ""}${found.pattern}`
    const remaining = remainingStylesheetSources.get(key) ?? 0
    if (remaining > 0) {
      remainingStylesheetSources.set(key, remaining - 1)
      continue
    }
    fixedApplicationSources.push(found)
    const { target, remainder } = splitSourcePattern(found.pattern)
    const canonical = canonicalReviewLocation(target)
    if (typeof canonical !== "string") {
      // A filesystem failure is incomplete render evidence, not malformed
      // process options. Keep it so API startup remains available, but no
      // descriptor/preparation can certify this unobserved declaration.
      const code = /^[A-Z][A-Z0-9_]*$/.test(canonical.code) ? canonical.code : "unknown"
      discovery = Object.freeze({ ...discovery!, error: "a declared application source could not be inspected",
        sourceInspectionErrors: Object.freeze([...new Set([...(discovery?.sourceInspectionErrors ?? []), code])]),
      })
      continue
    }
    // Resolve existing prefixes, including links; wildcard tails cannot grant
    // an ancestor or traverse out of the exact admitted subtree.
    const inside = roots.some(root => canonical === root || isInside(root, canonical)) &&
      !remainder.some(segment => segment === "..")
    if (inside) {
      applicationLocations.push({ given: target, canonical })
      applicationSources.push({ ...found, pattern: toPosix(path.join(canonical, ...remainder)) })
    }
    else excludedDeclarations.push({
      entryStylesheet: `web-assets/${posixName(path.relative(source.webAssetsDir, source.entryCssPath))}`,
      sourceOrdinal: index + 1,
    })
  }
  return registerReviewApplicationContext({
    source,
    associationScope: observedSource.scope,
    stylesheet,
    identity: {
      suppliedIdentity: parsed.suppliedIdentity ?? null,
      buildProvenance: parsed.buildProvenance ?? null,
    },
    discovery,
    // Sources the stylesheets write are read from their text by every
    // reader. What is left is what the application code declared.
    applicationSources,
    excludedDeclarations,
    fixedApplicationSources,
    applicationLocations,
  })
}
