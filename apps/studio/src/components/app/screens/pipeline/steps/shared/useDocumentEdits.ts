import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import type { StageName } from "@adt/types"
import { useFloatingSave, type FloatingSaveScope } from "@/components/pipeline/components/floating-save"
import {
  stableEqual,
  usePendingChanges,
  type ChangeKind,
  type EntityNoun,
} from "@/components/pipeline/components/change-summary"
import { useDownstreamWithOutput } from "@/hooks/use-downstream-with-output"
import type { DraftPersistence } from "./pageview/draftStore"
import { useVariant } from "@/components/app/lab/variants"
import { ApiError } from "@/api/client"
import { rebaseDraft } from "@/lib/rebase-draft"

export type ItemPatch<TItem> = Partial<TItem> | ((item: TItem) => TItem)

export interface DocumentEditsOptions<TDoc, TItem, TGuard = undefined, TResult = unknown> {
  id: string
  stage: StageName
  doc: TDoc | null | undefined
  versionKey: string
  getItems: (doc: TDoc) => TItem[]
  setItems: (doc: TDoc, items: TItem[]) => TDoc
  keyOf: (item: TItem) => string
  isEqual?: (a: TItem, b: TItem) => boolean
  classifyChanged?: (before: TItem, after: TItem) => ChangeKind
  noun: EntityNoun
  /**
   * The edit guard of `doc` as the query has it (its version, source signature…). It is captured with the document
   * at the first edit, never from a later refetch, and handed to `save`, so a save made against stale data is
   * rejected by the server (409) instead of overwriting newer output.
   */
  guard?: TGuard
  /** Writes `next` (the edited items on the document the edits were made against) under `guard`. */
  save: (next: TDoc, guard: TGuard) => Promise<TResult>
  /** The guard after a successful save (e.g. its new version): edits still waiting are saved against it. */
  acknowledge?: (guard: TGuard, result: TResult) => TGuard
  afterSave?: () => Promise<unknown> | void
  /**
   * Develop's save conflicts (`useGuardedDraft`): reads what the book has now after a rejected save (409) and puts it in
   * the query. The edits are then moved onto it; where both sides changed the same value, `conflict` asks which to keep.
   * Without it a rejected save only says so, and Discard shows the newer document.
   */
  reload?: () => Promise<{ doc: TDoc; guard: TGuard }>
  rebase?: typeof rebaseDraft<TDoc>
  locked?: boolean
  lockedReason?: string
  scope?: FloatingSaveScope
  accent?: string
  autoSave?: boolean
  /** Keep the Save / Discard bar even where the lab view saves on its own (Quizzes · Idea 3). */
  manualSave?: boolean
  keepDraft?: DraftPersistence<TItem>
}

/** The last saved change, kept until the next edit so the save tick can offer Undo (results view a/b, design §2.4). */
export interface LastChange {
  at: number
  kind: "saved" | "removed"
  undo: () => void
}

export interface DocumentConflict {
  paths: string[]
  resolve: (choice: "draft" | "latest") => void
}

export interface DocumentEdits<TItem> {
  items: TItem[]
  /** Someone else's save changed the same values: nothing is saved until one side is picked. */
  conflict: DocumentConflict | null
  /** The last change saved in this session, while Undo is still offered. */
  lastChange?: LastChange | null
  dirty: boolean
  saving: boolean
  saveError: Error | null
  editedKeys: ReadonlySet<string>
  update: (key: string, patch: ItemPatch<TItem>) => void
  /**
   * At the end, or after `after`. To put a removed item back, `after` is the keys that were before it, nearest first:
   * it goes after the first one still there, or to the start.
   */
  insert: (item: TItem, after?: string | readonly string[]) => void
  remove: (key: string) => void
  discard: () => void
  save: () => Promise<void>
}

const NO_KEYS: ReadonlySet<string> = new Set()

function nextTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function applyPatch<TItem>(item: TItem, patch: ItemPatch<TItem>): TItem {
  return typeof patch === "function" ? patch(item) : { ...item, ...patch }
}

export function useDocumentEdits<TDoc, TItem, TGuard = undefined, TResult = unknown>({
  id,
  stage,
  doc,
  versionKey,
  getItems,
  setItems,
  keyOf,
  isEqual = stableEqual,
  classifyChanged,
  noun,
  guard,
  save: persist,
  acknowledge,
  afterSave,
  reload,
  rebase = rebaseDraft,
  locked = false,
  lockedReason,
  scope,
  keepDraft,
  accent,
  autoSave: autoSaveOption = false,
  manualSave = false,
}: DocumentEditsOptions<TDoc, TItem, TGuard, TResult>): DocumentEdits<TItem> {
  const { t } = useLingui()
  // Lab `resultsview` "page": every edit saves on its own (the floating bar only appears for a save that failed).
  const resultsView = useVariant("resultsview")
  const autoSave = !manualSave && (autoSaveOption || resultsView !== "current")
  const resetStages = useDownstreamWithOutput(stage)
  const [draft, setDraft] = useState<TItem[] | null>(() => keepDraft?.read() ?? null)
  const keepDraftRef = useRef(keepDraft)
  keepDraftRef.current = keepDraft
  useEffect(() => {
    keepDraftRef.current?.write(draft)
  }, [draft])
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<Error | null>(null)
  const [savedBase, setSavedBase] = useState<TItem[] | null>(null)
  const [clash, setClash] = useState<{ mine: TDoc; latest: TDoc; paths: string[] } | null>(null)
  const clashRef = useRef(clash)
  clashRef.current = clash
  const inFlight = useRef<TItem[] | null>(null)
  const lastSaved = useRef<TItem[] | null>(null)
  const changedRef = useRef(false)

  // The document the current draft's edits were made against (the save's guard), and the one this session's last
  // save produced, which stands in for the server's until that version's refetch lands.
  const editBase = useRef<{ doc: TDoc | null; guard: TGuard } | null>(null)
  const acknowledged = useRef<{ guard: TGuard } | null>(null)

  const [lastVersionKey, setLastVersionKey] = useState(versionKey)
  if (lastVersionKey !== versionKey) {
    setLastVersionKey(versionKey)
    acknowledged.current = null
    setSavedBase(null)
    if (draft === null || draft === inFlight.current || draft === lastSaved.current || !changedRef.current) {
      setDraft(null)
      setSaveError(null)
    }
  }

  const keepKey = keepDraft?.key ?? null
  const [restoredFrom, setRestoredFrom] = useState(keepKey)
  if (restoredFrom !== keepKey) {
    setRestoredFrom(keepKey)
    const saved = draft === null ? (keepDraft?.read() ?? null) : null
    if (saved) setDraft(saved)
  }

  const docItems = useMemo(() => (doc ? getItems(doc) : []), [doc, getItems])
  const serverItems = savedBase ?? docItems
  const versionRef = useRef(versionKey)
  versionRef.current = versionKey
  const serverRef = useRef(serverItems)
  serverRef.current = serverItems
  const lockedRef = useRef(locked)
  lockedRef.current = locked
  const draftRef = useRef(draft)
  draftRef.current = draft

  const items = draft ?? serverItems

  const { label, labelKey, hasChanges } = usePendingChanges({
    prev: serverItems,
    next: draft,
    keyOf,
    isEqual,
    classifyChanged,
    noun,
  })
  const dirty = draft !== null && hasChanges
  changedRef.current = dirty
  if (draft !== null && !hasChanges && !saving) setDraft(null)

  const editedKeys = useMemo(() => {
    if (!draft) return NO_KEYS
    const before = new Map(serverItems.map((item) => [keyOf(item), item]))
    const keys = new Set<string>()
    for (const item of draft) {
      const key = keyOf(item)
      const original = before.get(key)
      if (!original || !isEqual(original, item)) keys.add(key)
    }
    return keys
  }, [draft, serverItems, keyOf, isEqual])

  const docRef = useRef(doc)
  docRef.current = doc
  const guardRef = useRef(guard as TGuard)
  guardRef.current = guard as TGuard
  const startDraft = useCallback(() => {
    if (draftRef.current !== null) return
    editBase.current = { doc: docRef.current ?? null, guard: acknowledged.current ? acknowledged.current.guard : guardRef.current }
  }, [])

  const [lastSnapshot, setLastSnapshot] = useState<{ at: number; kind: "saved" | "removed"; before: TItem[] } | null>(null)
  const mutate = useCallback((apply: (items: TItem[]) => TItem[]) => {
    if (lockedRef.current) return
    setLastSnapshot(null)
    startDraft()
    setDraft((previous) => apply(previous ?? serverRef.current))
  }, [startDraft])

  const update = useCallback(
    (key: string, patch: ItemPatch<TItem>) =>
      mutate((list) => list.map((item) => (keyOf(item) === key ? applyPatch(item, patch) : item))),
    [mutate, keyOf],
  )

  const insert = useCallback(
    (item: TItem, after?: string | readonly string[]) => {
      const key = keyOf(item)
      const current = draftRef.current ?? serverRef.current
      if (current.some((entry) => keyOf(entry) === key)) {
        if (import.meta.env.DEV) console.error(`useDocumentEdits: duplicate key "${key}" inserted`)
        return
      }
      mutate((list) => {
        const keys = list.map(keyOf)
        const near = (typeof after === "string" ? [after] : after)?.find((candidate) => keys.includes(candidate))
        if (near === undefined && !Array.isArray(after)) return [...list, item]
        const index = near === undefined ? -1 : keys.indexOf(near)
        return [...list.slice(0, index + 1), item, ...list.slice(index + 1)]
      })
    },
    [mutate, keyOf],
  )

  const remove = useCallback(
    (key: string) => mutate((list) => list.filter((item) => keyOf(item) !== key)),
    [mutate, keyOf],
  )

  const discard = useCallback(() => {
    setDraft(null)
    setSaveError(null)
    setClash(null)
  }, [])

  /** A rejected save: moves the edits onto what the book has now. True when nothing overlaps, so they can be saved again. */
  const moveOntoLatest = useCallback(
    async (base: TDoc, baseGuard: TGuard): Promise<boolean> => {
      if (!reload) return false
      // The refetch brings a new version: these edits are no longer the ones being saved, so it must not drop them.
      inFlight.current = null
      const latest = await reload()
      const current = draftRef.current
      // Discarded meanwhile, or rejected for something a newer version does not explain: only the error is left.
      if (!current || stableEqual(latest.guard, baseGuard)) return false
      const draftDoc = setItems(base, current)
      const mine = rebase(base, draftDoc, latest.doc)
      editBase.current = latest
      acknowledged.current = null
      draftRef.current = getItems(mine.value)
      setDraft(draftRef.current)
      if (mine.conflicts.length === 0) return true
      setClash({ mine: mine.value, latest: rebase(base, draftDoc, latest.doc, "latest").value, paths: mine.conflicts })
      return false
    },
    [reload, rebase, setItems, getItems],
  )

  const resolveConflict = useCallback(
    (choice: "draft" | "latest") => {
      if (!clash) return
      // Edits typed since the conflict appeared are kept on top of the choice.
      const typed = setItems(clash.mine, draftRef.current ?? getItems(clash.mine))
      const next = rebase(clash.mine, typed, choice === "draft" ? clash.mine : clash.latest, choice).value
      setDraft(getItems(next))
      setClash(null)
      setSaveError(null)
    },
    [clash, rebase, setItems, getItems],
  )

  // Undo stays until the next edit (results review: not only 6 s); a new edit replaces it.

  const saveOnce = useCallback(
    async (pending: TItem[]) => {
      const base = editBase.current?.doc ?? docRef.current
      const baseGuard = editBase.current ? editBase.current.guard : guardRef.current
      if (!base) return
      const before = serverRef.current
      inFlight.current = pending
      const startedOn = versionRef.current
      setSaving(true)
      setSaveError(null)
      try {
        const result = await persist(setItems(base, pending), baseGuard)
        // Edits typed while this save was in flight are saved next, against what this one wrote; so is the next
        // edit until the refetch of this save lands (a new version key).
        const savedGuard = acknowledge ? acknowledge(baseGuard, result) : null
        acknowledged.current = acknowledge ? { guard: savedGuard as TGuard } : null
        editBase.current = acknowledge ? { doc: setItems(base, pending), guard: savedGuard as TGuard } : null
        lastSaved.current = pending
        setLastSnapshot({ at: Date.now(), kind: pending.length < before.length ? "removed" : "saved", before })
        await afterSave?.()
        if (versionRef.current === startedOn) setSavedBase(pending)
        setDraft((current) => (current === pending ? null : current))
      } catch (error) {
        let failure = error instanceof Error ? error : new Error(String(error))
        if (error instanceof ApiError && error.status === 409) {
          try {
            // Nothing overlaps: a screen that saves on its own goes on by itself, the others keep the message and their Save.
            if ((await moveOntoLatest(base, baseGuard)) && autoSave) return
          } catch (reloadError) {
            failure = reloadError instanceof Error ? reloadError : new Error(String(reloadError))
          }
        }
        setSaveError(failure)
        throw failure
      } finally {
        inFlight.current = null
        setSaving(false)
      }
    },
    [persist, setItems, afterSave, acknowledge, moveOntoLatest, autoSave],
  )

  const chain = useRef<Promise<void> | null>(null)
  const save = useCallback((): Promise<void> => {
    if (clashRef.current) return Promise.reject(new Error(t`Resolve conflicting edits before saving`))
    const previous = chain.current
    const start = (): Promise<void> => {
      const pending = draftRef.current
      if (!pending || pending === lastSaved.current || clashRef.current) return Promise.resolve()
      return saveOnce(pending)
    }
    const run = previous ? previous.catch(() => undefined).then(nextTick).then(start) : start()
    chain.current = run
    run
      .catch(() => undefined)
      .finally(() => {
        if (chain.current === run) chain.current = null
      })
    return run
  }, [saveOnce, t])

  useEffect(() => {
    if (!autoSave || !dirty || saving || locked || saveError || clash) return
    const timer = setTimeout(() => void save().catch(() => undefined), 120)
    return () => clearTimeout(timer)
  }, [autoSave, dirty, saving, locked, saveError, clash, draft, save])

  useFloatingSave({
    id,
    stage,
    resetStages,
    dirty: autoSave ? dirty && saveError !== null : dirty,
    saving,
    label,
    labelKey,
    onSave: save,
    onSaveStay: save,
    onDiscard: discard,
    saveDisabledReason: clash
      ? t`Resolve conflicting edits before saving`
      : locked ? (lockedReason ?? t`Editing is paused while this stage runs.`) : undefined,
    scope,
    accent,
  })

  // Undo saves the snapshot from before the last change again, as a new version.
  const lastChange = useMemo<LastChange | null>(
    () =>
      lastSnapshot
        ? {
            at: lastSnapshot.at,
            kind: lastSnapshot.kind,
            undo: () => {
              setLastSnapshot(null)
              startDraft()
              setDraft(lastSnapshot.before)
            },
          }
        : null,
    [lastSnapshot, startDraft],
  )

  const paths = clash?.paths
  const conflict = useMemo<DocumentConflict | null>(() => (paths ? { paths, resolve: resolveConflict } : null), [paths, resolveConflict])

  return { items, conflict, dirty, saving, saveError, editedKeys, update, insert, remove, discard, save, lastChange }
}
