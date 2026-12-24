import type { PageSectioningOutput, PageSectioningSection } from "@adt/types"

/** A change whose save failed after its page was left: kept while the app is open, and put back when the page opens. */
export interface LeftChange {
  pending: Record<string, PageSectioningSection>
  /** The page the change was made on, to move it onto a newer one. */
  tree: PageSectioningOutput | null
}

const left = new Map<string, LeftChange>()
const listeners = new Set<() => void>()
const keyOf = (label: string, pageId: string) => `${label}/${pageId}`

/** The notice that names the page, taken away when the change is back on it. */
export const leftNoticeId = (label: string, pageId: string) => `sectioning-left:${keyOf(label, pageId)}`

export function keepLeftChange(label: string, pageId: string, change: LeftChange): void {
  left.set(keyOf(label, pageId), change)
  for (const listener of [...listeners]) listener()
}

export function takeLeftChange(label: string, pageId: string): LeftChange | undefined {
  const key = keyOf(label, pageId)
  const change = left.get(key)
  left.delete(key)
  return change
}

/** Called when a change is kept: its page may be on screen again by then. */
export function onLeftChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
