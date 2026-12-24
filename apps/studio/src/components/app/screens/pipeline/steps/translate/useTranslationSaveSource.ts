import { useMemo } from "react"
import type { SaveSource } from "../shared/results/SaveTick"
import type { TranslationSave } from "./useTranslationSave"

/** The header tick for Languages: `useTranslationSave` saves on blur and keeps the previous text for Undo. */
export function useTranslationSaveSource(save: TranslationSave): SaveSource {
  const saving = [...save.rows.values()].some((row) => row.state === "saving")
  const { undo, failedAnywhere } = save
  const [lastId, lastRow] = [...save.rows].filter(([, row]) => row.state === "saved").at(-1) ?? []
  const at = lastRow?.at ?? 0
  const lastChange = useMemo(() => (lastId === undefined ? null : { at, kind: "saved" as const, undo: () => undo(lastId) }), [lastId, at, undo])
  return useMemo(
    () => ({ saving, saveError: save.error ?? failedAnywhere?.error ?? null, lastChange, retry: failedAnywhere?.retry }),
    [saving, save.error, lastChange, failedAnywhere],
  )
}
