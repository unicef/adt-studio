import { useEffect, useMemo, useState, useRef, type ReactNode } from "react"
import {
  AudioLines,
  BookOpen,
  Check,
  ChevronDown,
  FileText,
  GitCompareArrows,
  HelpCircle,
  Image as ImageIcon,
  Languages,
  List,
  Loader2,
  type LucideIcon,
} from "lucide-react"
import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import { useLingui } from "@lingui/react/macro"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { STEP_TO_STAGE, type StageName, type StoryboardConsent } from "@adt/types"
import { api, ApiError } from "@/api/client"
import { toast } from "@/components/ui/sonner"
import { sectioningErrorCode, sectioningErrorMessage } from "@/lib/sectioning-error"
import type { VersionEntry } from "@/api/client"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { STAGES } from "../stage-config"
import { useFloatingSave, PendingChip, type FloatingSaveScope } from "./floating-save"
import { KIND_TEXT_CLASS } from "./change-summary"
import { LazyThumb, PreviewSkeleton, useReservedHeight } from "./LazyThumb"
import {
  VersionCompareDialog,
  diffCounts,
  type VersionDiffDescriptor,
} from "./VersionCompareDialog"
import {
  VersionPreviewCompareDialog,
  type VersionPreviewRenderOptions,
} from "./VersionPreviewCompareDialog"
import type { PreviewViewport } from "./preview-viewport"
import { storyboardVersionLabel, useStoryboardRestore } from "./StoryboardRestore"

const NEUTRAL_ACCENT = "#4b5563"
const HOVER_PREVIEW_MAX_HEIGHT = 376

export type VersionedStep =
  | "toc-generation"
  | "glossary"
  | "quiz-generation"
  | "text-catalog-translation"
  | "core-tts-catalog"
  | "easy-read"
  | "image-filtering"
  | "image-captioning"
  | "page-sectioning"
  | "web-rendering"
  | "element-audio"

type Variant = "header" | "muted"

interface StepStyling {
  variant: Variant
  triggerClass: string
}

const HEADER_TRIGGER = "bg-white/20 text-white hover:bg-white/30"
const MUTED_TRIGGER = "bg-muted hover:bg-muted/80"

const STEP_STYLING: Record<VersionedStep, StepStyling> = {
  "toc-generation": { variant: "header", triggerClass: HEADER_TRIGGER },
  glossary: { variant: "header", triggerClass: HEADER_TRIGGER },
  "quiz-generation": { variant: "header", triggerClass: HEADER_TRIGGER },
  "text-catalog-translation": { variant: "header", triggerClass: HEADER_TRIGGER },
  "core-tts-catalog": { variant: "header", triggerClass: HEADER_TRIGGER },
  "easy-read": { variant: "header", triggerClass: HEADER_TRIGGER },
  "web-rendering": { variant: "header", triggerClass: HEADER_TRIGGER },
  "image-filtering": { variant: "muted", triggerClass: MUTED_TRIGGER },
  "image-captioning": { variant: "muted", triggerClass: MUTED_TRIGGER },
  "page-sectioning": { variant: "muted", triggerClass: MUTED_TRIGGER },
  "element-audio": { variant: "muted", triggerClass: MUTED_TRIGGER },
}

/** Default pending-change descriptor shown in the floating save bar per step. */
const STEP_PENDING: Partial<
  Record<VersionedStep, { icon: LucideIcon; label: MessageDescriptor }>
> = {
  "toc-generation": { icon: List, label: msg`Table of contents` },
  glossary: { icon: BookOpen, label: msg`Glossary` },
  "quiz-generation": { icon: HelpCircle, label: msg`Quizzes` },
  "text-catalog-translation": { icon: Languages, label: msg`Translation` },
  "easy-read": { icon: FileText, label: msg`Easy Read` },
  "image-filtering": { icon: ImageIcon, label: msg`Image selection` },
  "image-captioning": { icon: ImageIcon, label: msg`Captions` },
  "element-audio": { icon: AudioLines, label: msg`Element audio` },
}

