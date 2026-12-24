import { useCallback, useEffect, useState } from "react"
import { useConfigDraft } from "@/hooks/config-draft"
import { useBookConfig, useUpdateBookConfig } from "@/hooks/use-book-config"

/** Fired on `window` after a landing setting has been saved for a book (detail: the book label). */
export const CONFIG_SAVED_EVENT = "adt:config-saved"

function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

/**
 * Returns a `persist` function that merges a partial patch into the book's
 * existing config and dispatches the mutation. Used by every landing-page form
 * to write a single field (or a small group of fields) without duplicating the
 * spread + mutate boilerplate.
 *
 * A patch that changes nothing is not sent (picking the option that is already
 * selected doesn't save again). A successful save fires CONFIG_SAVED_EVENT.
 * Inside a settings draft (`useConfigDraft`) nothing is sent: the change waits there for Save.
 */
export function usePersistConfig(bookLabel: string) {
  const { data: bookConfigData } = useBookConfig(bookLabel)
  const updateConfig = useUpdateBookConfig()
  const stage = useConfigDraft(bookLabel)?.stage
  return useCallback(
    (patch: Record<string, unknown>) => {
      if (stage) {
        stage(patch)
        return
      }
      const base = (bookConfigData?.config ?? {}) as Record<string, unknown>
      if (Object.entries(patch).every(([key, value]) => sameValue(base[key], value))) return
      updateConfig.mutate(
        { label: bookLabel, config: { ...base, ...patch } },
        { onSuccess: () => window.dispatchEvent(new CustomEvent(CONFIG_SAVED_EVENT, { detail: bookLabel })) },
      )
    },
    [bookConfigData, bookLabel, updateConfig, stage],
  )
}

/** True for `ms` after a setting of this book was saved. */
export function useRecentlySaved(bookLabel: string, ms = 1500): boolean {
  const [savedAt, setSavedAt] = useState<number | null>(null)
  useEffect(() => {
    const onSaved = (event: Event) => {
      if ((event as CustomEvent<string>).detail === bookLabel) setSavedAt(Date.now())
    }
    window.addEventListener(CONFIG_SAVED_EVENT, onSaved)
    return () => window.removeEventListener(CONFIG_SAVED_EVENT, onSaved)
  }, [bookLabel])
  useEffect(() => {
    if (savedAt == null) return
    const timer = setTimeout(() => setSavedAt(null), ms)
    return () => clearTimeout(timer)
  }, [savedAt, ms])
  return savedAt != null
}
