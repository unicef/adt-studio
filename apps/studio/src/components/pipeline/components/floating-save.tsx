import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react"
import type { LucideIcon } from "lucide-react"
import { STAGE_ORDER, type StageName } from "@adt/types"
import { useLingui } from "@lingui/react/macro"
import { FloatingSaveBar } from "./FloatingSaveBar"

/**
 * Pill used inside the floating save bar to describe a pending change
 * (icon + short label). Shared so every stage's "unsaved" detail looks the
 * same as the storyboard editor's category chips.
 */
export function PendingChip({
  icon: Icon,
  children,
}: {
  icon: LucideIcon
  children: ReactNode
}) {
  return (
    <span className="adt-pill-chip inline-flex items-center gap-1 rounded bg-muted/70 px-2 py-0.5 text-[11px] font-medium text-foreground overflow-hidden whitespace-nowrap">
      <Icon className="h-3 w-3 text-muted-foreground" />
      {children}
    </span>
  )
}

/**
 * Thrown by a save handler when the user declined the action (for example by
 * cancelling a re-run confirmation). Nothing failed, so no error is shown; the
 * rejection only keeps UnsavedChangesGuard from leaving the page.
 */
export class SaveNotConfirmedError extends Error {}

// Save failures whose surface already shows them (an inline error or a toast).
// The error object itself is marked, so callers that inspect it still see the
// original (for example an ApiError with its status).
const reportedFailures = new WeakSet<object>()

/**
 * Mark a save failure as already shown by its own surface, and return it. The
 * bar then adds no second message. The rejection still keeps
 * UnsavedChangesGuard on the page, and its dialog still shows the message,
 * because the surface's own one sits behind the dialog.
 */
export function markSaveFailureReported<T>(cause: T): T {
  if (typeof cause === "object" && cause !== null) reportedFailures.add(cause)
  return cause
}

export function isSaveFailureReported(cause: unknown): boolean {
  return typeof cause === "object" && cause !== null && reportedFailures.has(cause)
}

/** Await a save whose surface reports its own failure, marking the rejection. */
export async function reportedBySurface<T>(save: T | Promise<T>): Promise<T> {
  try {
    return await save
  } catch (cause) {
    throw markSaveFailureReported(cause)
  }
}

/** The message to show for a rejected save, or null when nothing failed. */
export function saveErrorMessage(cause: unknown): string | null {
  if (cause instanceof SaveNotConfirmedError) return null
  return cause instanceof Error ? cause.message : String(cause)
}

/**
 * A single pending-save surface (a stage header picker, a captions page, the
 * storyboard section editor, …). Each registers with the provider; the host
 * renders ONE shared FloatingSaveBar that either mirrors the lone dirty entry
 * or aggregates several into a Save all / Discard all bar. This keeps
 * multi-picker surfaces (the captions gallery) from stacking N identical bars
 * at the same fixed position.
 */
export interface FloatingSaveEntry {
  id: string
  dirty: boolean
  saving: boolean
  label?: ReactNode
  stage?: StageName
  /** Completed downstream stages that this save will invalidate. */
  resetStages?: StageName[]
  onSave?: () => void | Promise<void>
  onSaveAndRerun?: () => void | Promise<void>
  /**
   * Apply the pending changes without navigating. Awaited by
   * UnsavedChangesGuard's "Save & leave" — MUST reject when the save fails so
   * the guard keeps the user on the page instead of discarding their edits.
   * Settings surfaces additionally queue a re-run here, which is why the
   * dialog's re-run wording keys off `onSaveAndRerun`, not this.
   */
  onSaveStay?: () => void | Promise<void>
  /**
   * False when `onSaveStay` only saves although the bar offers a re-run (the
   * run needs a confirmation the leave dialog cannot show, or is unavailable).
   * The leave dialog then words its action as a plain save. Defaults to true.
   */
  rerunOnLeave?: boolean
  /** The save-and-run button's name when the surface names what its run does
   * (Extract re-runs). Defaults to "Save & Re-run". */
  rerunLabel?: string
  onReset?: () => void
  onDiscard?: () => void
  saveDisabledReason?: string
  rerunDisabledReason?: string
  resetDisabledReason?: string
  /**
   * Primitive that changes when `label` content changes. Required only for
   * entries with a dynamic label (e.g. storyboard's category chips) so the bar
   * re-renders; entries with a static label can omit it.
   */
  labelKey?: string
}

