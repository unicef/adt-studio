import { useEffect, useMemo, useRef, useState } from "react"
import type { SaveSource } from "../shared/results/SaveTick"
import type { TranslationSave } from "./useTranslationSave"

/** The header tick for Languages: `useTranslationSave` saves on blur and keeps the previous text for Undo. */
export function useTranslationSaveSource(save: TranslationSave): SaveSource {
  const last = useRef<{ id: string; at: number } | null>(null)
  const [lastSaved, setLastSaved] = useState<{ id: string; at: number } | null>(null)
  useEffect(() => {
    for (const [id, row] of save.rows) {
      if (row.state !== "saved") continue
      if (last.current?.id === id) continue
      last.current = { id, at: Date.now() }
      setLastSaved(last.current)
    }
  }, [save.rows])
  const saving = [...save.rows.values()].some((row) => row.state === "saving")
  const failedId = [...save.rows.entries()].find(([, row]) => row.state === "failed" && !row.conflict)?.[0] ?? null
  const { undo, retry } = save
  const lastChange = useMemo(
    () => (lastSaved && save.rows.get(lastSaved.id)?.state === "saved" ? { at: lastSaved.at, kind: "saved" as const, undo: () => undo(lastSaved.id) } : null),
    [lastSaved, save.rows, undo],
  )
  return useMemo(
    () => ({ saving, saveError: save.error, lastChange, retry: failedId ? () => retry(failedId) : undefined }),
    [saving, save.error, lastChange, failedId, retry],
  )
}

/** The pane for one text (A): book text, translation, the review's suggestion, other languages, its neighbours. */
