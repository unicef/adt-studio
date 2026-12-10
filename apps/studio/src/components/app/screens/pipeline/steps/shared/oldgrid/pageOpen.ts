import { useEffect } from "react"

interface GridMemory {
  top: number
  /** The page the grid should ring on return: the one opened, or the last one walked to with ‹ › (EP05). */
  pageId: string
  /** The user walked away from the page they opened, so the saved scroll no longer shows the page to ring. */
  walked: boolean
}

/** Where the grid was when a page opened in the full page view, so Back lands on the same spot . */
const memory = new Map<string, GridMemory>()

export function rememberGrid(key: string, top: number, pageId: string) {
  memory.set(key, { top, pageId, walked: false })
}

export function recallGrid(key: string): GridMemory | null {
  return memory.get(key) ?? null
}

/** The page view shows `pageId`: Back to the grid rings and scrolls to it, not to the page first opened. */
export function useNoteShownPage(key: string, pageId: string | null) {
  useEffect(() => {
    const saved = pageId ? memory.get(key) : undefined
    if (!saved || !pageId || saved.pageId === pageId) return
    memory.set(key, { ...saved, pageId, walked: true })
  }, [key, pageId])
}
