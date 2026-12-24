import { randomUUID } from "node:crypto"
import { AcceptedLLMCacheEntry, type AcceptedLLMCacheWrite, type LLMCacheDisposition } from "@adt/types"
import { bustCache, computeCacheHash, readCache, writeCache } from "./cache.js"

export function acceptedCacheSignature(value: unknown): string | null {
  return value === undefined ? null : computeCacheHash(value)
}

/** Part assembly cannot order two independently accepted responses by time.
 * Keep equivalent results; mask conflicts/invalidations instead of reviving a
 * raw legacy file. This is cache reconciliation, never output provenance. */
export function reconcileImportedAcceptedCache(existing: unknown, incoming: unknown, operationId: string): AcceptedLLMCacheEntry {
  const before = AcceptedLLMCacheEntry.safeParse(existing)
  const next = AcceptedLLMCacheEntry.safeParse(incoming)
  if (before.success && before.data.state === "superseded") return before.data
  if (existing === undefined && next.success) return next.data
  if (before.success && next.success && before.data.state === "accepted" && next.data.state === "accepted" &&
    computeCacheHash(before.data.value) === computeCacheHash(next.data.value)) return before.data
  return AcceptedLLMCacheEntry.parse({ version: 1, operationId, state: "superseded" })
}

/** Internal cache port. Passing it is an explicit operation policy; callers
 * without it retain the ordinary client/file-cache behavior. */
export interface LLMCacheAccess {
  readonly operationId: string
  readonly policy: "ordinary" | "fresh"
  requiresAcceptance(key: string): boolean
  disposition(key: string): LLMCacheDisposition | undefined
  read<T>(key: string): T | null
  write(key: string, value: unknown): void
  invalidate(key: string): void
}

export interface AcceptedCacheReader {
  /** undefined means no overlay; malformed records fail closed, not to old files. */
  read(key: string): unknown | undefined
}

/** Fresh candidates and updates to keys already governed by an accepted fresh
 * action wait for guarded output publication. Ungoverned ordinary calls retain
 * immediate file caching, including successful work from a failed page.
 * The owner publishes snapshot() in its guarded output transaction. Keeping the
 * accepted overlay in that same book transaction avoids a DB/file promotion gap:
 * restart sees either the complete old output/cache or the complete new pair.
 * Discarded candidates require no recovery and no files outside the book.
 * Owners must settle all in-flight calls before snapshot/discard: revoke or abort
 * first when cancelling, then await settlement. Sealing is not cancellation. */
export function createAcceptedCacheSession(options: {
  policy: "ordinary" | "fresh"
  cacheDir: string
  accepted: AcceptedCacheReader
}) {
  const { policy, cacheDir, accepted } = options
  const readAccepted = accepted.read.bind(accepted)
  const operationId = randomUUID()
  const pending = new Map<string, AcceptedLLMCacheEntry>()
  const expected = new Map<string, string | null>()
  const dispositions = new Map<string, LLMCacheDisposition>()
  let sealed = false
  const assertOpen = () => {
    if (sealed) throw new Error("LLM cache operation is closed")
  }
  const assertKey = (key: string) => {
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("Invalid LLM cache key")
  }
  const blocked = (): AcceptedLLMCacheEntry => ({ version: 1, operationId, state: "superseded" })
  const observe = (key: string) => {
    const stored = readAccepted(key)
    if (!expected.has(key)) expected.set(key, acceptedCacheSignature(stored))
    return stored
  }
  const cache: LLMCacheAccess = {
    operationId,
    policy,
    disposition: key => dispositions.get(key),
    requiresAcceptance(key) {
      assertOpen()
      assertKey(key)
      return policy === "fresh" || pending.has(key) || observe(key) !== undefined
    },
    read<T>(key: string): T | null {
      assertOpen()
      assertKey(key)
      if (policy === "fresh") {
        observe(key)
        // Every consulted original/legacy key is superseded only if the owner
        // accepts this operation. A later exact success replaces this marker.
        if (!pending.has(key)) pending.set(key, blocked())
        dispositions.set(key, pending.get(key)?.state === "accepted" ? "staged-write" : "staged-invalidation")
        return null
      }
      const candidate = pending.get(key)
      const stored = candidate ?? observe(key)
      if (stored !== undefined) {
        const parsed = AcceptedLLMCacheEntry.safeParse(stored)
        if (!parsed.success || parsed.data.state === "superseded") {
          dispositions.set(key, candidate ? "staged-invalidation" : "overlay-miss")
          return null
        }
        dispositions.set(key, candidate ? "staged-hit" : "overlay-hit")
        return structuredClone(parsed.data.value) as T
      }
      const value = readCache<T>(cacheDir, key)
      dispositions.set(key, value === null ? "raw-miss" : "raw-hit")
      return value
    },
    write(key, value) {
      assertOpen()
      assertKey(key)
      // Recheck after transport: a concurrent accepted fresh action may have
      // started governing this key. Preserve the original expected signature so
      // its newly accepted value cannot be overwritten by our older operation.
      const stored = observe(key)
      if (policy === "ordinary" && stored === undefined && !pending.has(key)) {
        writeCache(cacheDir, key, value)
        dispositions.set(key, "raw-write")
        return
      }
      // Require actual JSON values before accepting provider output as durable.
      const serialized = JSON.stringify(value)
      if (serialized === undefined) throw new Error("LLM cache result is not JSON")
      pending.set(key, { version: 1, operationId, state: "accepted", value: JSON.parse(serialized) })
      dispositions.set(key, "staged-write")
    },
    invalidate(key) {
      assertOpen()
      assertKey(key)
      const stored = observe(key)
      if (policy === "ordinary" && stored === undefined && !pending.has(key)) {
        bustCache(cacheDir, key)
        dispositions.set(key, "raw-invalidation")
        return
      }
      pending.set(key, blocked())
      dispositions.set(key, "staged-invalidation")
    },
  }
  return {
    cache,
    used: () => expected.size > 0,
    /** Call inside guarded publication. A rolled-back transaction can retry this
     * immutable snapshot; candidate acceptance is owned by the output writer. */
    snapshot(): AcceptedLLMCacheWrite[] {
      sealed = true
      return [...pending].map(([key, entry]) => ({ key, expected: expected.get(key)!, entry: structuredClone(entry) }))
    },
    discard() { sealed = true; pending.clear() },
  }
}
