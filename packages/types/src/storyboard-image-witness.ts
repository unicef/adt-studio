import { z } from "zod"

const Digest = z.string().regex(/^[a-f0-9]{64}$/)
/** Physical bytes observed while collecting one page's generation inputs.
 * This is an operation-local guard, never replacement consent or a cache key. */
export const StoryboardImageWitness = z.array(z.object({
  kind: z.enum(["image", "page"]),
  id: z.string().min(1),
  digest: Digest.nullable(),
}).readonly()).readonly()
export type StoryboardImageWitness = z.infer<typeof StoryboardImageWitness>
