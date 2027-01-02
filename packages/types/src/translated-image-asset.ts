import { z } from "zod"
import { OutputMetadata } from "./output-freshness.js"
import { CapturedPromptInput } from "./prompt-inputs.js"

// Its own module: `prompt-inputs.ts`'s imports already reach `output-freshness.ts`,
// so the prompt-input field cannot live there without an import cycle.
export const TranslatedImageAsset = z.object({
  ...OutputMetadata.shape,
  imageId: z.string(), sourceImageId: z.string(), language: z.string(), pageId: z.string(),
  relativePath: z.string().min(1), hash: z.string().regex(/^(?:[a-f0-9]{16}|[a-f0-9]{64})$/), width: z.number().positive(), height: z.number().positive(),
  /** Server-owned (SPEC-0011 AC-12): the prompt input the guarded generated
   * publication that wrote this version admitted (`deriveAdmittedPromptInput`).
   * Clients cannot supply it; a legacy snapshot, a pre-existing version or a
   * dynamic admission has none. It is inspectable evidence only: it never
   * affects classification or freshness. */
  promptInput: CapturedPromptInput.optional(),
})
export type TranslatedImageAsset = z.infer<typeof TranslatedImageAsset>
