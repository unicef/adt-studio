import { useCallback, useEffect, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { api, ApiError, type TextCatalogResponse } from "@/api/client"
import { translationEditState } from "@/components/pipeline/stages/languages/lib/translation-draft"
import { entriesFor, patchCatalog } from "./translateState"

export type RowSaveState = "saving" | "saved" | "failed"

export interface RowSave {
  state: RowSaveState
  previous: string
  text: string
  /** Who wrote the text before this save, so Undo puts it back ("Edited by you" goes with it). */
  previousSource?: "ai" | "manual"
  /** Someone else's save changed this text too: `previous` is theirs, and the person picks which to keep. */
  conflict?: boolean
}

export interface TranslationSave {
  rows: ReadonlyMap<string, RowSave>
  error: Error | null
  /** Saves a text; `source` is "manual" (a person's edit) unless Undo puts an earlier one back. */
  save: (id: string, text: string, previous: string, source?: "ai" | "manual") => void
  undo: (id: string) => void
  retry: (id: string) => void
  /** Settles a conflict: "draft" saves the person's text over the newer one, "latest" lets it go. */
  resolve: (id: string, choice: "draft" | "latest") => void
}

const SAVED_FOR_MS = 6000

export function useTranslationSave(label: string, language: string, isBase: boolean): TranslationSave {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const key = useRef(["books", label, "text-catalog"] as const)
  key.current = ["books", label, "text-catalog"] as const
  const [rows, setRows] = useState<ReadonlyMap<string, RowSave>>(() => new Map())
  const [error, setError] = useState<Error | null>(null)
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const pending = useRef(0)
  const timers = useRef(new Map<string, number>())
  // The translation version this session's last save wrote: a save queued behind it is made against that one, not the
  // version shown when it was typed (the server would reject it, the translation having changed since).
  const acked = useRef<number | null>(null)
  const languageRef = useRef(language)
  languageRef.current = language

  useEffect(() => {
    acked.current = null
    const owned = timers.current
    setRows(new Map())
    setError(null)
    return () => {
      for (const timer of owned.values()) window.clearTimeout(timer)
      owned.clear()
    }
  }, [language])

  const setRow = useCallback((id: string, next: RowSave | null) => {
    setRows((current) => {
      const map = new Map(current)
      if (next) map.set(id, next)
      else map.delete(id)
      return map
    })
  }, [])

  const settle = useCallback(() => {
    pending.current -= 1
    if (pending.current > 0) return
    void queryClient.invalidateQueries({ queryKey: key.current })
    void queryClient.invalidateQueries({ queryKey: ["books", label, "tts"] })
    // Whether a text still needs the person ("English changed") follows its new version.
    void queryClient.invalidateQueries({ queryKey: ["books", label, "outputs"] })
    void queryClient.invalidateQueries({ queryKey: ["books", label, "step-status"] })
    void queryClient.invalidateQueries({ queryKey: ["evaluations", "translations", label] })
  }, [queryClient, label])

  const save = useCallback(
    function commit(id: string, text: string, previous: string, source: "ai" | "manual" = "manual") {
      const before = timers.current.get(id)
      if (before) window.clearTimeout(before)
      timers.current.delete(id)
      const shown = queryClient.getQueryData<TextCatalogResponse | null>(key.current)
      // Edit guard (develop's LanguageView): the translation's version and source signature and the source catalog's
      // version, as shown when the text was committed. The server rejects the save (409) if any changed since.
      const editState = translationEditState(shown, language)
      if (!editState) {
        setRow(id, { state: "failed", previous, text })
        setError(new Error(t`Saved content is unavailable; your draft is retained`))
        return
      }
      const { itemId, entries: _shownEntries, ...guard } = editState
      const stored = entriesFor(shown, language, isBase).find((entry) => entry.id === id)
      const previousSource = stored?.source ?? "ai"
      queryClient.setQueryData<TextCatalogResponse | null>(key.current, (current) =>
        current ? patchCatalog(current, language, isBase, id, text, isBase ? undefined : source) : current,
      )
      const entries = entriesFor(queryClient.getQueryData<TextCatalogResponse | null>(key.current), language, isBase)
      setRow(id, { state: "saving", previous, text, previousSource })
      setError(null)
      pending.current += 1
      chain.current = chain.current
        .catch(() => undefined)
        .then(() =>
          api.updateTranslation(label, itemId, {
            // The body schema takes only id and text per entry (authorship is the server's).
            entries: entries.map((entry) => ({ id: entry.id, text: entry.text })),
            ...guard,
            baseVersion: Math.max(guard.baseVersion, acked.current ?? 0),
          }),
        )
        .then(
          (result) => {
            acked.current = result.version
            setRow(id, { state: "saved", previous, text, previousSource })
            timers.current.set(
              id,
              window.setTimeout(() => {
                timers.current.delete(id)
                setRow(id, null)
              }, SAVED_FOR_MS),
            )
          },
          async (failure: unknown) => {
            const fail = (row: Pick<RowSave, "previous" | "conflict">) => {
              setRow(id, { state: "failed", text, previousSource, ...row })
              setError(failure instanceof Error ? failure : new Error(String(failure)))
            }
            if (!(failure instanceof ApiError) || failure.status !== 409) return fail({ previous })
            // Rejected as stale: show the translation as the book has it now, then see whether this text changed there too.
            acked.current = null
            const latest = await queryClient
              .fetchQuery({ queryKey: key.current, queryFn: () => api.getTextCatalog(label), staleTime: 0 })
              .catch(() => null)
            const now = translationEditState(latest, language)
            if (!now || languageRef.current !== language) return fail({ previous })
            const theirs = entriesFor(latest, language, isBase).find((entry) => entry.id === id)?.text ?? ""
            if (theirs !== previous && theirs !== text) return fail({ previous: theirs, conflict: true })
            // Only other texts changed, and this one still answers the same source: it is saved on top of them.
            const onlyOthers = now.baseVersion !== guard.baseVersion && now.sourceVersion === guard.sourceVersion && now.sourceSignature === guard.sourceSignature
            if (onlyOthers) return commit(id, text, theirs, source)
            fail({ previous })
          },
        )
        .finally(settle)
    },
    [queryClient, label, language, isBase, setRow, settle, t],
  )

  const undo = useCallback(
    (id: string) => {
      const row = rows.get(id)
      if (!row) return
      save(id, row.previous, row.text, row.previousSource ?? "ai")
      const timer = timers.current.get(id)
      if (timer) window.clearTimeout(timer)
    },
    [rows, save],
  )

  const resolve = useCallback(
    (id: string, choice: "draft" | "latest") => {
      const row = rows.get(id)
      if (!row) return
      if (choice === "draft") return save(id, row.text, row.previous)
      setRow(id, null)
      setError(null)
    },
    [rows, save, setRow],
  )

  const retry = useCallback(
    (id: string) => {
      const row = rows.get(id)
      if (row) save(id, row.text, row.previous)
    },
    [rows, save],
  )

  return { rows, error, save, undo, retry, resolve }
}