/** Fields whose change must re-render the host (label content excluded — see labelKey). */
function signature(e: FloatingSaveEntry): string {
  return [
    e.dirty ? "1" : "0",
    e.saving ? "1" : "0",
    e.onSave ? "1" : "0",
    e.onSaveAndRerun ? "1" : "0",
    e.onSaveStay ? "1" : "0",
    e.rerunOnLeave === false ? "0" : "1",
    e.rerunLabel ?? "",
    e.onReset ? "1" : "0",
    e.saveDisabledReason ?? "",
    e.rerunDisabledReason ?? "",
    e.resetDisabledReason ?? "",
    e.labelKey ?? "",
    e.stage ?? "",
    e.resetStages?.join(",") ?? "",
  ].join("|")
}

class FloatingSaveStore {
  private entries = new Map<string, FloatingSaveEntry>()
  private sigs = new Map<string, string>()
  private listeners = new Set<() => void>()
  private version = 0
  private error: string | null = null

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  getVersion = () => this.version

  get(id: string) {
    return this.entries.get(id)
  }

  /** Live dirty entries, read fresh at host render time. */
  active(): FloatingSaveEntry[] {
    return [...this.entries.values()].filter((e) => e.dirty)
  }

  /** The last rejected save from the bar, until the next attempt or a clean bar. */
  getError() {
    return this.error
  }

  setError(error: string | null) {
    if (this.error === error) return
    this.error = error
    this.bump()
  }

  upsert(entry: FloatingSaveEntry) {
    this.entries.set(entry.id, entry)
    const sig = signature(entry)
    if (this.sigs.get(entry.id) !== sig) {
      this.sigs.set(entry.id, sig)
      this.clearStaleError()
      this.bump()
    }
  }

  remove(id: string) {
    const existed = this.entries.delete(id)
    this.sigs.delete(id)
    if (existed) {
      this.clearStaleError()
      this.bump()
    }
  }

  /** An error belongs to pending edits; drop it once nothing is unsaved. */
  private clearStaleError() {
    if (this.error !== null && this.active().length === 0) this.error = null
  }

  private bump() {
    this.version += 1
    this.listeners.forEach((fn) => fn())
  }
}

const FloatingSaveContext = createContext<FloatingSaveStore | null>(null)

export function FloatingSaveProvider({ children }: { children: ReactNode }) {
  const ref = useRef<FloatingSaveStore | null>(null)
  if (!ref.current) ref.current = new FloatingSaveStore()
  const store = ref.current
  return (
    <FloatingSaveContext.Provider value={store}>
      {children}
      <FloatingSaveHost store={store} />
    </FloatingSaveContext.Provider>
  )
}

interface BarProps {
  label?: ReactNode
  saving: boolean
  onSave?: () => void
  onSaveAndRerun?: () => void
  rerunLabel?: string
  onReset?: () => void
  onDiscard?: () => void
  saveDisabledReason?: string
  rerunDisabledReason?: string
  resetDisabledReason?: string
  error?: string
}

const EXIT_MS = 200

function FloatingSaveHost({ store }: { store: FloatingSaveStore }) {
  const { t } = useLingui()
  useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion)

  const entries = store.active()
  const present = entries.length > 0
  const error = store.getError()

  // Run a save action and report its rejection in the bar. The action is
  // called synchronously so its pending state shows in the same event.
  const attempt = (action: () => unknown) => {
    store.setError(null)
    void new Promise((resolve) => resolve(action())).catch((cause: unknown) => {
      if (isSaveFailureReported(cause)) return
      store.setError(saveErrorMessage(cause))
    })
  }

  // Build the bar props while present. Callbacks indirect through the store so
  // they're never stale, even when the host hasn't re-rendered since a consumer
  // swapped its handler closure.
  let barProps: BarProps | null = null
  if (entries.length === 1) {
    const e = entries[0]
    barProps = {
      label: e.label,
      saving: e.saving,
      onSave: e.onSave
        ? () => attempt(() => store.get(e.id)?.onSave?.())
        : undefined,
      onSaveAndRerun: e.onSaveAndRerun
        ? () => attempt(() => store.get(e.id)?.onSaveAndRerun?.())
        : undefined,
      onReset: e.onReset ? () => store.get(e.id)?.onReset?.() : undefined,
      onDiscard: e.onDiscard
        ? () => {
            store.setError(null)
            store.get(e.id)?.onDiscard?.()
          }
        : undefined,
      rerunLabel: e.rerunLabel,
      saveDisabledReason: e.saveDisabledReason,
      rerunDisabledReason: e.rerunDisabledReason,
      resetDisabledReason: e.resetDisabledReason,
    }
  } else if (entries.length > 1) {
    barProps = {
      label: (
        <span className="text-[11px] font-medium text-foreground">
          {t`${entries.length} items with unsaved changes`}
        </span>
      ),
      saving: entries.some((e) => e.saving),
      onSave: entries.some((e) => e.onSave)
        ? () =>
            attempt(async () => {
              // Every surface saves; show the first failure its own surface
              // has not already reported.
              const results = await Promise.allSettled(
                store.active().map((e) => new Promise((resolve) => resolve(e.onSave?.()))),
              )
              const failed = results.filter((r) => r.status === "rejected")
              const unreported = failed.find((r) => !isSaveFailureReported(r.reason))
              if (failed.length > 0) throw (unreported ?? failed[0]).reason
            })
        : undefined,
      onDiscard: entries.some((e) => e.onDiscard)
        ? () => {
            store.setError(null)
            store.active().forEach((e) => e.onDiscard?.())
          }
        : undefined,
      saveDisabledReason: entries.find((e) => e.saveDisabledReason)?.saveDisabledReason,
    }
  }

  if (barProps && error) barProps.error = t`Save failed: ${error}`

  // Presence: keep the bar mounted through its exit animation after it clears.
  const lastProps = useRef<BarProps | null>(null)
  if (barProps) lastProps.current = barProps
  const [mounted, setMounted] = useState(present)
  useEffect(() => {
    if (present) {
      setMounted(true)
      return
    }
    const id = window.setTimeout(() => setMounted(false), EXIT_MS)
    return () => window.clearTimeout(id)
  }, [present])

  if (!mounted || !lastProps.current) return null
  return <FloatingSaveBar {...lastProps.current} closing={!present} />
}

