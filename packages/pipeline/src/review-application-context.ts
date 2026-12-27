/**
 * The application context a Storyboard visual review runs under.
 *
 * One context is created per process, at startup, by
 * `createReviewApplicationContext` (`storyboard-review-resources.ts`). It
 * fixes three things for the process lifetime:
 *
 *  - the classification of the application stylesheet closure, read and
 *    parsed once with the installed PostCSS parser. Observing review
 *    resources afterwards parses nothing again and compiles nothing;
 *  - the review source it was created for, by canonical location. A context
 *    made for one web assets directory or package resolution base cannot
 *    describe or prepare another;
 *  - the reuse capability that follows, and the identity the operator
 *    supplied for a custom configuration, if any. No identity is generated.
 *
 * It also owns the compiler capability: whether a held build may execute the
 * application code the stylesheet names (`@plugin`, `@config`). That code is
 * process application code. It runs from where it is installed, with whatever
 * it imports and reads itself; it is not captured per run and it is not
 * sandboxed. What this module does control is narrower: the stylesheets,
 * scan sources and page content a held build is given are private copies, and
 * a file the compiler reports reading outside them is refused.
 *
 * For a stylesheet that is not declarative the factory compiles the
 * application stylesheet once, with the installed compiler
 * (`@tailwindcss/node`), to learn two things the compiler alone knows: which
 * file each application module resolves to from the stylesheet that names
 * it, and which class sources the application code declares (a config's
 * `content`). No page content is compiled and nothing is scanned. This is
 * discovery of what the compiler declares, not a closure of what application
 * code may read.
 * The installed resolver loads modules while finding their paths. Relative
 * ESM modules can therefore initialize twice during discovery; subsequent
 * held builds use absolute paths and Node's module cache, unlike live
 * relative imports. Stateful-module evaluation parity is not established.
 *
 * Classification never refuses a render: a stylesheet written in a way this
 * module does not know lowers reuse. A stylesheet that does not compile at
 * startup is different: the factory still returns a context, keeps the
 * compiler's error, and every later observation carries it as a gap.
 *
 * A stylesheet edited while the process runs is outside this guarantee: the
 * classification is the one made at startup.
 */
import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"
import type { Root } from "postcss"
import {
  ReviewApplicationIdentity,
  ReviewResourceSource,
  ReviewReuseCapability,
  ReviewStylesheetClassification,
  type ReviewApplicationClassification,
  type ReviewStylesheetFinding,
} from "@adt/types"
import { compileTailwindCss, toPosix, type TailwindCompileResult } from "./tailwind.js"

/**
 * The process's review application context. Made only by
 * `createReviewApplicationContext`; a copy or a look-alike is rejected.
 */
export interface ReviewApplicationContext {
  readonly reuse: ReviewReuseCapability
  readonly suppliedIdentity: string | null
  readonly buildProvenance: string | null
}

export type ReviewApplicationContextErrorReason =
  /** No context was passed. Review is not switched off by leaving it out. */
  | "missing"
  /** The value is not a context this process created. */
  | "not-a-context"
  /** The source is not the one the context was created for. */
  | "foreign-source"
  /** A descriptor or preparation made under another context was presented. */
  | "foreign-context"
  /** The options a context was to be created from contradict each other. */
  | "invalid-options"

/**
 * A context and what it was used with do not belong together. This is a
 * caller error, not a statement about review resources: it does not mean that
 * a configuration is unsupported or that review is unavailable. The fix is to
 * pass the process's own context.
 */
export class ReviewApplicationContextError extends Error {
  readonly code = "REVIEW_APPLICATION_CONTEXT_INVALID"
  constructor(readonly reason: ReviewApplicationContextErrorReason, detail: string) {
    super(`Review application context cannot be used (${reason}): ${detail}`)
    this.name = "ReviewApplicationContextError"
  }
}

/* --------------------------------------------------------- classification */

