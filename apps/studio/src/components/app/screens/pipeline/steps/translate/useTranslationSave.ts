import { useCallback, useEffect, useMemo, useRef, useState } from "react"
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
  /** A save that failed in this language or in one the person left; it is tried again in its own language. */
  failedAnywhere: { error: Error; retry: () => void } | null
}

interface Target {
  language: string
  isBase: boolean
}

interface LanguageSaves extends Target {
  rows: ReadonlyMap<string, RowSave>
  error: Error | null
}

const SAVED_FOR_MS = 6000
const NO_ROWS: ReadonlyMap<string, RowSave> = new Map()
const timerKey = (language: string, id: string) => `${language}\n${id}`

/**
 * Saves translations one after another. The person can switch language while a save is on its way, so each save, its
 * Undo and its error stay with the language they were made in; the same text has the same id in every language.
 */
export function useTranslationSave(label: string, language: string, isBase: boolean): TranslationSave {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const catalogKey = useMemo(() => ["books", label, "text-catalog"] as const, [label])
  const [saves, setSaves] = useState<ReadonlyMap<string, LanguageSaves>>(() => new Map())
  const rows = saves.get(language)?.rows ?? NO_ROWS
  const error = saves.get(language)?.error ?? null
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const pending = useRef(0)
  const timers = useRef(new Map<string, number>())
  // The version of each translation this session's last save wrote: a save queued behind it is made against that one, not the
  // version shown when it was typed (the server would reject it, the translation having changed since).
  const acked = useRef(new Map<string, number>())

  useEffect(() => {
    const owned = timers.current
    return () => {
      for (const timer of owned.values()) window.clearTimeout(timer)
      owned.clear()
    }
  }, [])

  const change = useCallback((target: Target, next: (current: LanguageSaves) => Partial<LanguageSaves>) => {
    setSaves((all) => {
      const current = all.get(target.language) ?? { ...target, rows: NO_ROWS, error: null }
      return new Map(all).set(target.language, { ...current, ...next(current) })
    })
  }, [])
  const setRow = useCallback(
    (target: Target, id: string, next: RowSave | null) =>
      change(target, (current) => {
        const map = new Map(current.rows)
        if (next) map.set(id, next)
        else map.delete(id)
        return { rows: map }
      }),
    [change],
  )
  const setError = useCallback((target: Target, next: Error | null) => change(target, () => ({ error: next })), [change])

  const settle = useCallback(() => {
    pending.current -= 1
    if (pending.current > 0) return
    void queryClient.invalidateQueries({ queryKey: catalogKey })
    void queryClient.invalidateQueries({ queryKey: ["books", label, "tts"] })
    // Whether a text still needs the person ("English changed") follows its new version.
    void queryClient.invalidateQueries({ queryKey: ["books", label, "outputs"] })
    void queryClient.invalidateQueries({ queryKey: ["books", label, "step-status"] })
    void queryClient.invalidateQueries({ queryKey: ["evaluations", "translations", label] })
  }, [queryClient, label, catalogKey])

  const saveIn = useCallback(
    function commit(target: Target, id: string, text: string, previous: string, source: "ai" | "manual" = "manual") {
      const { language, isBase } = target
      const fade = timerKey(language, id)
      window.clearTimeout(timers.current.get(fade))
      timers.current.delete(fade)
      const shown = queryClient.getQueryData<TextCatalogResponse | null>(catalogKey)
      // Edit guard (develop's LanguageView): the translation's version and source signature and the source catalog's
      // version, as shown when the text was committed. The server rejects the save (409) if any changed since.
      const editState = translationEditState(shown, language)
      if (!editState) {
        setRow(target, id, { state: "failed", previous, text })
        setError(target, new Error(t`Saved content is unavailable; your draft is retained`))
        return
      }
      const { itemId, entries: _shownEntries, ...guard } = editState
      const stored = entriesFor(shown, language, isBase).find((entry) => entry.id === id)
      const previousSource = stored?.source ?? "ai"
      queryClient.setQueryData<TextCatalogResponse | null>(catalogKey, (current) =>
        current ? patchCatalog(current, language, isBase, id, text, isBase ? undefined : source) : current,
      )
      const entries = entriesFor(queryClient.getQueryData<TextCatalogResponse | null>(catalogKey), language, isBase)
      setRow(target, id, { state: "saving", previous, text, previousSource })
      setError(target, null)
      pending.current += 1
      chain.current = chain.current
        .catch(() => undefined)
        .then(() =>
          api.updateTranslation(label, itemId, {
            // The body schema takes only id and text per entry (authorship is the server's).
            entries: entries.map((entry) => ({ id: entry.id, text: entry.text })),
            ...guard,
            baseVersion: Math.max(guard.baseVersion, acked.current.get(language) ?? 0),
          }),
        )
        .then(
          (result) => {
            acked.current.set(language, result.version)
            setRow(target, id, { state: "saved", previous, text, previousSource })
            timers.current.set(
              fade,
              window.setTimeout(() => {
                timers.current.delete(fade)
                setRow(target, id, null)
              }, SAVED_FOR_MS),
            )
          },
          async (failure: unknown) => {
            const fail = (row: Pick<RowSave, "previous" | "conflict">) => {
              setRow(target, id, { state: "failed", text, previousSource, ...row })
              setError(target, failure instanceof Error ? failure : new Error(String(failure)))
            }
            if (!(failure instanceof ApiError) || failure.status !== 409) return fail({ previous })
            // Rejected as stale: show the translation as the book has it now, then see whether this text changed there too.
            acked.current.delete(language)
            const latest = await queryClient
              .fetchQuery({ queryKey: catalogKey, queryFn: () => api.getTextCatalog(label), staleTime: 0 })
              .catch(() => null)
            const now = translationEditState(latest, language)
            if (!now) return fail({ previous })
            const theirs = entriesFor(latest, language, isBase).find((entry) => entry.id === id)?.text ?? ""
            if (theirs !== previous && theirs !== text) return fail({ previous: theirs, conflict: true })
            // Only other texts changed, and this one still answers the same source: it is saved on top of them.
            const onlyOthers = now.baseVersion !== guard.baseVersion && now.sourceVersion === guard.sourceVersion && now.sourceSignature === guard.sourceSignature
            if (onlyOthers) return commit(target, id, text, theirs, source)
            fail({ previous })
          },
        )
        .finally(settle)
    },
    [queryClient, catalogKey, label, setRow, setError, settle, t],
  )

  const target = useMemo<Target>(() => ({ language, isBase }), [language, isBase])
  const save = useCallback<TranslationSave["save"]>((id, text, previous, source) => saveIn(target, id, text, previous, source), [saveIn, target])

  const undo = useCallback(
    (id: string) => {
      const row = rows.get(id)
      if (!row) return
      save(id, row.previous, row.text, row.previousSource ?? "ai")
    },
    [rows, save],
  )

  const resolve = useCallback(
    (id: string, choice: "draft" | "latest") => {
      const row = rows.get(id)
      if (!row) return
      if (choice === "draft") return save(id, row.text, row.previous)
      setRow(target, id, null)
      setError(target, null)
    },
    [rows, save, setRow, setError, target],
  )

  const retry = useCallback(
    (id: string) => {
      const row = rows.get(id)
      if (row) save(id, row.text, row.previous)
    },
    [rows, save],
  )

  const failedAnywhere = useMemo(() => {
    const own = saves.get(language)
    for (const saved of own ? [own, ...saves.values()] : saves.values()) {
      const failed = [...saved.rows].find(([, row]) => row.state === "failed" && !row.conflict)
      if (!saved.error || !failed) continue
      const [id, row] = failed
      return { error: saved.error, retry: () => saveIn(saved, id, row.text, row.previous) }
    }
    return null
  }, [saves, language, saveIn])

  return { rows, error, save, undo, retry, resolve, failedAnywhere }
}
