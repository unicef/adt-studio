import { z } from "zod"

/** Diagnostic transport only. This does not restrict resolver filenames. */
export const StoryboardGlobalPromptAmbiguityDetail = z.object({
  kind: z.literal("global-prompt-ambiguous"),
  promptName: z.string().min(1).refine(name =>
    !/[\\\x00-\x1f\x7f-\x9f]/.test(name) &&
    !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(name) &&
    name.split("/").every(segment => segment.length > 0 && segment !== "." && segment !== ".."),
  "Expected a safe relative logical prompt identifier"),
}).strict()
export type StoryboardGlobalPromptAmbiguityDetail = z.infer<typeof StoryboardGlobalPromptAmbiguityDetail>

/** One terminal JSON detail after the existing code-qualified message. */
export const STORYBOARD_INPUT_DETAIL_MARKER = "; storyboard-input-detail="
