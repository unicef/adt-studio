import {
  QUIZ_CONTENT_CLASSES,
  contentFrameFingerprint,
  expandImportedStepperShell,
  isImportedFixedLayoutPage,
  readContentFrame,
  sanitizeContentFrame,
} from "@adt/pipeline"
import { QuizId, type ContentFrame } from "@adt/types"

import type { ReadAdtBundle } from "./bundle-reader.js"

/**
 * SPEC-0032 OQ-1, reading A: framing edited outside Studio is kept only when
 * the author opts in at import. Set to false for reading B, which keeps every
 * page's framing without asking (the import review then offers no choice).
 */
export const EDITED_CONTENT_FRAMES_NEED_OPT_IN = true

export interface ImportedContentFrame {
  sectionId: string
  href: string
  /** The page's sanitized `#content` framing as it is in the archive, or null. */
  frame: ContentFrame | null
  /** The framing Studio exported for this page, when it is known. */
  studioFrame: ContentFrame | null
  /** True when the archive's framing isn't the one Studio exported, or can't
   * be shown to be. */
  edited: boolean
}

const STUDIO_QUIZ_FINGERPRINT = contentFrameFingerprint({
  classes: [...new Set(QUIZ_CONTENT_CLASSES.split(/\s+/))],
})

function isQuizPage(sectionId: string): boolean {
  return QuizId.safeParse(sectionId).success
}

/**
 * Each reading-order page's `#content` framing, and whether it is Studio's own.
 *
 * - A current export records each page's framing (`frozen.contentFrames`):
 *   framing that still matches it is Studio's, and an edited one can go back
 *   to it.
 * - An older export only fingerprints whole pages: an untouched page's framing
 *   is Studio's; an edited page's original framing is unknown.
 * - Without any fingerprint the framing counts as edited.
 *
 * Left out: fixed-layout pages, whose `#content` is imported on its own path,
 * and step-by-step activities, whose output replaces the stored page when it
 * renders, so a kept framing would never ship (SPEC-0032 D1).
 */
export function analyzeImportedContentFrames(bundle: ReadAdtBundle): ImportedContentFrame[] {
  const frozen = bundle.manifest.frozen
  const recorded = frozen?.contentFrames
  const pageFingerprints = frozen?.pageHtmlFingerprints ?? {}
  const changedPages = new Set(bundle.ignoredEdits.pageHtmlChanged)
  return bundle.pages.flatMap((page) => {
    const html = bundle.pageHtml[page.href]
    if (html === undefined || isImportedFixedLayoutPage(html)) return []
    if (expandImportedStepperShell(html, page.section_id)) return []
    const frame = readContentFrame(html)
    let studioFrame: ContentFrame | null
    let edited: boolean
    if (recorded && Object.hasOwn(recorded, page.href)) {
      // The record comes from the archive too, so it is sanitized like the page.
      studioFrame = sanitizeContentFrame(recorded[page.href])
      edited = contentFrameFingerprint(frame) !== contentFrameFingerprint(studioFrame)
    } else if (Object.hasOwn(pageFingerprints, page.href) && !changedPages.has(page.href)) {
      studioFrame = frame
      edited = false
    } else {
      studioFrame = null
      edited = true
    }
    // A quiz page framed exactly like Studio's template has nothing to keep.
    if (edited && isQuizPage(page.section_id) && contentFrameFingerprint(frame) === STUDIO_QUIZ_FINGERPRINT) {
      edited = false
    }
    return [{ sectionId: page.section_id, href: page.href, frame, studioFrame, edited }]
  })
}

/** Pages whose framing was edited outside Studio, so the author can choose to keep it. */
export function editedContentFramePages(bundle: ReadAdtBundle): Array<{ sectionId: string; href: string }> {
  if (!EDITED_CONTENT_FRAMES_NEED_OPT_IN) return []
  return analyzeImportedContentFrames(bundle)
    .filter((entry) => entry.edited && entry.frame !== null)
    .map(({ sectionId, href }) => ({ sectionId, href }))
}

/**
 * The framing to store, per page href. Studio's own framing is always kept.
 * An edited one is kept when the author opted in; otherwise the page goes back
 * to the framing Studio exported, when the export recorded it.
 *
 * A quiz page stores framing only when it was edited and the author kept it.
 * Otherwise Studio's quiz template frames it, so an older export never freezes
 * an older template.
 */
export function keptContentFrames(
  bundle: ReadAdtBundle,
  keepEditedLayouts: boolean,
): Map<string, ContentFrame> {
  const keepEdited = keepEditedLayouts || !EDITED_CONTENT_FRAMES_NEED_OPT_IN
  const kept = new Map<string, ContentFrame>()
  for (const entry of analyzeImportedContentFrames(bundle)) {
    if (isQuizPage(entry.sectionId)) {
      if (entry.edited && keepEdited && entry.frame) kept.set(entry.href, entry.frame)
      continue
    }
    const frame = entry.edited && !keepEdited ? entry.studioFrame : entry.frame
    if (frame) kept.set(entry.href, frame)
  }
  return kept
}