/**
 * At-rules known to be declarative: CSS's own, and the Tailwind directives
 * that load no code. Names are matched exactly as written, since the compiler
 * matches its directives that way. Anything else is unrecognized, which only
 * lowers reuse. The list is checked against the shipped stylesheet closure by
 * the tests; it is not a statement that every at-rule has been enumerated.
 */
const DECLARATIVE_AT_RULES: ReadonlySet<string> = new Set([
  "charset", "import", "namespace", "media", "supports", "layer", "font-face", "keyframes",
  "-webkit-keyframes", "-moz-keyframes", "property", "container", "page", "counter-style",
  "font-feature-values", "font-palette-values", "starting-style", "scope", "view-transition",
  "position-try", "document", "-moz-document",
  "tailwind", "theme", "utility", "variant", "custom-variant", "apply", "source", "reference", "slot",
])

/** Directives through which the compiler loads and runs JavaScript. */
const APPLICATION_CODE_AT_RULES: ReadonlySet<string> = new Set(["plugin", "config"])

const shown = (text: string): string => (text.length > 80 ? `${text.slice(0, 80)}…` : text)

function findingsIn(root: Root): ReviewStylesheetFinding[] {
  const findings: ReviewStylesheetFinding[] = []
  root.walkAtRules(rule => {
    const line = rule.source?.start?.line ?? null
    // The parser ends an at-rule's name at a backslash and starts the
    // parameters with it, so `@pl\75gin` arrives as `pl` + `\75gin …`. Both
    // halves of that are recognized; what an escape then means to the
    // compiler is not decided here.
    const continuesWithEscape = !rule.raws.afterName && rule.params.startsWith("\\")
    if (rule.name.includes("\\") || continuesWithEscape) {
      const written = continuesWithEscape ? `${rule.name}${rule.params.split(/\s/, 1)[0]}` : rule.name
      findings.push({ kind: "escaped-at-rule", name: shown(`@${written}`), line })
    } else if (APPLICATION_CODE_AT_RULES.has(rule.name)) {
      findings.push({ kind: "application-code", name: `@${rule.name}`, line })
    } else if (!DECLARATIVE_AT_RULES.has(rule.name)) {
      findings.push({ kind: "unrecognized-at-rule", name: shown(`@${rule.name}`), line })
    }
  })
  return findings
}

/**
 * Classify stylesheet texts together, with the installed PostCSS parser.
 * `closureGaps` are reasons the closure the texts came from is not known to
 * be whole; any of them makes the result unrecognized.
 */
export async function classifyReviewStylesheets(
  texts: readonly string[],
  closureGaps: readonly string[] = [],
): Promise<ReviewStylesheetClassification> {
  const findings: ReviewStylesheetFinding[] = closureGaps.map(gap => ({ kind: "unresolved-closure" as const, name: shown(gap), line: null }))
  let parse: ((css: string) => Root) | null = null
  try {
    parse = (await import("postcss")).default.parse
  } catch {
    findings.push({ kind: "unparsed-stylesheet", name: "the stylesheet parser could not be loaded", line: null })
  }
  if (parse) {
    for (const text of texts) {
      try {
        findings.push(...findingsIn(parse(text)))
      } catch (error) {
        const line = (error as { line?: unknown }).line
        findings.push({
          kind: "unparsed-stylesheet",
          name: shown(error instanceof Error && typeof (error as { reason?: unknown }).reason === "string"
            ? (error as unknown as { reason: string }).reason
            : "the stylesheet does not parse"),
          line: typeof line === "number" && Number.isInteger(line) && line > 0 ? line : null,
        })
      }
    }
  }
  const kind = findings.length === 0 ? "declarative"
    : findings.every(finding => finding.kind === "application-code") ? "application-code" : "unrecognized"
  return deepFreeze(ReviewStylesheetClassification.parse({ kind, findings }))
}

/* ------------------------------------------------------------ association */

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}

