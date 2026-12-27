import { z } from "zod"

const Digest = z.string().regex(/^[a-f0-9]{64}$/)

export const SCREENSHOT_RESOURCE_EVIDENCE_DEFINITION = "screenshot-review-declared-resources-v1"

/**
 * What one captured resource is to a screenshot build:
 * - `stylesheet`: the Tailwind entry stylesheet and explicitly imported local CSS
 * - `package`: a stylesheet, or its `package.json`, reached through the entry's
 *   import closure
 * - `asset`: a declared class source, including explicitly named external files
 * - `runtime-source`: an adt-runtime source file Tailwind scans for class names
 * - `font`: a font file inlined into the screenshot document
 */
export const ScreenshotResourceRole = z.enum(["stylesheet", "package", "asset", "runtime-source", "font"])
export type ScreenshotResourceRole = z.infer<typeof ScreenshotResourceRole>

/** One captured resource. `sha256` is null when the resource was absent at
 * capture, which is itself part of what the screenshots were built from. */
export const ScreenshotResourceEntry = z.object({
  role: ScreenshotResourceRole,
  /** Location relative to the resource's own root, never an absolute path. */
  name: z.string().min(1),
  sha256: Digest.nullable(),
  bytes: z.number().int().nonnegative(),
})
export type ScreenshotResourceEntry = z.infer<typeof ScreenshotResourceEntry>

/**
 * Receipt for the stylesheet, font and class-scan inputs of a screenshot review.
 *
 * `digest` is present only when every input was captured and a build from the
 * captured copies was shown to read nothing else. The digest is the associated
 * ReviewDescriptor identity, including its namespace membership; this receipt
 * alone does not carry all inputs needed to recompute that identity. It must
 * never substitute for the descriptor in admission or currentness checks.
 *
 * It does not cover the browser that takes the screenshot, and it is not part
 * of any LLM request or cache key.
 */
export const ScreenshotResourceEvidence = z.object({
  definition: z.literal(SCREENSHOT_RESOURCE_EVIDENCE_DEFINITION),
  complete: z.boolean(),
  digest: Digest.nullable(),
  /** Why the capture could not be certified. Empty when `complete`. */
  gaps: z.array(z.string()),
  entries: z.array(ScreenshotResourceEntry),
  /** Package versions of the code that compiles the stylesheet. */
  toolchain: z.record(z.string(), z.string().nullable()),
}).refine(value => value.complete === (value.digest !== null) && value.complete === (value.gaps.length === 0),
  "A digest is present exactly when the capture is complete and has no gaps")
export type ScreenshotResourceEvidence = z.infer<typeof ScreenshotResourceEvidence>
