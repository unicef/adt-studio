import { StoryboardGlobalPromptAmbiguityDetail, STORYBOARD_INPUT_DETAIL_MARKER } from "@adt/types"

export class SectioningSafetyError extends Error {
  readonly status = 409

  constructor(readonly code: "STORYBOARD_RESTORE_UNSAFE" | "PACKAGE_RECOVERY_UNSAFE" | "STORYBOARD_PAGE_OUTSIDE_WINDOW" | "PACKAGE_INPUTS_CHANGED" | "PACKAGE_FILES_INCOMPLETE" | "SECTIONING_WINDOW_INVALID" | "SECTIONING_REGENERATION_BLOCKED" | "SECTIONING_INPUT_UNREADABLE" | "STORYBOARD_INPUT_CHANGED" | "STORYBOARD_PUBLICATION_INCOMPLETE" | "STORYBOARD_PAGE_INPUT_MISSING" | "STORYBOARD_TEXT_MIRROR_UNSUPPORTED", message: string) {
    super(message.startsWith(`${code}:`) ? message : `${code}: ${message}`)
    this.name = "SectioningSafetyError"
  }
}

/** Validated diagnostic only; this error never grants prompt-reading authority. */
export class StoryboardGlobalPromptAmbiguityError extends SectioningSafetyError {
  readonly details: StoryboardGlobalPromptAmbiguityDetail | undefined

  constructor(candidate: unknown) {
    const parsed = StoryboardGlobalPromptAmbiguityDetail.safeParse(candidate)
    const details = parsed.success ? Object.freeze(parsed.data) : undefined
    super("STORYBOARD_INPUT_CHANGED", "Review the current prompt inputs before retrying." +
      (details ? STORYBOARD_INPUT_DETAIL_MARKER + JSON.stringify(details) : ""))
    this.details = details
  }
}