/** A location could not be inspected, so where it really is is not known. */
class UninspectableLocation {
  constructor(readonly code: string) {}
}

/**
 * A location with its existing prefix resolved through links, so two ways of
 * writing one place compare equal even when its tail does not exist yet. Only
 * a missing path counts as missing. Any other failure is returned as such: it
 * is never read as "the same place as written".
 */
export function canonicalReviewLocation(location: string): string | UninspectableLocation {
  const missing: string[] = []
  let at = path.resolve(location)
  for (;;) {
    try {
      return path.join(fs.realpathSync(at), ...missing.reverse())
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== "ENOENT" && code !== "ENOTDIR") return new UninspectableLocation(typeof code === "string" ? code : "unknown")
    }
    const parent = path.dirname(at)
    if (parent === at) return path.resolve(location)
    missing.push(path.basename(at))
    at = parent
  }
}

/** Recheck a pinned location, including a not-yet-existing tail. */
export function isPinnedReviewLocation(location: string): boolean {
  const observed = canonicalReviewLocation(location)
  return typeof observed === "string" && observed === path.resolve(location)
}

/** The fields of a source that decide what a review is compiled from, each
 * as the places it really names. */
type SourceScope = Readonly<Record<string, ReadonlyArray<string | UninspectableLocation>>>

function scopeOf(source: ReviewResourceSource): SourceScope {
  return {
    "web assets directory": [canonicalReviewLocation(source.webAssetsDir)],
    "runtime source directory": [canonicalReviewLocation(source.runtimeSourceDir)],
    "base bundle": [canonicalReviewLocation(source.baseBundlePath)],
    "base bundle source map": [canonicalReviewLocation(source.baseBundleMapPath)],
    "entry stylesheet": [canonicalReviewLocation(source.entryCssPath)],
    "inline fonts": source.inlineFontPaths.map(canonicalReviewLocation),
    "package resolution base": [canonicalReviewLocation(source.packageResolutionBase)],
    "scope definition": [source.scopeDefinition],
  }
}

/** Pin the resolved source locations used by startup and later collections.
 * Keeping the caller's alias after checking it would let a retarget between
 * check and read select a different root under the old context. */
export function observeReviewSource(source: ReviewResourceSource): { source: ReviewResourceSource; scope: SourceScope } {
  const scope = scopeOf(source)
  const located = (field: string, fallback: string, index = 0): string => {
    const value = scope[field][index]
    return typeof value === "string" ? value : path.resolve(fallback)
  }
  return {
    scope,
    source: deepFreeze(ReviewResourceSource.parse({
      ...source,
      webAssetsDir: located("web assets directory", source.webAssetsDir),
      runtimeSourceDir: located("runtime source directory", source.runtimeSourceDir),
      baseBundlePath: located("base bundle", source.baseBundlePath),
      baseBundleMapPath: located("base bundle source map", source.baseBundleMapPath),
      entryCssPath: located("entry stylesheet", source.entryCssPath),
      inlineFontPaths: source.inlineFontPaths.map((file, index) => located("inline fonts", file, index)),
      packageResolutionBase: located("package resolution base", source.packageResolutionBase),
    })),
  }
}

/** Compare a source as it resolves now with the scope a context was created
 * for. Nothing uninspectable, then or now, is counted as equal. */
function compareScopes(now: SourceScope, startup: SourceScope): { differing: string[]; uninspectable: string[] } {
  const differing: string[] = []
  const uninspectable = new Set<string>()
  for (const field of Object.keys(startup)) {
    const [a, b] = [now[field], startup[field]]
    const failed = [...a, ...b].filter((value): value is UninspectableLocation => value instanceof UninspectableLocation)
    for (const failure of failed) uninspectable.add(failure.code)
    if (a.length !== b.length || a.some((value, index) => typeof value === "string" && typeof b[index] === "string" && value !== b[index])) {
      differing.push(field)
    }
  }
  return { differing, uninspectable: [...uninspectable] }
}

