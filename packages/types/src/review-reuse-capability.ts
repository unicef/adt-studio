import { z } from "zod"

/** Logical application entry only; never an excluded target or host filesystem path. */
const EntryStylesheet = z.string().refine(value => {
  if (!value.startsWith("web-assets/") || /[\\:%\x00-\x1f\x7f]/.test(value)) return false
  return value.split("/").every(part => part.length > 0 && part !== "." && part !== "..")
}, "Expected a safe web-assets-relative stylesheet label")

const ExcludedDeclaration = z.object({
  entryStylesheet: EntryStylesheet,
  // Original compiler source order, before filtering; not originating-config attribution.
  sourceOrdinal: z.number().int().positive().safe(),
}).strict().readonly()

const ExcludedDeclarations = z.array(ExcludedDeclaration).nonempty().superRefine((items, ctx) => {
  const seen = new Set<string>()
  for (const [index, item] of items.entries()) {
    const key = JSON.stringify([item.entryStylesheet, item.sourceOrdinal])
    if (seen.has(key)) ctx.addIssue({ code: "custom", path: [index], message: "Duplicate declaration label" })
    seen.add(key)
  }
}).readonly()

/** Diagnostic capability only; not rendering, replacement or acceptance authority. */
export const ReviewReuseCapability = z.union([
  z.object({ reusable: z.literal(true), identityKind: z.enum(["shipped-bytes", "supplied-custom"]) }).strict().readonly(),
  z.object({ reusable: z.literal(false), reason: z.literal("custom-application-code-without-identity") }).strict().readonly(),
  z.object({
    reusable: z.literal(false),
    reason: z.literal("declared-sources-outside-application"),
    excludedDeclarations: ExcludedDeclarations,
    outputDifference: z.literal("unused-class-rules-and-theme-variables-omitted"),
  }).strict().readonly(),
])
export type ReviewReuseCapability = z.infer<typeof ReviewReuseCapability>

/** Describes this process, never the execution context of historical log entries. */
export const CurrentStoryboardReviewReuse = z.object({
  scope: z.literal("current-process"),
  capability: ReviewReuseCapability,
}).strict().readonly()
export type CurrentStoryboardReviewReuse = z.infer<typeof CurrentStoryboardReviewReuse>
