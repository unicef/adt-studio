import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { api, ApiError, type CoreTtsCatalogEntry, type TextCatalogResponse } from "@/api/client"
import { normalizeLocale } from "@/lib/languages"
import type { SaveSource } from "../../shared/results/SaveTick"

export type SpeechSaveState = "saving" | "saved" | "undoing" | "failed"

export interface SpeechSaveRow {
  state: SpeechSaveState
  text: string
  /** The speech version before this save: Undo moves the book back to it. */
  previousVersion: number | null
  /** The version this save wrote: Undo is guarded on it, so it never rolls back a newer save. */
  savedVersion: number | null
}

interface ClipSave {
  id: string
  row: SpeechSaveRow
  error: Error | null
  at: number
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
 * the text ("Edited by you" goes away), instead of saving the old text as a new edit. A clip has the same id in
 * every language, so a save, its Undo and its error stay with the language they were made in.
 */
export function useSpeechTextSave(label: string, language: string) {
  const queryClient = useQueryClient()
  const catalogKey = useMemo(() => ["books", label, "text-catalog"] as const, [label])
  const [saves, setSaves] = useState<ReadonlyMap<string, ClipSave>>(() => new Map())
  const own = saves.get(language)
  const rows = useMemo<ReadonlyMap<string, SpeechSaveRow>>(() => new Map(own ? [[own.id, own.row]] : []), [own])
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const timers = useRef(new Map<string, number>())
  // The version each clip's last save in this session wrote: a save of the same clip queued behind it is made against
  // that one, not against the version shown when it was typed (which the server would reject, the clip having changed).
  const ackedRef = useRef(new Map<string, number>())

  useEffect(() => {
    const owned = timers.current
    return () => owned.forEach((timer) => window.clearTimeout(timer))
  }, [])

  /** Null takes the language's save away. With `only`, nothing changes once another clip took its place. */
  const put = useCallback((language: string, next: ClipSave | null, only?: string) => {
    setSaves((current) => {
      if (only !== undefined && current.get(language)?.id !== only) return current
      const map = new Map(current)
      if (next) map.set(language, next)
      else map.delete(language)
      return map
    })
  }, [])

  const refresh = useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: catalogKey }),
        queryClient.invalidateQueries({ queryKey: ["books", label, "tts"] }),
        queryClient.invalidateQueries({ queryKey: ["books", label, "outputs"] }),
        queryClient.invalidateQueries({ queryKey: ["books", label, "tts-timestamps"] }),
        queryClient.invalidateQueries({ queryKey: ["books", label, "step-status"] }),
      ]),
    [queryClient, catalogKey, label],
  )

  const saveIn = useCallback(
    (language: string, id: string, text: string) => {
      // Edit guard: the speech texts as shown when the edit was committed. The server accepts an older version as
      // long as this clip is unchanged since, and rejects the save (409) if it or its source changed. The card only
      // offers the box for a clip of the loaded speech texts, so there is always one to read.
      const shown = queryClient.getQueryData<TextCatalogResponse | null>(catalogKey)
      const shownKey = speechKey(shown, language)
      const shownBlock = shownKey ? shown?.speechTexts[shownKey] : undefined
      if (!shownBlock) return
      const acked = `${language}\n${id}`
      window.clearTimeout(timers.current.get(language))
      // Only this clip keeps Undo: an older save can't be undone without also undoing this one.
      put(language, { id, row: { state: "saving", text, previousVersion: null, savedVersion: null }, error: null, at: 0 })
      chain.current = chain.current
        .catch(() => undefined)
        .then(async () => {
          const catalog = queryClient.getQueryData<TextCatalogResponse | null>(catalogKey)
          const key = speechKey(catalog, language)
          const previousVersion = key ? (catalog?.speechTexts[key]?.version ?? null) : null
          const baseVersion = Math.max(shownBlock.version, ackedRef.current.get(acked) ?? 0)
          const { version, entry } = await api.updateCoreTtsEntry(label, language, id, text, baseVersion, shownBlock.sourceSignature)
          ackedRef.current.set(acked, version)
          queryClient.setQueryData<TextCatalogResponse | null>(catalogKey, (current) => patchSpeech(current, language, entry, version))
          put(language, { id, row: { state: "saved", text, previousVersion, savedVersion: version }, error: null, at: Date.now() }, id)
          window.clearTimeout(timers.current.get(language))
          timers.current.set(
            language,
            window.setTimeout(() => setSaves((current) => {
              if (current.get(language)?.row.state !== "saved") return current
              const next = new Map(current)
              next.delete(language)
              return next
            }), SAVED_FOR_MS),
          )
          void Promise.all([
            queryClient.invalidateQueries({ queryKey: ["books", label, "tts"] }),
            queryClient.invalidateQueries({ queryKey: ["books", label, "outputs"] }),
            queryClient.invalidateQueries({ queryKey: ["books", label, "tts-timestamps"] }),
            queryClient.invalidateQueries({ queryKey: ["books", label, "step-status"] }),
          ])
        })
        .catch((failure: unknown) => {
          put(language, { id, row: { state: "failed", text, previousVersion: null, savedVersion: null }, error: failure instanceof Error ? failure : new Error(String(failure)), at: 0 }, id)
          // Rejected as stale: show the clip as the book has it now; "Try again" then saves against that.
          if (failure instanceof ApiError && failure.status === 409) void refresh()
        })
    },
    [queryClient, catalogKey, label, put, refresh],
  )
  const save = useCallback((id: string, text: string) => saveIn(language, id, text), [saveIn, language])

  const undo = useCallback(
    (id: string) => {
      const row = own?.id === id ? own.row : undefined
      if (!own || !row || row.state !== "saved" || row.previousVersion === null || row.savedVersion === null) return
      const previousVersion = row.previousVersion
      const savedVersion = row.savedVersion
      window.clearTimeout(timers.current.get(language))
      put(language, { ...own, row: { ...row, state: "undoing" } })
      chain.current = chain.current
        .catch(() => undefined)
        .then(async () => {
          const key = speechKey(queryClient.getQueryData<TextCatalogResponse | null>(catalogKey), language) ?? normalizeLocale(language)
          await api.restoreVersion(label, "core-tts-catalog", key, previousVersion, savedVersion)
          ackedRef.current.delete(`${language}\n${id}`)
          await refresh()
          put(language, null, id)
        })
        .catch((failure: unknown) => {
          put(language, { ...own, error: failure instanceof Error ? failure : new Error(String(failure)) }, id)
          if (failure instanceof ApiError && failure.status === 409) void refresh()
        })
    },
    [own, queryClient, catalogKey, label, language, put, refresh],
  )

  const source = useMemo<SaveSource>(() => {
    // A save that failed in a language the person left still says so in the header, and is tried again there.
    const [failedIn, failed] = (own?.error ? ([language, own] as const) : [...saves].find(([, saved]) => saved.error)) ?? []
    return {
      saving: own?.row.state === "saving" || own?.row.state === "undoing",
      saveError: failed?.error ?? null,
      lastChange: own && own.row.state === "saved" && own.row.previousVersion !== null ? { at: own.at, kind: "saved" as const, undo: () => undo(own.id) } : null,
      retry: failedIn && failed?.row.state === "failed" ? () => saveIn(failedIn, failed.id, failed.row.text) : undefined,
    }
  }, [own, saves, language, undo, saveIn])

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
      [key]: { ...block, version, entries: block.entries.map((old) => (old.id === entry.id ? entry : old)) },
    },
  }
}
