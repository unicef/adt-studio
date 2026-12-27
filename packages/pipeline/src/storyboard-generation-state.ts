import type { Storage } from "@adt/storage"
import { AcceptedLLMCacheEntry, AcceptedLLMCacheWrite, StoryboardGenerationEvidence, ACCEPTED_LLM_CACHE_NODE, STORYBOARD_GENERATION_EVIDENCE_NODE } from "@adt/types"
import { acceptedCacheSignature } from "@adt/llm"
import { inputSignature } from "./output-freshness.js"

export { STORYBOARD_GENERATION_EVIDENCE_NODE, ACCEPTED_LLM_CACHE_NODE } from "@adt/types"
const evidenceKey = (pageId: string, renderingVersion: number) => JSON.stringify([pageId, renderingVersion])

export function readStoryboardGenerationEvidence(storage: Storage, pageId: string, renderingVersion: number | undefined): unknown {
  if (renderingVersion === undefined) return undefined
  try { return storage.getLatestNodeData(STORYBOARD_GENERATION_EVIDENCE_NODE, evidenceKey(pageId, renderingVersion))?.data }
  catch (error) { if (error instanceof SyntaxError) return null; throw error }
}

/** Read-through port for createAcceptedCacheSession. Corrupt authoritative data
 * must mask the old file instead of silently resurrecting it. */
export function readAcceptedLLMCache(storage: Storage, key: string): unknown {
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("Invalid LLM cache key")
  try {
    const row = storage.getLatestNodeData(ACCEPTED_LLM_CACHE_NODE, key)
    // Invalidation is authoritative even when ordinary node reads hide it.
    return row ? row.data : storage.getSelectedNodeVersion(ACCEPTED_LLM_CACHE_NODE, key) !== null ? null : undefined
  }
  catch (error) { if (error instanceof SyntaxError) return null; throw error }
}

/** Called INSIDE the guarded output transaction by its acceptance hook. Existing
 * storage transactions compose; no file promotion or post-commit race exists.
 * Idempotent replay records no duplicate evidence/cache versions. */
export function writeStoryboardGenerationAcceptance(storage: Storage, rawEvidence: StoryboardGenerationEvidence, rawCache: AcceptedLLMCacheWrite[], expectedEvidence: string | null): void {
  const evidence = StoryboardGenerationEvidence.parse(rawEvidence)
  const cache = rawCache.map(entry => AcceptedLLMCacheWrite.parse(entry))
  if (new Set(cache.map(write => write.key)).size !== cache.length) throw new Error("Duplicate accepted cache key")
  storage.transaction(() => {
    const row = storage.getLatestNodeData("web-rendering", evidence.pageId)
    if (row?.version !== evidence.renderingVersion) throw new Error("Storyboard acceptance output version changed")
    const currentEvidence = readStoryboardGenerationEvidence(storage, evidence.pageId, evidence.renderingVersion)
    if (acceptedCacheSignature(currentEvidence) !== expectedEvidence && inputSignature(currentEvidence) !== inputSignature(evidence)) {
      throw new Error("Storyboard acceptance evidence changed")
    }
    const equivalentCache = (before: unknown, after: AcceptedLLMCacheEntry) => {
      const parsed = AcceptedLLMCacheEntry.safeParse(before)
      return parsed.success && ((parsed.data.state === "superseded" && after.state === "superseded") || (parsed.data.state === "accepted" && after.state === "accepted" && inputSignature(parsed.data.value) === inputSignature(after.value)))
    }
    for (const write of cache) {
      const current = readAcceptedLLMCache(storage, write.key)
      if (acceptedCacheSignature(current) !== write.expected && !equivalentCache(current, write.entry)) {
        throw new Error("Storyboard accepted cache changed")
      }
    }
    const writeIfChanged = (node: string, key: string, data: unknown) => {
      let previous: unknown
      try { previous = storage.getLatestNodeData(node, key)?.data }
      catch (error) { if (!(error instanceof SyntaxError)) throw error }
      if (inputSignature(previous) !== inputSignature(data)) storage.putNodeData(node, key, data)
    }
    writeIfChanged(STORYBOARD_GENERATION_EVIDENCE_NODE, evidenceKey(evidence.pageId, evidence.renderingVersion), evidence)
    for (const { key, entry } of cache) {
      if (!equivalentCache(readAcceptedLLMCache(storage, key), entry)) writeIfChanged(ACCEPTED_LLM_CACHE_NODE, key, entry)
    }
  })
}
