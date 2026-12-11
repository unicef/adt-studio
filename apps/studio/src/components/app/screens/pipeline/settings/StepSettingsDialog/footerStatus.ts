export type FooterStatus = "idle" | "saved" | "failed" | "restoring"
export type FooterStatusKind = "restoring" | "saving" | "failed" | "unsaved" | "saved" | null

/**
 * What the settings footer says. A failed save or restore wins over "Unsaved changes": the form is still dirty
 * after a failure, and the failure must stay visible until the user edits again (see `isEditEvent`).
 */
export function footerStatusKind({ status, saving, dirty }: { status: FooterStatus; saving: boolean; dirty: boolean }): FooterStatusKind {
  if (status === "restoring") return "restoring"
  if (saving) return "saving"
  if (status === "failed") return "failed"
  if (dirty) return "unsaved"
  if (status === "saved") return "saved"
  return null
}

// eslint-disable-next-line lingui/no-unlocalized-strings -- CSS selector
const PICKS = "[role=option],[role=switch],[role=radio],[role=checkbox],[role=menuitemradio],[role=menuitemcheckbox]"

/** Whether an event inside the dialog is the user changing a setting again (typing, or picking an option). */
export function isEditEvent(event: Pick<Event, "type" | "target">): boolean {
  if (event.type === "input" || event.type === "change") return true
  if (event.type !== "click") return false
  const target = event.target as Element | null
  return !!target?.closest?.(PICKS)
}
