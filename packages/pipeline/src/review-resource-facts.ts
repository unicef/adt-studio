import { createHash } from "node:crypto"
import { ReviewDescriptor, STORYBOARD_REVIEW_SCOPE_DEFINITION, type ScreenshotResourceRole, type ReviewApplicationIdentity, type ReviewReuseCapability } from "@adt/types"

export interface ReviewResourceFacts {
  entries: ReadonlyArray<{ role: ScreenshotResourceRole; name: string; sha256: string | null; bytes: number }>
  namespaces: ReadonlyArray<{ name: string; entries: readonly string[] }>
  toolchain: Readonly<Record<string, string | null>>
  gaps: readonly string[]
  /** The reuse capability of the application context the facts were read under. */
  reviewReuse: ReviewReuseCapability
  /** What that context adds to the identity. Absent means nothing is added. */
  application?: ReviewApplicationIdentity
}

export const sha256 = (data: Buffer | string): string => createHash("sha256").update(data).digest("hex")
export const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}

/**
 * The one canonical projection of review resources to a descriptor. It is a
 * pure function of names, content hashes, namespace membership, toolchain
 * versions and the application identity: no path, timestamp or caller-supplied
 * digest goes in. Both readers call it, so equal bytes under one context give
 * equal digests whichever of them read them.
 *
 * The application identity is added to the held-resource facts and replaces
 * none of them. A shipped-compatible context with no supplied identity and no
 * provenance adds nothing, so its digest is the held bytes alone (source map
 * bytes or absence included). Anything else — a supplied identity, a build
 * provenance, or a custom configuration with neither — is hashed in beside
 * them, so evidence made under one application identity never matches another.
 * A custom configuration without identity still has a digest: its bytes are
 * complete. It is `reviewReuse` that says its reviews certify nothing later.
 */
export function projectReviewDescriptor(facts: ReviewResourceFacts): ReviewDescriptor {
  const entries = facts.entries
    .map(entry => ({ role: entry.role, name: entry.name, sha256: entry.sha256, bytes: entry.bytes }))
    .sort((a, b) => byText(a.role, b.role) || byText(a.name, b.name))
  const namespaces = facts.namespaces
    .map(namespace => ({ name: namespace.name, entries: [...new Set(namespace.entries)].sort(byText) }))
    .sort((a, b) => byText(a.name, b.name))
  const toolchain = Object.fromEntries(Object.entries(facts.toolchain).sort(([a], [b]) => byText(a, b)))
  const gaps = [...new Set(facts.gaps)]
  const complete = gaps.length === 0
  const reviewReuse = facts.reviewReuse
  const suppliedIdentity = facts.application?.suppliedIdentity ?? null
  const buildProvenance = facts.application?.buildProvenance ?? null
  if (reviewReuse.reusable && reviewReuse.identityKind === "supplied-custom" && suppliedIdentity === null) {
    throw new TypeError("A supplied-custom reuse capability needs the supplied identity it holds under")
  }
  if (!reviewReuse.reusable && reviewReuse.reason === "custom-application-code-without-identity" && suppliedIdentity !== null) {
    throw new TypeError("A supplied identity cannot accompany an unidentified reuse capability")
  }
  const shippedBytesOnly = reviewReuse.reusable && reviewReuse.identityKind === "shipped-bytes" &&
    suppliedIdentity === null && buildProvenance === null
  const application = shippedBytesOnly ? {} : {
    application: {
      identityKind: reviewReuse.reusable ? reviewReuse.identityKind : "unidentified-custom",
      suppliedIdentity,
      buildProvenance,
    },
  }
  return deepFreeze(ReviewDescriptor.parse({
    definition: STORYBOARD_REVIEW_SCOPE_DEFINITION,
    complete,
    digest: complete
      ? sha256(JSON.stringify({
        definition: STORYBOARD_REVIEW_SCOPE_DEFINITION,
        entries: entries.map(entry => [entry.role, entry.name, entry.sha256, entry.bytes]),
        namespaces: namespaces.map(namespace => [namespace.name, namespace.entries]),
        toolchain,
        ...application,
      }))
      : null,
    gaps,
    entries,
    namespaces,
    toolchain,
    reviewReuse,
  }))
}

/* ------------------------------------------------------- stylesheet text */

export interface Directive {
  name: "import" | "reference" | "source" | "plugin" | "config" | "tailwind"
  /** Raw text between the at-rule's name and its terminator. */
  params: string
  /** Offset of `params` in the stylesheet. */
  paramsStart: number
  /** The parameters hold a comment or an escape this module does not read. */
  opaque: boolean
}

const DIRECTIVE_NAMES = new Set(["import", "reference", "source", "plugin", "config", "tailwind"])

export function skipString(css: string, start: number): number {
  const quote = css[start]
  let i = start + 1
  while (i < css.length) {
    if (css[i] === "\\") i += 2
    else if (css[i] === quote) return i + 1
    else i += 1
  }
  return css.length
}

/** Every at-rule that names a dependency or a scan source, wherever it sits.
 * Comments and strings are skipped the way a CSS tokenizer skips them. */
export function scanStylesheetDirectives(css: string): Directive[] {
  const found: Directive[] = []
  let i = 0
  while (i < css.length) {
    const char = css[i]
    if (char === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2)
      i = end < 0 ? css.length : end + 2
    } else if (char === '"' || char === "'") {
      i = skipString(css, i)
    } else if (char === "@") {
      const match = /^@([A-Za-z-]+)/.exec(css.slice(i, i + 24))
      const name = match?.[1].toLowerCase()
      if (!match || !name || !DIRECTIVE_NAMES.has(name)) {
        i += 1
        continue
      }
      // Tailwind recognizes its JavaScript directives case-sensitively.
      // Unknown uppercase spellings remain CSS for the compiler to handle.
      if ((name === "plugin" || name === "config") && match[1] !== name) {
        i += match[0].length
        continue
      }
      const start = i + match[0].length
      let j = start
      let opaque = false
      while (j < css.length) {
        const c = css[j]
        if (c === ";" || c === "{" || c === "}") break
        if (c === "/" && css[j + 1] === "*") {
          opaque = true
          const end = css.indexOf("*/", j + 2)
          j = end < 0 ? css.length : end + 2
        } else if (c === '"' || c === "'") {
          const end = skipString(css, j)
          if (css.slice(j, end).includes("\\")) opaque = true
          j = end
        } else {
          j += 1
        }
      }
      found.push({ name: name as Directive["name"], params: css.slice(start, j), paramsStart: start, opaque })
      i = j
    } else {
      i += 1
    }
  }
  return found
}

/** The leading quoted string of an at-rule's parameters. */
export function leadingQuoted(params: string, from = 0): { value: string; start: number; end: number; rest: string } | null {
  let i = from
  while (i < params.length && /\s/.test(params[i])) i += 1
  const quote = params[i]
  if (quote !== '"' && quote !== "'") return null
  const close = params.indexOf(quote, i + 1)
  if (close < 0) return null
  return { value: params.slice(i + 1, close), start: i + 1, end: close, rest: params.slice(close + 1) }
}

/** `source(...)` on an import or on `@tailwind utilities`: the scan root. */
export function scanRootArgument(text: string): string | null {
  const match = /(?:^|\s)source\(([^)]*)\)/.exec(text)
  return match ? match[1].trim() : null
}

export const GLOB_SEGMENT = /[*?{}[\]!]/
