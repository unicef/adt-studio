import fs from "node:fs"
import path from "node:path"

/** Dormant internal reader. Only common's checked operation may supply scope.
 * This structural interface alone grants no authority. Not a package export.
 * External mutation/hardlinks are best-effort checks, not a hostile-FS sandbox. */
export function createBookPromptReader(scope: { readonly canonicalBookDir: string; assertActive(): void }) {
  scope.assertActive()
  const root = scope.canonicalBookDir
  const invalid = () => Object.assign(new Error("Source lookup requires unavailable authority"), { code: "CAPTURE_MISS" })
  if (!path.isAbsolute(root) || path.resolve(root) !== root || fs.realpathSync(root) !== root || !fs.statSync(root).isDirectory()) throw invalid()
  const assertLease = scope.assertActive.bind(scope)
  let disposed = false
  const held = new Map<string, { value: string | boolean | null } | { error: unknown }>()
  const active = () => { if (disposed) throw Object.assign(new Error("Book reader disposed"), { code: "PHASE_DISPOSED" }); assertLease() }
  const unknown = () => Object.assign(new Error("Source lookup requires unavailable authority"), { code: "CAPTURE_MISS" })
  const changed = () => Object.assign(new Error("Book prompt changed during read"), { code: "CONTEXT_INPUT_CHANGED" })
  const inside = (target: string) => { const rel = path.relative(root, target); return rel === "" || (!rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel)) }
  const missing = (error: unknown) => ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException)?.code ?? "")
  const identity = (stat: fs.BigIntStats) => (stat.isDirectory()
    ? [stat.dev, stat.ino, stat.mode & 0o170000n]
    : [stat.dev, stat.ino, stat.mode, stat.size, stat.mtimeNs, stat.ctimeNs, stat.birthtimeNs]).map(String)
  type Result = { value: string | boolean | null } | { error: unknown }
  type Fact = { target: string; canonical: string | null; kind: "file" | "directory" | "other" | "missing"; identity?: string[] }
  const facts = new Map<string, Fact>()
  const canonicalHeld = new Map<string, Result>()
  const validate = (target: string) => {
    if (!path.isAbsolute(target) || path.resolve(target) !== target || !inside(target)) throw unknown()
  }
  const blocked = (target: string) => {
    for (let cursor = target;; cursor = path.dirname(cursor)) {
      const fact = facts.get(cursor)
      if (fact?.kind === "missing" || cursor !== target && fact && fact.kind !== "directory") return true
      if (cursor === root) return false
    }
  }
  // Directory identity excludes mutable entry counts/times; file identity is full.
  const inspect = (target: string): Fact[] => {
    const chain: Fact[] = []
    for (let cursor = target;; cursor = path.dirname(cursor)) {
      try {
        const canonical = fs.realpathSync(cursor)
        if (!inside(canonical)) throw unknown()
        const stat = fs.statSync(cursor, { bigint: true })
        chain.push({ target: cursor, canonical, kind: stat.isDirectory() ? "directory" : stat.isFile() ? "file" : "other", identity: identity(stat) })
      } catch (error) {
        if (!missing(error)) throw error
        // A dangling symlink is not an observed ordinary absence.
        try { if (fs.lstatSync(cursor).isSymbolicLink()) throw unknown() }
        catch (linkError) { if (!missing(linkError)) throw linkError }
        chain.push({ target: cursor, canonical: null, kind: "missing" })
      }
      if (cursor === root) return chain
    }
  }
  const observe = <T extends string | boolean | null>(kind: string, target: string, read: () => T): T => {
    active()
    validate(target)
    const key = `${kind}:${target}`
    let result = held.get(key)
    if (!result) {
      let observations: Fact[] = []
      let canonical: string | null = null
      try {
        if (blocked(target)) result = { value: kind === "file" ? null : false }
        else {
          const before = inspect(target)
          canonical = before[0]!.canonical
          const prior = canonical && canonicalHeld.get(`${kind}:${canonical}`)
          if (prior) result = prior
          else {
            for (const fact of before) {
              const previous = facts.get(fact.target) ?? (fact.canonical ? facts.get(fact.canonical) : undefined)
              if (previous && (previous.kind !== fact.kind || previous.canonical !== fact.canonical ||
                JSON.stringify(previous.identity) !== JSON.stringify(fact.identity))) throw changed()
            }
            const value = read()
            if (JSON.stringify(inspect(target)) !== JSON.stringify(before)) throw changed()
            result = { value }
            observations = before
          }
        }
      } catch (error) { result = { error } }
      // Authority failures are never input facts, including a failure after I/O.
      active()
      for (const fact of observations) {
        facts.set(fact.target, fact)
        if (fact.canonical) facts.set(fact.canonical, { ...fact, target: fact.canonical })
        else {
          const parent = observations.find(candidate => candidate.canonical && candidate.kind === "directory" && candidate.target !== fact.target && path.relative(candidate.target, fact.target).split(path.sep)[0] !== "..")
          if (parent?.canonical) {
            const alias = path.join(parent.canonical, path.relative(parent.target, fact.target))
            facts.set(alias, { ...fact, target: alias })
          }
        }
      }
      held.set(key, result)
      if (canonical) canonicalHeld.set(`${kind}:${canonical}`, result)
    }
    active()
    if ("error" in result) {
      if (result.error instanceof Error) throw Object.assign(new Error(result.error.message, { cause: result.error }), { code: (result.error as NodeJS.ErrnoException).code })
      throw result.error
    }
    return result.value as T
  }
  const file = (target: string) => observe<string | null>("file", target, () => {
    let fd: number
    try { fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK) } catch (error) { if (missing(error)) return null; throw error }
    try {
      const before = fs.fstatSync(fd, { bigint: true })
      if (!before.isFile()) throw unknown()
      const canonical = fs.realpathSync(target)
      if (!inside(canonical) || JSON.stringify(identity(before)) !== JSON.stringify(identity(fs.statSync(target, { bigint: true })))) throw changed()
      const value = fs.readFileSync(fd, "utf8")
      if (JSON.stringify(identity(before)) !== JSON.stringify(identity(fs.fstatSync(fd, { bigint: true })))) throw changed()
      return value
    } finally { fs.closeSync(fd) }
  })
  return Object.freeze({
    file,
    directory: (target: string) => observe("directory", target, () => {
      try { return fs.statSync(target).isDirectory() } catch (error) { if (missing(error)) return false; throw error }
    }),
    // Unseen legacy listings require a separate parity/cost decision.
    listVersions: (_target: string): never => { active(); throw unknown() },
    dispose: () => { disposed = true; held.clear(); canonicalHeld.clear(); facts.clear() },
  })
}
