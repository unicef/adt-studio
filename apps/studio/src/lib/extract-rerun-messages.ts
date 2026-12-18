import { i18n } from "@lingui/core"
import { msg } from "@lingui/core/macro"
import type { ExtractRerunAction, ExtractRerunBlockedReason, ExtractRerunStatus } from "@adt/types"

/** What the main Extract button does on a book that already has an extraction
 * (SPEC-0003 RAC-21–23): the offered action that discards least. Resume
 * finishes the unfinished steps and clears nothing; retry discards only an
 * attempt that did not complete; replace discards a usable extraction, so it
 * is the main action only when it is the only one. Null when nothing is offered. */
export function extractRerunAction(status: ExtractRerunStatus | undefined): ExtractRerunAction | null {
  return (["resume", "retry", "replace"] as const).find((action) => status?.actions.includes(action)) ?? null
}

/** What the settings bar's save-and-run does: the offered action that applies
 * every saved setting. A resume skips the steps that already finished, so a
 * setting those steps use would be saved and not applied; a replace or a retry
 * extracts again with all of them. A resume is left when it is the only action
 * (a part book, whose extraction cannot be replaced). */
export function extractRerunSaveAction(status: ExtractRerunStatus | undefined): ExtractRerunAction | null {
  return (["replace", "retry", "resume"] as const).find((action) => status?.actions.includes(action)) ?? null
}

/** The name of an action on the button that starts it. Each action has one
 * name wherever it is offered, so a label never does two different things.
 * Null is a first extraction. */
export function extractRerunLabel(action: ExtractRerunAction | null): string {
  switch (action) {
    case "resume": return i18n._(msg`Finish Extract`)
    case "retry": return i18n._(msg`Retry Extract`)
    case "replace": return i18n._(msg`Extract again`)
    default: return i18n._(msg`Run Extract`)
  }
}

/** The same names on the settings bar's save-and-run button. A first
 * extraction has none: the bar keeps its own wording. */
export function extractRerunSaveLabel(action: ExtractRerunAction | null): string | undefined {
  switch (action) {
    case "resume": return i18n._(msg`Save & finish Extract`)
    case "retry": return i18n._(msg`Save & retry Extract`)
    case "replace": return i18n._(msg`Save & extract again`)
    default: return undefined
  }
}

/** Why Extract cannot run again on a book that has pages (RAC-24). The reasons
 * are the server's stable identifiers; an unknown or missing one gets the
 * generic text, so a newer server never produces an empty explanation. */
export function extractRerunBlockedMessage(reason: ExtractRerunBlockedReason | null | undefined): string {
  switch (reason) {
    case "downstream-output": return i18n._(msg`This book already has work from Sectioning or later stages, so Extract cannot run again on it. To extract again, create a new book from the PDF.`)
    case "part-book": return i18n._(msg`This book is a part of a larger book. Its extraction is complete and stays fixed so the parts can be merged.`)
    case "split-coordinator": return i18n._(msg`This book has been split into parts. Its extraction stays fixed so the parts can be merged back into it.`)
    case "not-pdf-source": return i18n._(msg`This book was not created from a PDF, so there is nothing to extract again.`)
    case "run-active": return i18n._(msg`Wait for the current run to finish before running Extract again.`)
    default: return i18n._(msg`Extract cannot run again on this book. To extract again, create a new book from the PDF.`)
  }
}