interface VersionPickerProps {
  step: VersionedStep
  itemId: string
  currentVersion: number | null
  /** The selected quiz version invalidates active output but retains history. */
  currentVersionInactive?: boolean
  saving: boolean
  dirty: boolean
  bookLabel: string
  /**
   * Called after a version is restored (pointer moved) so the parent can
   * refresh derived UI / clear any pending local edits. When provided, picking
   * a version performs a real restore (rollback) instead of the legacy
   * preview-as-pending-edit flow.
   */
  onRestored?: () => void
  /** Synchronously lock the owning editor for the restore and its refresh. */
  onRestoringChange?: (restoring: boolean) => boolean | void
  /** Legacy: load a version's data as a pending edit. Used by steps not yet
   *  migrated to restore (onRestored). Ignored when onRestored is set. */
  onPreview?: (data: unknown) => void
  /** Return the save promise so Save & leave waits and retains failed drafts. */
  onSave?: () => void | Promise<void>
  /** Navigation must reject if a save fails or a newer draft remains. */
  onSaveStay?: () => Promise<void>
  onDiscard: () => void
  saveDisabledReason?: string
  /**
   * Whether this picker contributes its dirty state to the shared
   * FloatingSaveBar (via the floating-save registry). Defaults to true. Set
   * false for views that register their own combined entry (e.g. the storyboard
   * section editor, which tracks multiple pending states under one bar). The
   * picker never falls back to inline Save/Discard buttons — Save/Discard
   * always live in the floating bar.
   */
  renderSaveBar?: boolean
  /**
   * Detail shown in the floating save bar (a PendingChip or chips). Overrides
   * the default per-step chip — use it to add context like a page number.
   */
  pendingLabel?: ReactNode
  /** Primitive that changes when pendingLabel content changes. */
  pendingLabelKey?: string
  pendingScope?: FloatingSaveScope
  confirmRestore?: (version: number) => Promise<boolean>
  /**
   * Renders a version's stored data as read-only visible content (scaling to
   * fit its container). When provided, the picker shows a thumbnail chip per
   * version plus a larger preview of the hovered version, instead of a plain
   * text list — used by steps whose content has a rendered form (e.g.
   * storyboard rendering). `onReady` fires once the content has loaded (drives
   * the loading skeletons). `opts.lite` requests a cheap render for the tiny
   * list chips (skip per-version Tailwind recompilation / heavy work); the
   * full-fidelity render is used for the hover preview and the compare dialog.
   */
  renderPreview?: (
    data: unknown,
    onReady?: () => void,
    opts?: VersionPreviewRenderOptions
  ) => ReactNode
  /** Initial synchronized viewport for visual comparison. */
  previewViewport?: PreviewViewport
  /** Stage-specific viewport change classifier for compare indicators. */
  getChangedPreviewViewports?: (
    currentData: unknown,
    selectedData: unknown
  ) => ReadonlySet<PreviewViewport>
  /**
   * Book-level list stages (glossary, TOC, quizzes, …) supply this instead of
   * renderPreview: the picker then shows a per-version change count vs the
   * current version and a Compare button that opens an item-level diff dialog.
   */
  diff?: VersionDiffDescriptor
  /**
   * Overrides the per-step trigger class. The defaults assume the classic
   * stage header (white-on-accent); surfaces that place the picker on a plain
   * background — the new pipeline's step toolbars — pass their own.
   */
  triggerClassName?: string
  triggerLabel?: string
}

