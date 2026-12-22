import { z } from "zod"

/** Diagnostic capability only; not rendering, replacement or acceptance authority. */
export const ReviewReuseCapability = z.union([
  z.object({ reusable: z.literal(true), identityKind: z.enum(["shipped-bytes", "supplied-custom"]) }).strict().readonly(),
  z.object({ reusable: z.literal(false), reason: z.literal("custom-application-code-without-identity") }).strict().readonly(),
])
export type ReviewReuseCapability = z.infer<typeof ReviewReuseCapability>

/** Describes this process, never the execution context of historical log entries. */
export const CurrentStoryboardReviewReuse = z.object({
  scope: z.literal("current-process"),
  capability: ReviewReuseCapability,
}).strict().readonly()
export type CurrentStoryboardReviewReuse = z.infer<typeof CurrentStoryboardReviewReuse>
