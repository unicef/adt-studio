import { collectLeafNodes, type ContentNodeData } from "@adt/types"

export interface UnsavedElement {
  dataId: string
  /** The saved text, when the text is what changed. */
  originalText?: string
}

export interface SectionState {
  html?: string
  nodes?: readonly ContentNodeData[]
}

/** The elements of a section that differ from what is saved: changed text, swapped pictures. */
export function unsavedElements(saved: SectionState, pending: SectionState): UnsavedElement[] {
  const changes: UnsavedElement[] = []
  const seen = new Set<string>()

  if (saved.html !== undefined && pending.html !== undefined && saved.html !== pending.html) {
    const parser = new DOMParser()
    const savedDoc = parser.parseFromString(saved.html, "text/html")
    const pendingDoc = parser.parseFromString(pending.html, "text/html")

    pendingDoc.querySelectorAll("[data-id]").forEach((el) => {
      const dataId = el.getAttribute("data-id")
      if (!dataId || seen.has(dataId)) return
      const savedEl = savedDoc.querySelector(`[data-id="${dataId}"]`)
      if (!savedEl) return // new element — skip (it's an image swap, handled below)
      if (el.tagName === "IMG") {
        if (el.getAttribute("src") !== savedEl.getAttribute("src")) {
          seen.add(dataId)
          changes.push({ dataId })
        }
      } else if (el.textContent?.trim() !== savedEl.textContent?.trim()) {
        seen.add(dataId)
        changes.push({ dataId, originalText: savedEl.textContent?.trim() })
      }
    })
  }

  // Diff sectioning for image leaf id changes (segmentation / AI generation).
  // The tree form doesn't carry the old id forward, so we compare the leaf
  // id sets of the saved and pending sections — ids in pending but not saved
  // are the "new" leaves to highlight.
  if (saved.nodes && pending.nodes && saved.nodes !== pending.nodes) {
    const savedImageIds = new Set(collectLeafNodes([...saved.nodes]).filter((leaf) => leaf.role === "image").map((leaf) => leaf.nodeId))
    for (const leaf of collectLeafNodes([...pending.nodes])) {
      if (leaf.role === "image" && !savedImageIds.has(leaf.nodeId) && !seen.has(leaf.nodeId)) {
        seen.add(leaf.nodeId)
        changes.push({ dataId: leaf.nodeId })
      }
    }
  }

  return changes
}