export function VersionPicker({
  step,
  itemId,
  currentVersion,
  currentVersionInactive = false,
  saving,
  dirty,
  bookLabel,
  onRestored,
  onRestoringChange,
  onPreview,
  onSave,
  onSaveStay,
  onDiscard,
  saveDisabledReason,
  renderSaveBar = true,
  pendingLabel,
  pendingLabelKey,
  pendingScope,
  confirmRestore,
  renderPreview,
  previewViewport,
  getChangedPreviewViewports,
  diff,
  triggerClassName,
  triggerLabel,
}: VersionPickerProps) {
  const { t, i18n } = useLingui()
  const queryClient = useQueryClient()
  const styling = STEP_STYLING[step]
  const [open, setOpen] = useState(false)
  const [hoverCandidate, setHoverCandidate] = useState<number | null>(null)
  const [hovered, setHovered] = useState<number | null>(null)
  const [restoring, setRestoring] = useState(false)

  // History is fetched with every version's payload, so it is the priciest read
  // in this component. Keeping it in the query cache (instead of local state)
  // means reopening the popover — or opening a second picker for the same item
  // — paints from cache instantly and revalidates in the background, and a
  // restore's `["books", label]` invalidation refreshes it for free. staleTime
  // is pinned to 0 against the app-wide 5min default: a save mints a new
  // version, so a cached list is only ever a starting frame, never the answer.
  // The key carries the book/step/item, so a scope change never shows another
  // item's history.
  const history = useQuery({
    queryKey: ["books", bookLabel, "versions", step, itemId],
    queryFn: () => api.getVersionHistory(bookLabel, step, itemId, true, step === "quiz-generation"),
    enabled: open,
    staleTime: 0,
  })
  const versions = history.data?.versions ?? null
  const loadingVersions = history.isLoading
  const loadError = history.isError
  const scope = useMemo(() => ({ bookLabel, step, itemId }), [bookLabel, step, itemId])
  const scopeRef = useRef(scope)
  scopeRef.current = scope
  type RestoreOperation = {
    scope: typeof scope
    unlock: () => boolean | void
    /** Storyboard only: the editor lifetime this restore was accepted for. */
    lifetime?: number
    /** Storyboard only: the one own transition, base → restored target, after the refresh. */
    own?: { from: string; to: string }
  }
  const operationRef = useRef<RestoreOperation | null>(null)
  // Rendered editor lifetime (book/page/base/draft). The operation's own lock
  // (saving/restoring) is excluded, and so is its refresh moving the selection
  // from its base to its target; any other change, even back to equal values,
  // is a newer lifetime whose draft and selection an older restore never touches.
  const editorKey = JSON.stringify([bookLabel, step, itemId, currentVersion, dirty])
  const editorLifetime = useRef({ key: editorKey, epoch: 0 })
  if (editorLifetime.current.key !== editorKey) {
    const own = operationRef.current?.own
    const isOwn = own != null && own.from === editorLifetime.current.key && own.to === editorKey
    editorLifetime.current = { key: editorKey, epoch: editorLifetime.current.epoch + (isOwn ? 0 : 1) }
  }
  useEffect(() => {
    setRestoring(false)
    setOpen(false)
    return () => {
      const operation = operationRef.current
      if (operation?.scope === scope) {
        operationRef.current = null
        operation.unlock()
      }
    }
  }, [scope])
  // Reserve the first hovered preview's height for later ones so switching
  // versions doesn't grow the flyout from the skeleton up (same page ≈ same
  // height).
  const [previewPaneRef, previewHeight] = useReservedHeight<HTMLDivElement>(hovered != null)
  const [compareOpen, setCompareOpen] = useState(false)
  // The compare dialogs run their own diffing/preview hooks over every version,
  // so they stay unmounted until the user actually asks to compare. Latching
  // (rather than mirroring `compareOpen`) keeps the close animation intact.
  const [compareMounted, setCompareMounted] = useState(false)

  // Full storyboard previews trigger a Tailwind compilation. Delay mounting
  // until the pointer settles so moving across the version list does not start
  // one expensive request per row.
  useEffect(() => {
    if (hoverCandidate == null) {
      setHovered(null)
      return
    }
    const timer = window.setTimeout(() => setHovered(hoverCandidate), 180)
    return () => window.clearTimeout(timer)
  }, [hoverCandidate])

  const stepPending = STEP_PENDING[step]
  const defaultLabel = stepPending ? (
    <PendingChip icon={stepPending.icon}>{i18n._(stepPending.label)}</PendingChip>
  ) : undefined

  const stage: StageName =
    step === "text-catalog-translation"
      ? "translate"
      : step === "element-audio"
        ? "storyboard"
        : STEP_TO_STAGE[step]

  useFloatingSave({
    id: `${step}:${itemId}`,
    stage,
    dirty: dirty && renderSaveBar && currentVersion != null,
    saving: saving || restoring,
    label: pendingLabel ?? defaultLabel,
    labelKey: pendingLabelKey ?? step,
    onSave: () => { if (!operationRef.current) return onSave?.() },
    onSaveStay: async () => {
      if (operationRef.current) throw new Error(t`Please wait for the current operation to finish`)
      await (onSaveStay ?? onSave)?.()
    },
    onDiscard: () => { if (!operationRef.current) onDiscard() },
    saveDisabledReason: restoring ? t`Please wait for the current operation to finish` : saveDisabledReason,
    scope: pendingScope,
  })

  // Per-kind change counts vs current, precomputed once per version set (avoids
  // an O(versions × items) diff on every render while the popover is open).
  // Must stay above the early returns below so hook order is stable. `diff` is
  // intentionally not a dep: callers pass it as an inline object (new identity
  // each render) but its logic is structurally constant, so keying on the
  // version set is both correct and actually memoizes.
  const changeCounts = useMemo(() => {
    if (!diff || !versions) return null
    const currentData = versions.find((v) => v.version === currentVersion)?.data
    const m = new Map<number, { added: number; edited: number; removed: number; total: number }>()
    for (const v of versions) {
      if (v.version !== currentVersion) m.set(v.version, diffCounts(diff, currentData, v.data))
    }
    return m
  }, [versions, currentVersion])

  // Roll back to an existing version: move the pointer (no new version) and
  // refresh. Shared by the list rows and the compare dialog. A web-rendering
  // restore only runs with its exact base and fresh page-local consent.
  const restoreTo = async (version: number, baseVersion: number | null = currentVersion, storyboardConsent?: StoryboardConsent) => {
    if (baseVersion == null || (step === "web-rendering") !== !!storyboardConsent) return
    if (saving || operationRef.current || onRestoringChange?.(true) === false) return
    const operation: RestoreOperation = storyboardConsent
      ? {
          scope,
          unlock: () => onRestoringChange?.(false),
          lifetime: editorLifetime.current.epoch,
          own: { from: editorLifetime.current.key, to: JSON.stringify([bookLabel, step, itemId, version, false]) },
        }
      : { scope, unlock: () => onRestoringChange?.(false) }
    operationRef.current = operation
    setRestoring(true)
    try {
      await (storyboardConsent
        ? api.restoreVersion(bookLabel, step, itemId, version, baseVersion, storyboardConsent)
        : api.restoreVersion(bookLabel, step, itemId, version, baseVersion))
      const invalidations = [
        queryClient.invalidateQueries({ queryKey: ["books", bookLabel] }),
      ]
      if (step === "text-catalog-translation") {
        invalidations.push(
          queryClient.invalidateQueries({
            queryKey: ["evaluations", "translations", bookLabel, itemId],
          })
        )
      }
      await Promise.all(invalidations)
      if (scopeRef.current === scope && operationRef.current === operation) {
        // Unlock and acknowledge synchronously, before the editor can accept
        // another input. Never clear a later book/page/language's draft, nor a
        // newer same-page draft or selection (cache invalidation above still ran).
        const sameLifetime = operation.lifetime == null || operation.lifetime === editorLifetime.current.epoch
        if (operation.unlock() !== false && sameLifetime) {
          onRestored?.()
          toast.success(t`Restored to v${version}`)
        }
      }
    } catch (error) {
      // Never throw to callers (they close popovers/dialogs after this) — a
      // failed restore surfaces as a toast, not an unhandled rejection.
      if (scopeRef.current === scope && operationRef.current === operation
        && (operation.lifetime == null || operation.lifetime === editorLifetime.current.epoch)) {
        // Only a refused Storyboard restore gets its shared translated copy;
        // every other failure keeps the generic retry message.
        const code = error instanceof ApiError ? sectioningErrorCode(error.message, error.code) : undefined
        const unsafe = step === "web-rendering" && code === "STORYBOARD_RESTORE_UNSAFE"
        toast.error((unsafe && sectioningErrorMessage(undefined, code))
          || t`Couldn't restore v${version}. Please try again.`)
      }
    } finally {
      if (operationRef.current === operation) {
        operationRef.current = null
        operation.unlock()
        if (scopeRef.current === scope) setRestoring(false)
      }
    }
  }

  const storyboard = useStoryboardRestore({
    enabled: step === "web-rendering" && !!onRestored,
    bookLabel,
    itemId,
    currentVersion,
    dirty,
    saving,
    isBusy: () => operationRef.current != null,
    restore: restoreTo,
    closeMenu: () => setOpen(false),
  })
  // Every web-rendering restore route (row, Go to latest, compare) reads a
  // fresh snapshot first; other steps restore directly as before.
  const restoreRoute = (version: number) =>
    step === "web-rendering" ? storyboard.request(version, false) : restoreTo(version)

  if (saving || restoring || storyboard.preparing) {
    return (
      <Loader2
        className={`h-3 w-3 animate-spin ${
          triggerClassName ? "text-muted-foreground" : styling.variant === "header" ? "text-white/60" : ""
        }`}
      />
    )
  }

  if (currentVersion == null) return null

  const stageDef = STAGES.find((s) => s.slug === stage)
  const accentColor = stageDef?.hex ?? NEUTRAL_ACCENT
  const stageIcon = stageDef?.icon ?? GitCompareArrows

  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    setHoverCandidate(null) // don't carry a stale hover-preview across open/close
    setHovered(null)
    if (next) void storyboard.loadStatus()
  }

  // Ask first when the screen has unsaved changes, then take the step's own restore route.
  const requestRestore = async (version: number) => {
    if (confirmRestore && !(await confirmRestore(version))) return
    await restoreRoute(version)
  }

  // Pick a version. With onRestored, roll back to it. Otherwise fall back to
  // the legacy pending-edit flow.
  const handlePick = async (v: VersionEntry) => {
    if (v.version === currentVersion) {
      setOpen(false)
      return
    }
    if (!onRestored) {
      setOpen(false)
      onPreview?.(v.data)
      return
    }
    setOpen(false)
    void requestRestore(v.version)
  }

  const defaultCompare =
    versions?.find((v) => v.version !== currentVersion)?.version ?? currentVersion

  // Versions come newest-first, so [0] is the highest (latest) version. After a
  // rollback the current pointer can be behind the latest.
  const latestVersion = versions?.[0]?.version ?? currentVersion
  const notAtLatest = currentVersion !== latestVersion
  const currentEntry = versions?.find((v) => v.version === currentVersion)
  const otherVersions = versions?.filter((v) => v.version !== currentVersion) ?? []

  const sectionLabel = (label: string) => (
    <div className="px-2 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">
      {label}
    </div>
  )

  // Storyboard authorship from the server's classification only, styled like
  // "current"; unknown authorship has no label.
  const authorshipLabel = (v: VersionEntry) => {
    const label = step === "web-rendering" ? storyboardVersionLabel(v.storyboardClassification) : undefined
    return label ? (
      <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        {i18n._(label)}
      </span>
    ) : null
  }

  // A single thumbnail-chip row in the visual (renderPreview) popover.
  const visualRow = (v: VersionEntry) => {
    const isCurrent = v.version === currentVersion
    const isActive = hoverCandidate === v.version
    return (
      <button
        key={v.version}
        type="button"
        onClick={() => handlePick(v)}
        onMouseEnter={() => setHoverCandidate(v.version)}
        onFocus={() => setHoverCandidate(v.version)}
        className={`flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left transition-colors cursor-pointer ${
          !isCurrent && isActive ? "bg-accent" : !isCurrent ? "hover:bg-accent/60" : ""
        }`}
        style={isCurrent ? { backgroundColor: `${accentColor}0f` } : undefined}
      >
        <div className="w-16 shrink-0 overflow-hidden rounded-md border bg-white">
          <div className="pointer-events-none max-h-14 overflow-hidden">
            <LazyThumb skeletonClassName="h-12">
              <PreviewSkeleton
                reservedClassName="h-12"
                render={(onReady) => renderPreview!(v.data, onReady, { lite: true })}
              />
            </LazyThumb>
          </div>
        </div>
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <span
            className="text-sm font-semibold"
            style={{ color: isCurrent ? accentColor : undefined }}
          >
            v{v.version}
          </span>
          {isCurrent && (
            <span
              className="text-[10px] font-medium uppercase tracking-wide"
              style={{ color: accentColor }}
            >
              {t`current`}
            </span>
          )}
          {authorshipLabel(v)}
        </span>
      </button>
    )
  }

  // A single row in the book (diff) popover — version + a colored +added /
  // ~edited / −removed breakdown so the nature of the change reads at a glance.
  const diffRow = (v: VersionEntry) => {
    const isCurrent = v.version === currentVersion
    const b = isCurrent ? null : changeCounts?.get(v.version)
    return (
      <button
        key={v.version}
        type="button"
        onClick={() => handlePick(v)}
        className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors cursor-pointer ${
          isCurrent ? "" : "hover:bg-accent"
        }`}
        style={isCurrent ? { backgroundColor: `${accentColor}0f` } : undefined}
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <span
            className="text-sm font-semibold"
            style={{ color: isCurrent ? accentColor : undefined }}
          >
            v{v.version}
          </span>
          {isCurrent && (
            <span
              className="text-[10px] font-medium uppercase tracking-wide"
              style={{ color: accentColor }}
            >
              {t`current`}
            </span>
          )}
        </span>
        {step === "quiz-generation" && v.data === null && (
          <span className="text-[10px] text-muted-foreground">{t`Invalidated`}</span>
        )}
        {b &&
          (b.total === 0 ? (
            <span className="shrink-0 text-[10px] text-muted-foreground">{t`no changes`}</span>
          ) : (
            <span className="flex shrink-0 items-center gap-1.5 text-[10px] font-semibold tabular-nums">
              {b.added > 0 && <span className={KIND_TEXT_CLASS.added}>+{b.added}</span>}
              {b.edited > 0 && <span className={KIND_TEXT_CLASS.edited}>~{b.edited}</span>}
              {b.removed > 0 && <span className={KIND_TEXT_CLASS.removed}>−{b.removed}</span>}
            </span>
          ))}
      </button>
    )
  }

  // A3 status line — shared by both popover styles when current isn't latest.
  const notAtLatestBar = notAtLatest ? (
    <div className="flex items-center justify-between gap-2 border-b bg-muted/40 px-3 py-1.5">
      <span className="text-[10px] text-muted-foreground">
        {t`On v${currentVersion} · latest is v${latestVersion}`}
      </span>
      <button
        type="button"
        onClick={() => {
          setOpen(false)
          void requestRestore(latestVersion)
        }}
        className="rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors hover:bg-accent cursor-pointer"
        style={{ color: accentColor }}
      >
        {t`Go to latest`}
      </button>
    </div>
  ) : null

  // Shared rich-popover layout (header + not-at-latest bar + pinned current +
  // scrollable list + Compare button). Visual and book modes differ only in the
  // row renderer, the scroll container, and an optional hover overlay.
  const richPopover = (
    rowFn: (v: VersionEntry) => ReactNode,
    opts: { scrollClassName: string; scrollProps?: Record<string, unknown>; overlay?: ReactNode }
  ) => (
    <div className="relative flex flex-col">
      <div className="flex items-baseline justify-between border-b px-3 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          {t`Version history`}
        </span>
        <span className="text-[10px] tabular-nums text-muted-foreground/70">
          {versions?.length ?? 0}
        </span>
      </div>

      {/* A3 — surface where "current" is and offer a jump to latest */}
      {notAtLatestBar}

      {storyboard.action}

      {/* A2 — current pinned at the top, always visible */}
      {currentEntry && (
        <div className="border-b px-1.5 py-1.5">
          {sectionLabel(t`Current`)}
          {rowFn(currentEntry)}
        </div>
      )}

      <div className={opts.scrollClassName} {...opts.scrollProps}>
        {otherVersions.map((v) => rowFn(v))}
      </div>

      {opts.overlay}

      {(versions?.length ?? 0) > 1 && (
        <div className="border-t p-1.5">
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              setCompareMounted(true)
              setCompareOpen(true)
            }}
            className="flex w-full items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-accent cursor-pointer"
          >
            <GitCompareArrows className="h-3 w-3" />
            {t`Compare versions`}
          </button>
        </div>
      )}
    </div>
  )

  // Loading skeleton that mirrors the loaded layout (header + a pinned current
  // row + a few list rows + the compare button), so the popover keeps its shape
  // and the reveal doesn't jump. Row shape matches the active mode: a thumbnail
  // + label for visual, a version + change-count pill for book/diff, or plain
  // rows for the simple list.
  const rich = Boolean(renderPreview || diff)
  const skeletonRow = (key: number) =>
    renderPreview ? (
      <div key={key} className="flex w-full items-center gap-2.5 p-1.5">
        <div className="h-12 w-16 shrink-0 rounded-md bg-muted" />
        <div className="h-3 w-10 rounded bg-muted" />
      </div>
    ) : (
      <div key={key} className="flex w-full items-center justify-between px-2 py-2">
        <div className="h-3 w-10 rounded bg-muted" />
        <div className="h-4 w-14 rounded-full bg-muted" />
      </div>
    )
  const loadingState = (
    <div role="status" aria-busy className="motion-safe:animate-pulse">
      <span className="sr-only">{t`Loading versions…`}</span>
      {rich ? (
        <div className="flex flex-col">
          <div className="flex items-center justify-between border-b px-3 py-2.5">
            <div className="h-2.5 w-24 rounded bg-muted" />
            <div className="h-2.5 w-3 rounded bg-muted" />
          </div>
          <div className="border-b px-1.5 py-1.5">
            <div className="px-1 pb-1.5 pt-1">
              <div className="h-2 w-12 rounded bg-muted/70" />
            </div>
            {skeletonRow(0)}
          </div>
          <div className="space-y-0.5 p-1.5">{[1, 2, 3].map(skeletonRow)}</div>
          <div className="border-t p-1.5">
            <div className="h-8 w-full rounded-md bg-muted" />
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1 p-1">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-6 w-full rounded bg-muted" />
          ))}
        </div>
      )}
    </div>
  )

  return (
    <>
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={triggerLabel}
            className={`flex items-center gap-0.5 text-[10px] font-normal normal-case tracking-normal rounded px-1.5 py-0.5 transition-colors ${triggerClassName ?? styling.triggerClass}`}
          >
            v{currentVersion}
            {currentVersionInactive && <span className="ml-1">{t`Invalidated`}</span>}
            <ChevronDown className="h-2.5 w-2.5" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          aria-label={t`Version history`}
          className={`origin-[var(--radix-popover-content-transform-origin)] motion-reduce:animate-none ${
            renderPreview ? "w-56 p-0" : diff ? "w-64 p-0" : "w-auto min-w-[120px] p-1"
          }`}
        >
          {loadingVersions ? (
            loadingState
          ) : loadError && !versions ? (
            <div className="flex flex-col items-center gap-1.5 px-3 py-3 text-center">
              <span className="text-xs text-muted-foreground">
                {t`Couldn't load versions.`}
              </span>
              <button
                type="button"
                onClick={() => void history.refetch()}
                className="rounded px-2 py-0.5 text-[11px] font-medium transition-colors hover:bg-accent cursor-pointer"
                style={{ color: accentColor }}
              >
                {t`Retry`}
              </button>
            </div>
          ) : versions && versions.length > 0 ? (
            renderPreview ? (
              richPopover(visualRow, {
                scrollClassName: "max-h-72 overflow-auto p-1.5",
                scrollProps: {
                  "data-thumb-scroll": true,
                  onMouseLeave: () => setHoverCandidate(null),
                },
                overlay:
                  hovered != null ? (
                    <div className="absolute left-full top-0 ml-2 w-[24rem] overflow-hidden rounded-lg border bg-white shadow-xl animate-in fade-in-0 zoom-in-95 slide-in-from-left-2 duration-200 ease-out motion-reduce:animate-none">
                      <div className="border-b px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
                        {t`v${hovered} preview`}
                      </div>
                      <div
                        ref={previewPaneRef}
                        className="max-h-[26rem] overflow-hidden bg-muted/20 p-3"
                      >
                        {/* key by version so each switch gets its own loading
                            skeleton instead of flashing an empty frame */}
                        <PreviewSkeleton
                          key={hovered}
                          reservedClassName="h-64"
                          reservedHeight={previewHeight ?? undefined}
                          render={(onReady) =>
                            renderPreview(
                              versions.find((v) => v.version === hovered)?.data,
                              onReady,
                              {
                                viewport: previewViewport,
                                maxHeight: HOVER_PREVIEW_MAX_HEIGHT,
                              }
                            )
                          }
                        />
                      </div>
                    </div>
                  ) : null,
              })
            ) : diff ? (
              richPopover(diffRow, { scrollClassName: "max-h-64 overflow-auto p-1" })
            ) : (
              versions.map((v) => {
                const isCurrent = v.version === currentVersion
                return (
                  <button
                    key={v.version}
                    type="button"
                    onClick={() => handlePick(v)}
                    className={`flex w-full items-center gap-1.5 text-left px-3 py-1 text-xs rounded hover:bg-accent transition-colors ${
                      isCurrent ? "font-semibold text-foreground" : "text-muted-foreground"
                    }`}
                  >
                    {isCurrent ? (
                      <Check className="h-3 w-3 shrink-0" strokeWidth={2.5} />
                    ) : (
                      <span className="w-3 shrink-0" />
                    )}
                    v{v.version}
                  </button>
                )
              })
            )
          ) : (
            <div className="px-3 py-1 text-xs text-muted-foreground">
              {t`No versions`}
            </div>
          )}
        </PopoverContent>
      </Popover>

      {/* Visual takes precedence if both were somehow supplied, so only one
          compare dialog can ever open. */}
      {!compareMounted ? null : versions && versions.length > 0 && renderPreview ? (
        <VersionPreviewCompareDialog
          open={compareOpen}
          onOpenChange={setCompareOpen}
          versions={versions}
          currentVersion={currentVersion}
          initialSelected={defaultCompare}
          renderPreview={renderPreview}
          accentColor={accentColor}
          icon={stageIcon}
          onRestore={requestRestore}
          cacheKey={`${bookLabel}:${step}:${itemId}`}
          initialViewport={previewViewport}
          getChangedViewports={getChangedPreviewViewports}
        />
      ) : versions && versions.length > 0 && diff ? (
        <VersionCompareDialog
          open={compareOpen}
          onOpenChange={setCompareOpen}
          versions={versions}
          currentVersion={currentVersion}
          initialSelected={defaultCompare}
          descriptor={diff}
          accentColor={accentColor}
          icon={stageIcon}
          onRestore={requestRestore}
        />
      ) : null}
      {storyboard.dialog}
    </>
  )
}