const noopSubscribe = () => () => {}

/**
 * Whether any registered surface currently has unsaved changes. Reactive —
 * re-renders when the dirty set changes. Returns false outside a provider.
 */
export function useHasUnsavedChanges(): boolean {
  const store = useContext(FloatingSaveContext)
  const subscribe = store ? store.subscribe : noopSubscribe
  const getSnapshot = () => (store ? store.active().length > 0 : false)
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export interface FloatingSaveDirtyEntry {
  id: string
  stage?: StageName
  label?: ReactNode
}

export function useFloatingSaveDirtyEntries(): FloatingSaveDirtyEntry[] {
  const store = useContext(FloatingSaveContext)
  useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getVersion : () => 0,
    store ? store.getVersion : () => 0,
  )
  if (!store) return []
  return store.active().map((e) => ({ id: e.id, stage: e.stage, label: e.label }))
}

export interface FloatingSaveLeaveAction {
  canSave: boolean
  willRerun: boolean
  /** The lone surface's name for its save-and-run, when it has one. */
  rerunLabel?: string
  resetStages: StageName[]
  saveAndStay: () => Promise<void>
}

export function useFloatingSaveLeaveAction(): FloatingSaveLeaveAction {
  const store = useContext(FloatingSaveContext)
  useSyncExternalStore(
    store ? store.subscribe : () => () => {},
    store ? store.getVersion : () => 0,
    store ? store.getVersion : () => 0,
  )
  const entries = store ? store.active() : []
  const canSave =
    entries.length > 0 &&
    entries.every((e) => !e.saveDisabledReason && (e.onSaveStay || e.onSave))
  const willRerun = entries.some((e) => e.onSaveAndRerun && e.rerunOnLeave !== false)
  const rerunLabel = willRerun && entries.length === 1 ? entries[0].rerunLabel : undefined
  const resetStageSet = new Set(entries.flatMap((e) => e.resetStages ?? []))
  const resetStages = STAGE_ORDER.filter((stage) => resetStageSet.has(stage))
  const saveAndStay = async () => {
    if (!store) return
    await Promise.all(
      store.active().map((e) => Promise.resolve((e.onSaveStay ?? e.onSave)?.())),
    )
  }
  return { canSave, willRerun, rerunLabel, resetStages, saveAndStay }
}

/**
 * Register an editable surface's pending-save state with the shared floating
 * bar. Pass a stable `id`. When `dirty` is false the entry contributes nothing.
 * Safe to call without a provider (no-op) so isolated views still render.
 */
export function useFloatingSave(entry: FloatingSaveEntry) {
  const store = useContext(FloatingSaveContext)
  const { id } = entry

  // Re-register the latest entry (fresh callbacks/label) on every render.
  useEffect(() => {
    store?.upsert(entry)
  })

  // Unregister on unmount or when the id changes.
  useEffect(() => {
    if (!store) return
    return () => store.remove(id)
  }, [store, id])
}
