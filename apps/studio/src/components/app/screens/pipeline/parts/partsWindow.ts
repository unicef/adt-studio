import { useSyncExternalStore } from "react"
import { createPersistentStore } from "@/hooks/create-persistent-store"
import { settingsOpener } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/settingsOpener"

/**
 * The Split & merge window over the book. Anyone may ask for it by label (the mark, the book menu, the
 * Split & merge page before the book is even open); the host inside the book takes the request and opens it.
 */
let requested: string | null = null
let opener: HTMLElement | null = null
const listeners = new Set<() => void>()

function setRequested(label: string | null) {
  requested = label
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function openPartsWindow(label: string) {
  opener = settingsOpener(document.activeElement)
  setRequested(label)
}

/** Takes the pending request for this book, if there is one. */
export function takePartsWindowRequest(label: string): boolean {
  if (requested !== label) return false
  setRequested(null)
  return true
}

export function usePartsWindowRequested(label: string): boolean {
  return useSyncExternalStore(subscribe, () => requested === label)
}

/** Where focus returns: what opened the window, else (it opened by itself, or from another page) the mark, else the book menu. */
export function partsWindowReturnFocus(): HTMLElement | null {
  const from = opener
  opener = null
  if (from?.isConnected) return from
  return document.querySelector<HTMLElement>("[data-parts-mark]") ?? document.querySelector<HTMLElement>("[data-book-menu]")
}

/**
 * The books whose window has been opened once, by project id: a new book that reuses a deleted book's name counts
 * as new. Kept in this app's own storage, never in the book.
 */
const seenBooks = createPersistentStore<readonly string[]>(
  "adt.parts.window-seen",
  [],
  (value): value is string[] => Array.isArray(value) && value.every((entry) => typeof entry === "string"),
)

export function markPartsWindowSeen(projectId: string) {
  seenBooks.set((seen) => (seen.includes(projectId) ? seen : [...seen, projectId]))
}

export function usePartsWindowSeen(projectId: string | undefined): boolean {
  const [seen] = seenBooks.use()
  return projectId !== undefined && seen.includes(projectId)
}
