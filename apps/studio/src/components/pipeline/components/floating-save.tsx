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
  onSaveAndRerun?: () => void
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
  /** Prepared Settings action identity; changes refresh the existing leave surface before Save. */
  leaveActionKey?: string
  /** The save-and-run button's name when the surface names what its run does
   * (Extract re-runs). Defaults to "Save & Re-run". */
  rerunLabel?: string
  onReset?: () => void
  /** Returns false when the surface refuses to discard now (e.g. during a restore). */
  onDiscard?: () => void | boolean
  saveDisabledReason?: string
  /** Saving alone is not possible, only saving and running again (a new layout needs every page built again). */
  saveNeedsRunReason?: string
  rerunDisabledReason?: string
  resetDisabledReason?: string
  /**
   * Primitive that changes when `label` content changes. Required only for
   * entries with a dynamic label (e.g. storyboard's category chips) so the bar
   * re-renders; entries with a static label can omit it.
   */
  labelKey?: string
  scope?: FloatingSaveScope
  accent?: string
  /**
   * false: the surface shows its own save state (the Sectioning page view's check bar), so the floating bar stays
   * hidden; the entry still guards navigation with its unsaved changes.
   */
  bar?: boolean
  /** Saved once the other entries are: they write the whole book config from the copy they opened with. */
  last?: boolean
}

export interface FloatingSaveScope {
  page?: string
  language?: string
  /** The change belongs to the new Storyboard workspace: lost on the way to any other screen of the book. */
  workspace?: boolean
  /** The change belongs to the page open in the new Storyboard, and going to another page would lose it. */
  storyboardPage?: boolean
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
    e.leaveActionKey ?? "",
    e.onReset ? "1" : "0",
    e.saveDisabledReason ?? "",
    e.saveNeedsRunReason ?? "",
    e.rerunDisabledReason ?? "",
    e.resetDisabledReason ?? "",
    e.labelKey ?? "",
    e.stage ?? "",
    e.resetStages?.join(",") ?? "",
    e.scope?.page ?? "",
    e.scope?.language ?? "",
    e.accent ?? "",
    e.bar === false ? "0" : "1",
  ].join("|")
}

class FloatingSaveStore {
  private entries = new Map<string, FloatingSaveEntry>()
  private sigs = new Map<string, string>()
  private listeners = new Set<() => void>()
  private version = 0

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

  upsert(entry: FloatingSaveEntry) {
    this.entries.set(entry.id, entry)
    const sig = signature(entry)
    if (this.sigs.get(entry.id) !== sig) {
      this.sigs.set(entry.id, sig)
      this.bump()
    }
  }

  remove(id: string) {
    const existed = this.entries.delete(id)
    this.sigs.delete(id)
    if (existed) this.bump()
  }

  /** The question asked on leaving is on screen. */
  leaving = false
  setLeaving(leaving: boolean) {
    if (this.leaving === leaving) return
    this.leaving = leaving
    this.bump()
  }

  private bump() {
    this.version += 1
    this.listeners.forEach((fn) => fn())
  }
}

async function saveAll(entries: FloatingSaveEntry[], save: (entry: FloatingSaveEntry) => void | Promise<void>) {
  await Promise.all(entries.filter((e) => !e.last).map((e) => Promise.resolve(save(e))))
  for (const entry of entries.filter((e) => e.last)) await save(entry)
}

const FloatingSaveContext = createContext<FloatingSaveStore | null>(null)

export function FloatingSaveProvider({
  children,
  barClassName,
  hideBar = false,
}: {
  children: ReactNode
  /** Overrides the bar's placement — hosts that own the bottom of the screen. */
  barClassName?: string
  /** The host draws its own save controls (the step settings dialog's footer, see useFloatingSaveFooter). */
  hideBar?: boolean
}) {
  const ref = useRef<FloatingSaveStore | null>(null)
  if (!ref.current) ref.current = new FloatingSaveStore()
  const store = ref.current
  return (
    <FloatingSaveContext.Provider value={store}>
      {children}
      {!hideBar && <FloatingSaveHost store={store} className={barClassName} />}
    </FloatingSaveContext.Provider>
  )
}

interface BarProps {
  label?: ReactNode
  accent?: string
  saving: boolean
  onSave?: () => void
  onSaveAndRerun?: () => void
  rerunLabel?: string
  onReset?: () => void
  onDiscard?: () => void
  saveDisabledReason?: string
  rerunDisabledReason?: string
  resetDisabledReason?: string
}

const EXIT_MS = 200

