import { z } from "zod"

export const ACCEPTED_LLM_CACHE_NODE = "accepted-llm-cache"

/** Inspectable per-attempt cache activity; not output acceptance or provenance. */
export const LLMCacheDisposition = z.enum([
  "raw-hit", "raw-miss", "raw-write", "raw-invalidation",
  "overlay-hit", "overlay-miss", "staged-hit", "staged-write", "staged-invalidation",
])
export type LLMCacheDisposition = z.infer<typeof LLMCacheDisposition>

/** An exact-request overlay, committed atomically with the output it produced.
 * A superseded entry blocks both old file hits and legacy fallback. */
export const AcceptedLLMCacheEntry = z.discriminatedUnion("state", [
  z.object({
    version: z.literal(1),
    operationId: z.string().uuid(),
    state: z.literal("accepted"),
    value: z.unknown().refine(value => value !== undefined, "Accepted response is required"),
  }),
  z.object({
    version: z.literal(1),
    operationId: z.string().uuid(),
    state: z.literal("superseded"),
  }),
])
export type AcceptedLLMCacheEntry = z.infer<typeof AcceptedLLMCacheEntry>

export const AcceptedLLMCacheWrite = z.object({
  key: z.string().regex(/^[a-f0-9]{64}$/),
  /** Digest of the durable row observed before this attempt; null is absence. */
  expected: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  entry: AcceptedLLMCacheEntry,
})
export type AcceptedLLMCacheWrite = z.infer<typeof AcceptedLLMCacheWrite>