/* -------------------------------------------------------------- discovery */

/** A class source the compiler reports for the application stylesheet. */
export interface ReviewApplicationSource {
  /** The pattern written absolutely, with forward slashes. */
  readonly pattern: string
  readonly negated: boolean
}

/** What one application-only compile at startup found. */
export interface ReviewApplicationDiscovery {
  /**
   * The file each application module resolves to, by the directory of the
   * stylesheet naming it and the name as written. The compiler's own resolver
   * produced every entry; nothing here is resolved by this module.
   */
  readonly modulePaths: ReadonlyMap<string, string>
  /** Every class source the compiler declared, stylesheet `@source` rules included. */
  readonly sources: readonly ReviewApplicationSource[]
  /** Why the application stylesheet did not compile. Null when it did. */
  readonly error: string | null
  /** Safe filesystem codes from declared-source inspection, not option errors. */
  readonly sourceInspectionErrors?: readonly string[]
}

export const modulePathKey = (base: string, id: string): string => `${path.resolve(base)}\u0000${id}`

const NO_DISCOVERY: ReviewApplicationDiscovery = Object.freeze({ modulePaths: new Map(), sources: Object.freeze([]), error: null })

interface TailwindNodeApi {
  compile(css: string, options: {
    base: string
    from?: string
    onDependency(file: string): void
    customJsResolver?(id: string, base: string): Promise<string | false | undefined>
  }): Promise<{ sources: Array<{ base: string; pattern: string; negated: boolean }> }>
  loadModule(id: string, base: string, onDependency: (file: string) => void): Promise<{ path: string }>
}

/** The compiler package the installed PostCSS plugin itself depends on. */
async function loadTailwindNodeApi(): Promise<TailwindNodeApi> {
  const here = createRequire(import.meta.url)
  const entry = createRequire(here.resolve("@tailwindcss/postcss")).resolve("@tailwindcss/node")
  const loaded = await import(pathToFileURL(entry).href) as Partial<TailwindNodeApi> & { default?: Partial<TailwindNodeApi> }
  const api = typeof loaded.compile === "function" ? loaded : loaded.default
  if (typeof api?.compile !== "function" || typeof api.loadModule !== "function") {
    throw new Error("the installed compiler does not expose compile and loadModule")
  }
  return api as TailwindNodeApi
}

/**
 * Compile the application stylesheet once, from the directory the live
 * preview compiles it from, and keep what the compiler says about it. Only
 * `compile` runs: nothing is scanned and no CSS is built, so no page content
 * and no class source is read. Application modules the stylesheet names are
 * loaded and run by the compiler here, as they are for every later build.
 *
 * Each application module is resolved by calling the compiler's own
 * `loadModule` from the base the compiler asks about, and the compiler is
 * handed that answer back. The original spelling is retained as its lookup key.
 * It never throws: a failure is kept as `error`.
 */