function FloatingSaveHost({
  store,
  className,
}: {
  store: FloatingSaveStore
  className?: string
}) {
  const { t } = useLingui()
  useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion)

  const entries = store.active().filter((e) => e.bar !== false)
  const present = entries.length > 0

  // Build the bar props while present. Callbacks indirect through the store so
  // they're never stale, even when the host hasn't re-rendered since a consumer
  // swapped its handler closure.
  let barProps: BarProps | null = null
  if (entries.length === 1) {
    const e = entries[0]
    barProps = {
      label: e.label,
      accent: e.accent,
      saving: e.saving,
      onSave: e.onSave
        ? () => {
            void Promise.resolve(store.get(e.id)?.onSave?.()).catch(() => {})
          }
        : undefined,
      onSaveAndRerun: e.onSaveAndRerun ? () => store.get(e.id)?.onSaveAndRerun?.() : undefined,
      rerunLabel: e.rerunLabel,
      onReset: e.onReset ? () => store.get(e.id)?.onReset?.() : undefined,
      onDiscard: e.onDiscard ? () => store.get(e.id)?.onDiscard?.() : undefined,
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
      accent: entries.find((e) => e.accent)?.accent,
      saving: entries.some((e) => e.saving),
      onSave: entries.some((e) => e.onSave)
        ? () => {
            void Promise.all(
              store.active().map((e) => Promise.resolve(e.onSave?.())),
            ).catch(() => {})
          }
        : undefined,
      onDiscard: entries.some((e) => e.onDiscard)
        ? () => store.active().forEach((e) => e.onDiscard?.())
        : undefined,
      saveDisabledReason: entries.find((e) => e.saveDisabledReason)?.saveDisabledReason,
    }
  }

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

  const lifted = present && !!barProps?.accent
  useEffect(() => {
    if (!lifted) return
    const root = document.documentElement
    root.setAttribute("data-save-bar", "")
    return () => root.removeAttribute("data-save-bar")
  }, [lifted])

  if (!mounted || !lastProps.current) return null
  return <FloatingSaveBar {...lastProps.current} className={className} closing={!present} />
}

const noopSubscribe = () => () => {}

/** The leave question is on screen: a surface that saves on its own holds its own question meanwhile. */
export function useLeaveQuestionOpen(): boolean {
  const store = useContext(FloatingSaveContext)
  const getSnapshot = () => store?.leaving ?? false
  return useSyncExternalStore(store ? store.subscribe : noopSubscribe, getSnapshot, getSnapshot)
}

export function useReportLeaveQuestion(open: boolean) {
  const store = useContext(FloatingSaveContext)
  useEffect(() => {
    store?.setLeaving(open)
    return () => store?.setLeaving(false)
  }, [store, open])
}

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
  scope?: FloatingSaveScope
}

export function useFloatingSaveDirtyEntries(): FloatingSaveDirtyEntry[] {
  const store = useContext(FloatingSaveContext)
  useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getVersion : () => 0,
    store ? store.getVersion : () => 0,
  )
  if (!store) return []
  return store.active().map((e) => ({ id: e.id, stage: e.stage, label: e.label, scope: e.scope }))
}

export interface FloatingSaveLeaveAction {
  actionKey: string
  disabledReason?: string
  canSave: boolean
  willRerun: boolean
  /** The lone surface's name for its save-and-run, when it has one. */
  rerunLabel?: string
  resetStages: StageName[]
  saveAndStay: () => Promise<void>
  /** Every dirty surface can discard in place (a same-page leave keeps it mounted). */
  canDiscard: boolean
  /** False when any surface refused; its draft is still dirty. */
  discardAll: () => boolean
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
    entries.every((e) => !e.saveDisabledReason && !e.saveNeedsRunReason && (e.onSaveStay || e.onSave))
  const willRerun = entries.some((e) => e.onSaveAndRerun && e.rerunOnLeave !== false)
  const rerunLabel = willRerun && entries.length === 1 ? entries[0].rerunLabel : undefined
  const resetStageSet = new Set(entries.flatMap((e) => e.resetStages ?? []))
  const resetStages = STAGE_ORDER.filter((stage) => resetStageSet.has(stage))
  const saveAndStay = async () => {
    if (!store) return
    await saveAll(store.active(), (e) => (e.onSaveStay ?? e.onSave)?.())
  }
  const canDiscard = entries.length > 0 && entries.every((e) => !!e.onDiscard)
  // Not transactional: every surface is asked in turn, so with several dirty
  // surfaces one refusing does not restore the others. Storyboard activity
  // sections can register an activity draft alongside the section editor.
  const discardAll = () => (store?.active() ?? []).map((e) => e.onDiscard?.()).every((result) => result !== false)
  return { canSave, willRerun, rerunLabel, resetStages, saveAndStay, canDiscard, discardAll, actionKey: entries.flatMap(e => e.leaveActionKey ? [e.leaveActionKey] : []).join("|"), disabledReason: entries.find(e => e.saveDisabledReason)?.saveDisabledReason ?? entries.find(e => e.saveNeedsRunReason)?.saveNeedsRunReason }
}

export interface FloatingSaveFooter {
  dirty: boolean
  saving: boolean
  /** Why Save can't run now (the first dirty entry's reason). */
  saveDisabledReason?: string
  /** Why Save alone can't run, though saving and running again can. */
  saveNeedsRunReason?: string
  /** Saves every dirty entry in place. Rejects when a save fails. */
  save: () => Promise<void>
  discard: () => void
}

/**
 * The provider's pending saves for a host that draws its own Save button (the step
 * settings dialog footer) instead of the floating bar. Reactive.
 */
export function useFloatingSaveFooter(): FloatingSaveFooter {
  const store = useContext(FloatingSaveContext)
  useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getVersion : () => 0,
    store ? store.getVersion : () => 0,
  )
  const entries = store ? store.active() : []
  return {
    dirty: entries.length > 0,
    saving: entries.some((e) => e.saving),
    saveDisabledReason: entries.find((e) => e.saveDisabledReason)?.saveDisabledReason,
    saveNeedsRunReason: entries.find((e) => e.saveNeedsRunReason)?.saveNeedsRunReason,
    save: async () => {
      if (!store) return
      await saveAll(store.active(), (e) => (e.onSave ?? e.onSaveStay)?.())
    },
    discard: () => {
      store?.active().forEach((e) => e.onDiscard?.())
    },
  }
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
