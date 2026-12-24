import { collectLeafNodes } from "@adt/types"
import type { SectionState } from "./unsaved-elements"
import { updateOrderingAnswer } from "./ordering-answers"
import { writeCustomAnswerToHtml } from "./activity-answer-labels"

export type ActivityAnswers = Record<string, string | boolean | number>

/**
 * Structural markup an activity's runtime
 * binds to. A leaf whose rendered element contains any of these cannot have its
 * text mirrored in place — flattening it to a text node destroys the activity
 * (e.g. every `.activity-underline-option` span of an underline sentence, or
 * the `<input>`s of a fill-in-the-blank). Mirrors the guard the pipeline uses
 * before `replaceChildrenWithText` in `packages/pipeline/src/validate-html.ts`.
 */
// eslint-disable-next-line lingui/no-unlocalized-strings -- a CSS selector
const INTERACTIVE = ".activity-underline-option, [data-activity-item], input, textarea, select"

/** The section's HTML with this text in place, or null when the element is missing or holds parts of the activity. */
export function withActivityText(html: string, dataId: string, text: string): string | null {
  const doc = new DOMParser().parseFromString(html, "text/html")
  const element = doc.querySelector(`[data-id="${CSS.escape(dataId)}"]`)
  if (!element || element.querySelector(INTERACTIVE)) return null
  element.textContent = text
  return doc.body.innerHTML
}

/**
 * New answers for a section. The answer key is only a derived view for custom activities, whose script reads the
 * section's HTML, and an ordering activity carries its order there too: both get the HTML changed with the key.
 */
export function withActivityAnswers(
  section: { sectionType: string | undefined; html: string; answers: ActivityAnswers },
  patch: Record<string, string | boolean>,
): { html: string; answers: ActivityAnswers } | null {
  const { sectionType, html, answers } = section
  if (sectionType === "activity_ordering") {
    const entries = Object.entries(patch)
    return entries.length === 1 ? updateOrderingAnswer(html, answers, entries[0][0], entries[0][1]) : null
  }
  const custom = sectionType?.startsWith("activity_custom") && html
  return {
    html: custom ? Object.entries(patch).reduce((next, [key, value]) => writeCustomAnswerToHtml(next, key, String(value)), html) : html,
    answers: { ...answers, ...patch },
  }
}

/** The texts of a section that differ from the saved ones, as the activity's fields show them (with their blank markers). */
export function changedActivityTexts(saved: SectionState, pending: SectionState): Record<string, string> {
  const texts: Record<string, string> = {}
  if (saved.nodes && pending.nodes && saved.nodes !== pending.nodes) {
    const before = new Map(collectLeafNodes([...saved.nodes]).map((leaf) => [leaf.nodeId, leaf.text ?? ""]))
    for (const leaf of collectLeafNodes([...pending.nodes])) {
      if (leaf.role !== "image" && before.has(leaf.nodeId) && before.get(leaf.nodeId) !== (leaf.text ?? "")) texts[leaf.nodeId] = leaf.text ?? ""
    }
  }
  if (saved.html !== undefined && pending.html !== undefined && saved.html !== pending.html) {
    const parser = new DOMParser()
    const before = parser.parseFromString(saved.html, "text/html")
    parser.parseFromString(pending.html, "text/html").querySelectorAll("[data-id]").forEach((element) => {
      const id = element.getAttribute("data-id")
      const old = id && before.querySelector(`[data-id="${CSS.escape(id)}"]`)
      if (!id || !old || element.tagName === "IMG" || element.querySelector(INTERACTIVE)) return
      const text = element.textContent?.trim() ?? ""
      if (text !== (old.textContent?.trim() ?? "")) texts[id] = text
    })
  }
  return texts
}