export async function discoverReviewApplication(entryCss: string, base: string): Promise<ReviewApplicationDiscovery> {
  const modulePaths = new Map<string, string>()
  try {
    const api = await loadTailwindNodeApi()
    const compiled = await api.compile(entryCss, {
      base,
      from: path.join(base, "_tailwind_input.css"),
      onDependency: () => {},
      customJsResolver: async (id, from) => {
        const resolved = (await api.loadModule(id, from, () => {})).path
        modulePaths.set(modulePathKey(from, id), resolved)
        return resolved
      },
    })
    const sources = compiled.sources.map(source => Object.freeze({
      pattern: path.isAbsolute(source.pattern) ? toPosix(source.pattern) : toPosix(path.resolve(source.base, source.pattern)),
      negated: source.negated,
    }))
    return Object.freeze({ modulePaths, sources: Object.freeze(sources), error: null })
  } catch (error) {
    return Object.freeze({
      modulePaths,
      sources: Object.freeze([]),
      error: (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").slice(0, 400),
    })
  }
}

/* ---------------------------------------------------------------- context */

/** What a context holds privately. Package-internal. */
export interface ReviewApplicationInternals {
  readonly context: ReviewApplicationContext
  /** The source the context was created for, as written (absolute). */
  readonly source: ReviewResourceSource
  readonly classification: ReviewApplicationClassification
  readonly stylesheet: ReviewStylesheetClassification
  readonly identity: ReviewApplicationIdentity
  /**
   * The compiler capability: a held build under this context may execute the
   * application code its stylesheet names. False for a shipped-compatible
   * context, whose builds load no code at all.
   */
  readonly applicationCode: boolean
  /** What the startup compile found. Empty for a shipped-compatible context,
   * which is never compiled at startup. */
  readonly discovery: ReviewApplicationDiscovery
  /**
   * Class sources the application code declares beyond the stylesheets' own
   * `@source` rules (a config's `content`). Each reader captures them like any
   * declared source, and a held build scans the copies instead.
   */
  readonly applicationSources: readonly ReviewApplicationSource[]
  /** Run the compiler over inputs the caller prepared. */
  compile(input: string, options: { from: string; base: string; heldSourceRoots: readonly string[] }): Promise<TailwindCompileResult>
}

class ProcessReviewApplicationContext implements ReviewApplicationContext {
  constructor(
    readonly reuse: ReviewReuseCapability,
    readonly suppliedIdentity: string | null,
    readonly buildProvenance: string | null,
  ) {
    Object.freeze(this)
  }
}
Object.freeze(ProcessReviewApplicationContext.prototype)

/** Contexts of this process, by object identity: nothing can pose as one. */
const internalsOf = new WeakMap<object, ReviewApplicationInternals & { canonical: SourceScope; applicationLocations: readonly { given: string; canonical: string }[] }>()

/** Package-internal: not exported from the package index. The factory in
 * `storyboard-review-resources.ts` is the only caller. */
export function registerReviewApplicationContext(init: {
  source: ReviewResourceSource
  associationScope: SourceScope
  stylesheet: ReviewStylesheetClassification
  identity: ReviewApplicationIdentity
  discovery?: ReviewApplicationDiscovery
  applicationSources?: readonly ReviewApplicationSource[]
  applicationLocations?: readonly { given: string; canonical: string }[]
  fixedApplicationSources?: readonly ReviewApplicationSource[]
  excludedDeclarations?: ReadonlyArray<{ entryStylesheet: string; sourceOrdinal: number }>
}): ReviewApplicationContext {
  const source = deepFreeze(ReviewResourceSource.parse({
    ...init.source,
    webAssetsDir: path.resolve(init.source.webAssetsDir),
    runtimeSourceDir: path.resolve(init.source.runtimeSourceDir),
    baseBundlePath: path.resolve(init.source.baseBundlePath),
    baseBundleMapPath: path.resolve(init.source.baseBundleMapPath),
    entryCssPath: path.resolve(init.source.entryCssPath),
    inlineFontPaths: init.source.inlineFontPaths.map(file => path.resolve(file)),
    packageResolutionBase: path.resolve(init.source.packageResolutionBase),
  }))
  const identity = deepFreeze(ReviewApplicationIdentity.parse(init.identity))
  const declarative = init.stylesheet.kind === "declarative"
  const classification: ReviewApplicationClassification = declarative ? "shipped-compatible"
    : identity.suppliedIdentity !== null ? "identified-custom" : "unidentified-custom"
  const reuse = deepFreeze(ReviewReuseCapability.parse(
    init.excludedDeclarations?.length ? {
      reusable: false, reason: "declared-sources-outside-application",
      excludedDeclarations: init.excludedDeclarations,
      outputDifference: "unused-class-rules-and-theme-variables-omitted",
    } : classification === "shipped-compatible" ? { reusable: true, identityKind: "shipped-bytes" }
      : classification === "identified-custom" ? { reusable: true, identityKind: "supplied-custom" }
        : { reusable: false, reason: "custom-application-code-without-identity" }))
  const context = new ProcessReviewApplicationContext(reuse, identity.suppliedIdentity, identity.buildProvenance)
  internalsOf.set(context, Object.freeze({
    context,
    source,
    classification,
    stylesheet: init.stylesheet,
    identity,
    applicationCode: !declarative,
    discovery: init.discovery ?? NO_DISCOVERY,
    applicationSources: Object.freeze([...(init.applicationSources ?? [])]),
    // Looked up at call time, so the compiler is the module's current one.
    compile: (input: string, options: { from: string; base: string; heldSourceRoots: readonly string[] }) => compileTailwindCss(input,
      !declarative ? { ...options, heldSources: { roots: options.heldSourceRoots,
        generatedNegations: (init.applicationSources ?? []).filter(source => !source.negated)
          .map(source => ({ pattern: source.pattern, negated: true })),
        required: init.fixedApplicationSources ?? [],
      } } : options),
    canonical: init.associationScope,
    applicationLocations: Object.freeze([...(init.applicationLocations ?? [])].map(location => Object.freeze({ ...location }))),
  }))
  return context
}

/** The private half of a context of this process. Throws for anything else. */
export function reviewApplicationInternals(context: ReviewApplicationContext): ReviewApplicationInternals {
  if (context === undefined || context === null) {
    throw new ReviewApplicationContextError("missing",
      "no context was passed; create one at startup with createReviewApplicationContext and pass it explicitly")
  }
  const internals = typeof context === "object" ? internalsOf.get(context) : undefined
  if (!internals) {
    throw new ReviewApplicationContextError("not-a-context", "the value was not created by createReviewApplicationContext in this process")
  }
  return internals
}

/**
 * Check that `source` is the one `context` was created for and return the
 * source to read.
 *
 * The check is made on every call against the places the context's source
 * really named at startup. Writing the same paths is not enough: a link that
 * was pointed somewhere else since then is a different source, and is
 * rejected like any other. Reads always use the resolved source locations
 * observed at initialization, rather than following the caller's aliases
 * a second time after their scope check.
 *
 * A location that could not be inspected, now or at startup, is never taken
 * to match. It is not a caller error either, so it is returned as `gaps` for
 * the reader to record: the evidence is then incomplete.
 */
export function boundReviewSource(
  context: ReviewApplicationContext,
  source: ReviewResourceSource,
): { internals: ReviewApplicationInternals; source: ReviewResourceSource; gaps: string[] } {
  const internals = reviewApplicationInternals(context)
  const held = internalsOf.get(context)!
  const parsed = ReviewResourceSource.parse(source)
  const { differing, uninspectable } = compareScopes(scopeOf(parsed), held.canonical)
  if (differing.length > 0) {
    throw new ReviewApplicationContextError("foreign-source",
      `the source does not name the places the context was created for (${differing.join(", ")} differ${differing.length === 1 ? "s" : ""})`)
  }
  const applicationGaps: string[] = []
  for (const location of held.applicationLocations) {
    const now = canonicalReviewLocation(location.given)
    if (typeof now !== "string") applicationGaps.push(`declared application source cannot be inspected (${now.code})`)
    else if (now !== location.canonical) applicationGaps.push("a declared application source changed its resolved location")
  }
  return {
    internals,
    source: internals.source,
    gaps: [...applicationGaps, ...uninspectable.map(code => `resource path could not be inspected (${code})`)],
  }
}

/** Whether two sources name the same web assets directory. Unknown is no. */
export function sameWebAssetsDir(a: string, b: string): boolean {
  const [first, second] = [canonicalReviewLocation(a), canonicalReviewLocation(b)]
  return typeof first === "string" && first === second
}
