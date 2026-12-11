import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { api, type CoreTtsCatalogEntry, type TextCatalogResponse } from "@/api/client"
import { normalizeLocale } from "@/lib/languages"
import type { SaveSource } from "../../shared/results/SaveTick"

export type SpeechSaveState = "saving" | "saved" | "undoing" | "failed"

export interface SpeechSaveRow {
  state: SpeechSaveState
  text: string
  /** The speech version before this save: Undo moves the book back to it. */
  previousVersion: number | null
}

const SAVED_FOR_MS = 6000

/** The `speechTexts` key for a language ("pt-BR" also finds "pt_BR"). */
function speechKey(catalog: TextCatalogResponse | null | undefined, language: string): string | null {
  const record = catalog?.speechTexts
  if (!record) return null
  if (record[language]) return language
  const wanted = normalizeLocale(language).toLowerCase()
  return Object.keys(record).find((key) => normalizeLocale(key.replace("_", "-")).toLowerCase() === wanted) ?? null
}

/**
 * Saves what the voice says for one clip (a new version of the language's speech texts; the clip's generated
 * audio is dropped by the server, so it is made again). Saves run one after another. Only the last save keeps
 * "Saved · Undo": Undo moves the speech texts back to the version before it, which also puts back who wrote
 * the text ("Edited by you" goes away), instead of saving the old text as a new edit.
 */
export function useSpeechTextSave(label: string, language: string) {
  const queryClient = useQueryClient()
  const catalogKey = useMemo(() => ["books", label, "text-catalog"] as const, [label])
  const [rows, setRows] = useState<ReadonlyMap<string, SpeechSaveRow>>(() => new Map())
  const [error, setError] = useState<Error | null>(null)
  const [lastAt, setLastAt] = useState(0)
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const timer = useRef(0)

  useEffect(() => {
    setRows(new Map())
    setError(null)
    return () => window.clearTimeout(timer.current)
  }, [language])

  const refresh = useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: catalogKey }),
        queryClient.invalidateQueries({ queryKey: ["books", label, "tts"] }),
        queryClient.invalidateQueries({ queryKey: ["books", label, "tts-timestamps"] }),
        queryClient.invalidateQueries({ queryKey: ["books", label, "step-status"] }),
      ]),
    [queryClient, catalogKey, label],
  )

  const fadeLater = useCallback((id: string) => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(
      () =>
        setRows((current) => {
          if (current.get(id)?.state !== "saved") return current
          const next = new Map(current)
          next.delete(id)
          return next
        }),
      SAVED_FOR_MS,
    )
  }, [])

  const save = useCallback(
    (id: string, text: string) => {
      window.clearTimeout(timer.current)
      // Only this clip keeps Undo: an older save can't be undone without also undoing this one.
      setRows(new Map([[id, { state: "saving", text, previousVersion: null }]]))
      setError(null)
      chain.current = chain.current
        .catch(() => undefined)
        .then(async () => {
          const catalog = queryClient.getQueryData<TextCatalogResponse | null>(catalogKey)
          const key = speechKey(catalog, language)
          const previousVersion = key ? (catalog?.speechTexts[key]?.version ?? null) : null
          const { version, entry } = await api.updateCoreTtsEntry(label, language, id, text)
          queryClient.setQueryData<TextCatalogResponse | null>(catalogKey, (current) => patchSpeech(current, language, entry, version))
          setRows((current) => (current.has(id) ? new Map([[id, { state: "saved", text, previousVersion }]]) : current))
          setLastAt(Date.now())
          fadeLater(id)
          void Promise.all([
            queryClient.invalidateQueries({ queryKey: ["books", label, "tts"] }),
            queryClient.invalidateQueries({ queryKey: ["books", label, "tts-timestamps"] }),
            queryClient.invalidateQueries({ queryKey: ["books", label, "step-status"] }),
          ])
        })
        .catch((failure: unknown) => {
          setRows((current) => (current.has(id) ? new Map([[id, { state: "failed", text, previousVersion: null }]]) : current))
          setError(failure instanceof Error ? failure : new Error(String(failure)))
        })
    },
    [queryClient, catalogKey, label, language, fadeLater],
  )

  const undo = useCallback(
    (id: string) => {
      const row = rows.get(id)
      if (!row || row.state !== "saved" || row.previousVersion === null) return
      const previousVersion = row.previousVersion
      window.clearTimeout(timer.current)
      setRows(new Map([[id, { ...row, state: "undoing" }]]))
      chain.current = chain.current
        .catch(() => undefined)
        .then(async () => {
          const key = speechKey(queryClient.getQueryData<TextCatalogResponse | null>(catalogKey), language) ?? normalizeLocale(language)
          await api.restoreVersion(label, "core-tts-catalog", key, previousVersion)
          await refresh()
          setRows(new Map())
        })
        .catch((failure: unknown) => {
          setRows(new Map([[id, row]]))
          setError(failure instanceof Error ? failure : new Error(String(failure)))
        })
    },
    [rows, queryClient, catalogKey, label, language, refresh],
  )

  const retry = useCallback(() => {
    const failed = [...rows.entries()].find(([, row]) => row.state === "failed")
    if (failed) save(failed[0], failed[1].text)
  }, [rows, save])

  const last = [...rows.entries()][0]
  const source = useMemo<SaveSource>(
    () => ({
      saving: last?.[1].state === "saving" || last?.[1].state === "undoing",
      saveError: error,
      lastChange:
        last && last[1].state === "saved" && last[1].previousVersion !== null ? { at: lastAt, kind: "saved" as const, undo: () => undo(last[0]) } : null,
      retry: last?.[1].state === "failed" ? retry : undefined,
    }),
    [last, error, lastAt, undo, retry],
  )

  return { rows, save, undo, source }
}

function patchSpeech(current: TextCatalogResponse | null | undefined, language: string, entry: CoreTtsCatalogEntry, version: number) {
  if (!current) return current
  const key = speechKey(current, language)
  if (!key) return current
  const block = current.speechTexts[key]
  return {
    ...current,
    speechTexts: {
      ...current.speechTexts,
      [key]: { version, entries: block.entries.map((old) => (old.id === entry.id ? entry : old)) },
    },
  }
}
