import fs from "node:fs"
import path from "node:path"
import { createBookPromptReader } from "./book-prompt-reader.js"

/** Internal experiment, not a platform ordering proof or application authority. */
export interface GlobalPromptReadPolicy {
  readonly admittedAtMs: number
  /** Test seam for filesystem timestamp precision; production uses actual stat. */
  readonly metadata?: (target: string) => { mtimeMs: number; ctimeMs: number }
}
const AMBIGUITY_MARGIN_MS = 2000
const ambiguities = new WeakMap<object, string>()
export function ambiguousGlobalPrompt(root: string, target: string): Error {
  const error = Object.assign(new Error("Global prompt input requires fresh preparation"), { code: "GLOBAL_INPUT_AMBIGUOUS" })
  ambiguities.set(error, path.relative(root, target).split(path.sep).join("/"))
  return error
}
/** Only errors issued here qualify; string codes are not authority. */
export function globalPromptAmbiguity(error: unknown): { logicalName: string } | undefined {
  const seen = new Set<object>()
  const visit = (value: unknown): { logicalName: string } | undefined => {
    if (!value || typeof value !== "object" || seen.has(value) || seen.size >= 16) return
    seen.add(value)
    const name = ambiguities.get(value)
    if (name !== undefined) return { logicalName: name }
    const wrapped = value as { cause?: unknown; originalError?: unknown }
    return visit(wrapped.cause) ?? visit(wrapped.originalError)
  }
  return visit(error)
}

function writerTime(name: string): number | null {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z-\d{3}\.liquid$/.exec(name)
  if (!match) return null
  const [, y, mo, d, h, mi, s, ms] = match
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${s}.${ms}Z`
  const time = Date.parse(iso)
  // Invalid writer-shaped imported names remain imports, not mandatory syntax.
  return Number.isFinite(time) && new Date(time).toISOString() === iso ? time : null
}

/** First observations are pinned by the descriptor reader. Unknown listing
 * authority is deliberately absent. Clock rollback/external races remain limits. */
export function createGlobalPromptReader(root: string, policy: GlobalPromptReadPolicy, assertActive: () => void,
  validateOriginalAncestors: (target: string) => readonly string[] | void,
  canonicalRoot = root,
) {
  if (!Number.isFinite(policy.admittedAtMs)) throw new TypeError("Invalid admission time")
  const admittedAtMs = policy.admittedAtMs
  const metadata = policy.metadata ?? ((target: string) => fs.statSync(target))
  let disposed = false
  const active = () => {
    if (disposed) throw Object.assign(new Error("Global reader disposed"), { code: "PHASE_DISPOSED" })
    assertActive()
  }
  const reader = createBookPromptReader({ canonicalBookDir: canonicalRoot, assertActive: active })
  const observations = new Map<string, { value: string | null } | { error: unknown }>()
  const directories = new Map<string, { value: boolean } | { error: unknown }>()

  const validateTarget = (target: string, boundary = root) => {
    const relative = path.relative(boundary, target)
    if (!path.isAbsolute(target) || path.resolve(target) !== target || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw Object.assign(new Error("Source lookup requires unavailable authority"), { code: "CAPTURE_MISS" })
    }
  }
  const check = (target: string, originalAncestors: readonly string[], file: boolean) => {
    validateTarget(target)
    const canonicalTarget = path.join(canonicalRoot, path.relative(root, target))
    const original = new Set(originalAncestors.map(dir => path.join(canonicalRoot, path.relative(root, dir))))
    let missingComponent = false
    // Exact requested chain only: no listing, siblings or namespace walk.
    for (let cursor = canonicalTarget;; cursor = path.dirname(cursor)) {
      try {
        const canonical = fs.realpathSync(cursor)
        validateTarget(canonical, canonicalRoot)
        const stat = metadata(cursor)
        const nearestExisting = missingComponent
        const nameTime = file && cursor === canonicalTarget ? writerTime(path.basename(target)) : null
        if (nameTime !== null && nameTime >= admittedAtMs ||
          !Number.isFinite(stat.mtimeMs) || !Number.isFinite(stat.ctimeMs) ||
          (cursor === canonicalTarget || nearestExisting || !original.has(cursor)) &&
          Math.max(stat.mtimeMs, stat.ctimeMs) >= admittedAtMs - AMBIGUITY_MARGIN_MS) throw ambiguousGlobalPrompt(root, target)
        // A missing target's FIRST surviving enclosure must qualify even if
        // original identity matches: child removal leaves its inode unchanged.
        missingComponent = false
      } catch (error) {
        if (!["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
        missingComponent = true
      }
      if (cursor === canonicalRoot) { if (missingComponent) throw ambiguousGlobalPrompt(root, target); return }
    }
  }
  const validate = (target: string, file: boolean) => {
    active()
    const original = validateOriginalAncestors(target) ?? []
    check(target, original, file)
    active()
  }

  return Object.freeze({
    file(target: string): string | null {
      active()
      validateTarget(target)
      let held = observations.get(target)
      if (!held) {
        try { validate(target, true); const value = reader.file(path.join(canonicalRoot, path.relative(root, target))); validate(target, true); held = { value } }
        catch (error) { held = { error } }
        active() // Scope failures are not captured input observations.
        observations.set(target, held)
      }
      active()
      if ("error" in held) throw held.error
      return held.value
    },
    directory(target: string) {
      active()
      let held = directories.get(target)
      if (!held) {
        try { validate(target, false); const value = reader.directory(path.join(canonicalRoot, path.relative(root, target))); validate(target, false); held = { value } }
        catch (error) { held = { error } }
        active()
        directories.set(target, held)
      }
      active()
      if ("error" in held) throw held.error
      return held.value
    },
    dispose() { disposed = true; reader.dispose(); observations.clear(); directories.clear() },
  })
}
