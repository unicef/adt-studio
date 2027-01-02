import { useStoryboardMergeConsent } from "@/hooks/use-storyboard-merge-consent"
import { useGuardedDraft } from "@/hooks/use-guarded-draft"
import { DraftConflict } from "../../components/DraftConflict"
import { AuthorshipBadge } from "../../components/AuthorshipBadge"
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
} from "react"
import { createPortal } from "react-dom"
import { Copy, Eye, Merge, Save, Scissors, Trash2 } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { PageSectioningOutput, PageSectioningSection } from "@adt/types"
import { api, type PageDetail } from "@/api/client"
import { usePageImage } from "@/hooks/use-pages"
import { invalidateStoryboardDependents } from "@/hooks/use-page-mutations"
import { SectionTreeEditor, type SectionDrag, type SectionTreeEditorProps } from "@/components/section-tree-editor/SectionTreeEditor"
import { SectionActionsDropdown } from "@/components/pipeline/stages/storyboard/components/SectionActionsDropdown"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  getSectionTypeLabel,
  getSectionTypeDescription,
} from "@/lib/section-constants"
import { useStepHeader } from "../../components/StepViewRouter"
import { usePendingChanges } from "../../components/change-summary"
import { useFloatingSave } from "../../components/floating-save"
import { CascadeResetDialog } from "../../components/CascadeResetDialog"
import { useDownstreamWithOutput } from "@/hooks/use-downstream-with-output"
import { rebaseSectioningDraft } from "./rebase-sectioning-draft"
import { moveBetweenSections } from "./move-between-sections"
import { RevertSectioningEdits } from "./RevertSectioningEdits"
import { HistoryRecoveryLink } from "../../components/HistoryRecoveryLink"
import { FixedLayoutBoundaryNote } from "./FixedLayoutBoundaryNote"

/** Book-local page IDs and versions do not identify an editing session. */
export function SectioningPageDetail(props: ComponentProps<typeof SectioningPageSession>) {
  return <SectioningPageSession key={JSON.stringify([props.bookLabel, props.pageId])} {...props} />
}

function SectioningPageSession({
  bookLabel,
  pageId,
  page,
  navigationExtra,
  navigationArrows,
  hasPrevPage,
  hasNextPage,
}: {
  bookLabel: string
  pageId: string
  page: PageDetail
  navigationExtra: ReactNode
  navigationArrows: ReactNode
  hasPrevPage?: boolean
  hasNextPage?: boolean
}) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const active = useRef(true)
  useLayoutEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  const { headerSlotEl } = useStepHeader()
  const { data: imageData } = usePageImage(bookLabel, pageId)

  const configQuery = useQuery({
    queryKey: ["books", bookLabel, "config", "active"],
    queryFn: () => api.getActiveConfig(bookLabel),
    staleTime: 5 * 60 * 1000,
  })

  const textTypes = configQuery.data?.merged?.role_types as
    | Record<string, string>
    | undefined
  const groupTypes = configQuery.data?.merged?.structure_types as
    | Record<string, string>
    | undefined
  const allSectionTypes = configQuery.data?.merged?.section_types as
    | Record<string, string>
    | undefined
  const disabledSectionTypes = new Set(
    (configQuery.data?.merged?.disabled_section_types as string[]) ?? []
  )
  const sectionTypes = allSectionTypes
    ? Object.fromEntries(
        Object.entries(allSectionTypes).filter(
          ([key]) => !disabledSectionTypes.has(key)
        )
      )
    : undefined

  // Keyed by sectionId — a section only appears here once the user has edited
  // it, and the saved version replaces the original on `onChange`.
  const draft = useGuardedDraft<PageSectioningOutput>(page.sectioningTree as PageSectioningOutput | null, page.versions.sectioning, async () => {
    const latest = await api.getPage(bookLabel, pageId)
    // A delayed recovery read must not replace the cache of a reopened session.
    if (active.current) queryClient.setQueryData(["books", bookLabel, "pages", pageId], latest)
    if (!latest.sectioningTree) throw new Error(t`Saved content is unavailable; your draft is retained`)
    return { value: latest.sectioningTree as PageSectioningOutput, version: latest.versions.sectioning ?? 0 }
  }, rebaseSectioningDraft)
  const currentPage = useRef(page)
  currentPage.current = page
  const prepareMerge = useStoryboardMergeConsent(bookLabel, pageId)
  const mergeRequest = useRef(0)
  const mergeInFlight = useRef(false)
  const pendingBySectionId = Object.fromEntries((draft.pending?.sections ?? []).filter((section) => JSON.stringify(section) !== JSON.stringify(page.sectioningTree?.sections.find((s) => s.sectionId === section.sectionId))).map((s) => [s.sectionId, s]))
  const [dragSource, setDragSource] = useState<SectionDrag | null>(null)
  const [saving, setSaving] = useState(false)
  const savePromiseRef = useRef<Promise<void> | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [structuralBusy, setStructuralBusy] = useState(false)

  /**
   * A pending action awaiting confirmation. Every mutation that resets the
   * storyboard chain — the save and all five structural ops — goes through one
   * dialog so they all warn the same way about the stages they invalidate.
   */
  type PendingOp = {
    title: string
    /** Op-specific sentence; the cascade notice is appended when relevant. */
    description?: string
    confirmLabel: string
    icon: ComponentType<{ className?: string }>
    colorClass: string
    run: () => void
    cancel?: () => void
  }
  const [pendingOp, setPendingOp] = useState<PendingOp | null>(null)

  // A sectioning edit invalidates the storyboard's rendered HTML, and every
  // later output (text catalog, translations, audio, the packaged book) is
  // re-derived from that HTML. Saving therefore resets those stages, so warn
  // first and let the user decide — nothing is re-run automatically.
  // Held in a ref because the hook returns a fresh array every render, which
  // would otherwise defeat `performSave`'s memoization.
  const downstreamAffected = useDownstreamWithOutput("sectioning")
  const downstreamRef = useRef(downstreamAffected)
  downstreamRef.current = downstreamAffected

  const sectionsFromServer = (page.sectioningTree?.sections ??
    []) as PageSectioningSection[]
  const mergedSections: PageSectioningSection[] = useMemo(
    () => draft.pending?.sections ?? sectionsFromServer,
    [draft.pending, sectionsFromServer]
  )
  const dirty = Object.keys(pendingBySectionId).length > 0

  const pageDrag: SectionTreeEditorProps["pageDrag"] = {
    source: dragSource,
    setSource: setDragSource,
    moveToSection: (source, sectionId, target) => {
      const base = draft.pending ?? page.sectioningTree
      if (!base) return
      const sections = moveBetweenSections(base.sections, source, sectionId, target)
      if (sections !== base.sections) draft.setPending({ ...base, sections })
    },
  }

  const handleSectionChange = useCallback((next: PageSectioningSection) => {
    draft.setPending((prev) => {
      const base = prev ?? page.sectioningTree as PageSectioningOutput
      return { ...base, sections: base.sections.map((s) => s.sectionId === next.sectionId ? next : s) }
    })
  }, [draft, page.sectioningTree])

  // Revert is only offered while the draft is net-clean, but that draft still
  // holds the pre-restore tree and base version. Once the restore succeeds it is
  // superseded; drop it unless it changed meanwhile or the session was retired.
  const revertedDraft = useRef<PageSectioningOutput | null>(null)
  const retireRevertedDraft = useCallback(() => {
    if (active.current && draft.getPending() === revertedDraft.current) draft.setPending(null)
  }, [draft])

  const handleDiscard = useCallback(() => {
    ++mergeRequest.current
    draft.setPending(null)
    setSaveError(null)
  }, [draft])

  const performSave = useCallback((): Promise<void> => {
    if (!active.current) return Promise.resolve()
    if (draft.conflict) return Promise.reject(new Error(t`Resolve conflicting edits before saving`))
    if (!dirty) return Promise.resolve()
    if (savePromiseRef.current) return savePromiseRef.current
    ++mergeRequest.current

    const savePromise = (async () => {
      setSaving(true)
      setSaveError(null)
      try {
        const payload: PageSectioningOutput = {
          reasoning: page.sectioningTree?.reasoning ?? "",
          sections: mergedSections,
        }
        await api.updateSectioning(bookLabel, pageId, { ...payload, baseVersion: draft.baseVersion })
        if (active.current) draft.setPending(null)
        // Refresh in the background. The unsaved-changes guard awaits this
        // function before resuming a blocked navigation, and `invalidateQueries`
        // only settles once the refetches finish — awaiting it would hold the
        // guard's dialog open for seconds after the edits are already safe.
        void queryClient.invalidateQueries({
          queryKey: ["books", bookLabel, "pages", pageId],
        })
        void queryClient.invalidateQueries({
          queryKey: ["books", bookLabel, "pages"],
        })
        invalidateStoryboardDependents(queryClient, bookLabel)
      } catch (err) {
        if (active.current) {
          setSaveError(err instanceof Error ? err.message : t`Save failed`)
          await draft.handleError(err)
        }
        // Rethrow so UnsavedChangesGuard's "Save & leave" does NOT navigate away
        // (dropping the edits) when the save failed.
        throw err
      } finally {
        if (active.current) setSaving(false)
      }
    })()

    savePromiseRef.current = savePromise
    void savePromise.then(
      () => {
        if (savePromiseRef.current === savePromise) savePromiseRef.current = null
      },
      () => {
        if (savePromiseRef.current === savePromise) savePromiseRef.current = null
      },
    )
    return savePromise
  }, [
    dirty,
    draft,
    page.sectioningTree?.reasoning,
    mergedSections,
    bookLabel,
    pageId,
    queryClient,
    t,
  ])

  /**
   * Explicit Save from the floating bar. Saving resets the storyboard chain, so
   * when there are completed downstream stages to lose we confirm first —
   * cancelling leaves the edits pending rather than saving them into an
   * inconsistent state. This applies to fixed-layout books too: the API clears
   * the chain for every `page-sectioning` save regardless of render mode, and
   * quiz generation reads the semantic sectioning even in fixed-layout, so
   * exempting them would silently discard completed audio and packaged output.
   */
  const requestSave = useCallback(() => {
    if (!active.current || !dirty || saving) return
    ++mergeRequest.current
    if (downstreamRef.current.length > 0) {
      setPendingOp({
        title: t`Save section changes?`,
        confirmLabel: t`Save changes`,
        icon: Save,
        colorClass: "bg-sky-600 hover:bg-sky-700",
        run: () => void performSave().catch(() => {}),
      })
      return
    }
    void performSave().catch(() => {})
  }, [dirty, saving, performSave, t])

  /**
   * Gate for the server-side structural ops (split / duplicate / merge /
   * cross-page merge / delete). They apply immediately and restructure the
   * section list, so they are confirmed first — and, like the save, they
   * invalidate the storyboard chain, which the dialog spells out.
   */
  const requestStructuralOp = useCallback(
    (op: PendingOp) => {
      if (!active.current || saving || structuralBusy) return
      // A new deliberate action retires any older asynchronous merge preview,
      // even if this newer confirmation is subsequently cancelled.
      ++mergeRequest.current
      if (dirty) {
        setSaveError(t`Save or discard your edits first`)
        return
      }
      setPendingOp(op)
    },
    [saving, structuralBusy, dirty, t]
  )

  // Feed the shared floating save bar and the app-wide unsaved-changes guard
  // (route blocker + beforeunload + desktop quit dialog), same as the storyboard
  // section editor.
  const { label: pendingLabel, labelKey: pendingLabelKey } = usePendingChanges({
    prev: sectionsFromServer,
    next: dirty ? mergedSections : undefined,
    keyOf: (s) => s.sectionId,
    isEqual: (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b),
    classifyChanged: (before, after) =>
      !!before.isPruned !== !!after.isPruned
        ? after.isPruned
          ? "pruned"
          : "restored"
        : "edited",
    // Local edits never add or remove sections — that only happens through the
    // server-side structural ops, which reset the pending map.
    includeAddRemove: false,
    noun: "section",
  })

  useFloatingSave({
    id: `sectioning:${pageId}`,
    stage: "sectioning",
    resetStages: downstreamAffected,
    dirty,
    saving,
    label: pendingLabel,
    labelKey: pendingLabelKey,
    // The bar's own Save button routes through the cascade confirmation.
    onSave: requestSave,
    // Awaited by the unsaved-changes guard's "Save & leave", which is already a
    // deliberate confirmation — so it saves directly rather than stacking a
    // second dialog on top (and a dialog in here would hang its spinner).
    // Rejects on failure so a failed save keeps the user on the page.
    onSaveStay: performSave,
    onDiscard: handleDiscard,
    saveDisabledReason: structuralBusy
      ? t`Please wait for the current operation to finish`
      : undefined,
  })

  // Server-side structural ops (merge/split/clone/delete) rewrite the stored
  // section list, so they are blocked while there are unsaved local edits.
  const structuralDisabled = saving || structuralBusy || dirty

  const runStructural = useCallback(
    async (op: () => Promise<string | null>, ownsResponse = () => active.current) => {
      if (!active.current || saving || structuralBusy || !ownsResponse()) return
      setStructuralBusy(true)
      setSaveError(null)
      try {
        const otherPageId = await op()
        if (ownsResponse()) draft.setPending(null)
        await queryClient.invalidateQueries({
          queryKey: ["books", bookLabel, "pages", pageId],
        })
        // Section ops migrate the index-keyed editable-activities map too.
        await queryClient.invalidateQueries({
          queryKey: ["editable-activities", bookLabel, pageId],
        })
        if (otherPageId) {
          await queryClient.invalidateQueries({
            queryKey: ["books", bookLabel, "pages", otherPageId],
          })
          await queryClient.invalidateQueries({
            queryKey: ["editable-activities", bookLabel, otherPageId],
          })
        }
        await queryClient.invalidateQueries({
          queryKey: ["books", bookLabel, "pages"],
        })
        invalidateStoryboardDependents(queryClient, bookLabel)
      } catch (err) {
        if (ownsResponse()) setSaveError(err instanceof Error ? err.message : t`Operation failed`)
      } finally {
        if (active.current) setStructuralBusy(false)
      }
    },
    [saving, structuralBusy, queryClient, bookLabel, pageId, t, draft]
  )

  const requestMerge = async (sectionIndex: number, direction: "next" | "prev", crossPage: boolean) => {
    if (!active.current || saving || structuralBusy || mergeInFlight.current) return
    const pending = draft.getPending()
    if (dirty || (pending && JSON.stringify(pending) !== JSON.stringify(page.sectioningTree))) {
      setSaveError(t`Save or discard your edits first`)
      return
    }
    const request = ++mergeRequest.current
    const sourceVersion = page.versions.sectioning ?? 0
    const renderingVersion = page.versions.rendering ?? 0
    const ownsResponse = () => active.current && mergeRequest.current === request
      && draft.getPending() === pending
      && (currentPage.current.versions.sectioning ?? 0) === sourceVersion
      && (currentPage.current.versions.rendering ?? 0) === renderingVersion
    setSaveError(null)
    setPendingOp(null)
    try {
      const prepared = await prepareMerge(pageId, sectionIndex, direction, crossPage, page)
      if (!ownsResponse()) return
      const mergeAction = crossPage
        ? direction === "prev" ? t`merge this section into the last section of the previous page` : t`merge this section into the first section of the next page`
        : direction === "prev" ? t`merge with previous section` : t`merge with next section`
      setPendingOp({ title: t`Confirm merge`, description: [t`Are you sure you want to ${mergeAction}?`, prepared.disclosure].join(" "),
        confirmLabel: t`Continue`, icon: Merge, colorClass: "bg-sky-600 hover:bg-sky-700",
        cancel: () => { if (mergeRequest.current === request) ++mergeRequest.current },
        run: () => {
          if (!ownsResponse() || mergeInFlight.current) return
          mergeInFlight.current = true
          void runStructural(async () => {
            const consent = prepared.consent
            const originalVersion = consent.pages.find(original => original.pageId === pageId)!.sourceVersion
            if (crossPage) {
              const result = await api.mergeSectionCrossPage(bookLabel, pageId, sectionIndex, direction, originalVersion, prepared.targetBaseVersion, consent)
              return result.targetPageId
            }
            await api.mergeSection(bookLabel, pageId, sectionIndex, direction, false, originalVersion, consent)
            return null
          }, ownsResponse).finally(() => { mergeInFlight.current = false })
        },
      })
    } catch (error) {
      if (ownsResponse() && !(error instanceof DOMException && error.name === "AbortError")) setSaveError(error instanceof Error ? error.message : t`Saved content could not be verified. Try again.`)
    }
  }

  const handleMergeSection = (sectionIndex: number, direction: "next" | "prev") => requestMerge(sectionIndex, direction, false)
  const handleMergeCrossPage = (sectionIndex: number, direction: "next" | "prev") => requestMerge(sectionIndex, direction, true)

  const handleCloneSection = (sectionIndex: number) =>
    runStructural(async () => {
      await api.cloneSection(bookLabel, pageId, sectionIndex, page.versions.sectioning ?? 0)
      return null
    })

  const handleDeleteSection = (sectionIndex: number) =>
    runStructural(async () => {
      await api.deleteSection(bookLabel, pageId, sectionIndex, page.versions.sectioning ?? 0)
      return null
    })

  const requestSplitSection = (
    sectionIndex: number,
    at: { beforeNodeIndex: number } | { beforeNodeId: string }
  ) => {
    const label = t`split this section`
    requestStructuralOp({
      title: t`Split section`,
      description: t`Are you sure you want to ${label}? This action cannot be undone.`,
      confirmLabel: t`Split`,
      icon: Scissors,
      colorClass: "bg-sky-600 hover:bg-sky-700",
      run: () =>
        void runStructural(async () => {
          await api.splitSection(bookLabel, pageId, sectionIndex, at, page.versions.sectioning ?? 0)
          return null
        }),
    })
  }

  const requestCloneSection = (sectionIndex: number) => {
    const label = t`duplicate this section`
    requestStructuralOp({
      title: t`Duplicate section`,
      description: t`Are you sure you want to ${label}? This action cannot be undone.`,
      confirmLabel: t`Duplicate`,
      icon: Copy,
      colorClass: "bg-sky-600 hover:bg-sky-700",
      run: () => void handleCloneSection(sectionIndex),
    })
  }

  const requestDeleteSection = (sectionIndex: number) =>
    requestStructuralOp({
      title: t`Delete section`,
      description: t`Are you sure you want to delete this section? This action cannot be undone.`,
      confirmLabel: t`Delete`,
      icon: Trash2,
      colorClass: "bg-destructive hover:bg-destructive/90",
      run: () => void handleDeleteSection(sectionIndex),
    })

  // Save/Discard live in the shared FloatingSaveBar (the codebase convention —
  // see VersionPicker), so the header only flags that edits are pending.
  const headerControls = (
    <div className="flex-1 flex items-center gap-3 drag-region">
      {navigationExtra}
      {dirty ? (
        <span
          className="w-1.5 h-1.5 rounded-full bg-amber-400"
          title={t`Unsaved changes`}
        />
      ) : null}
      {saveError ? (
        <span className="text-xs text-destructive">{saveError} <HistoryRecoveryLink bookLabel={bookLabel} error={saveError} /></span>
      ) : null}
      <div className="flex gap-1 ml-auto">{navigationArrows}</div>
    </div>
  )

  return (
    <>
    <DraftConflict error={draft.error} paths={draft.conflict?.paths} onResolve={draft.resolve} />
    {headerSlotEl && createPortal(headerControls, headerSlotEl)}
    <div className="flex h-full min-h-0">
      <div className="w-1/2 min-w-0 border-r overflow-auto bg-muted/10 p-4">
        {imageData ? (
          <img
            src={`data:image/png;base64,${imageData.imageBase64}`}
            alt={t`Page image`}
            className="w-full h-auto rounded border bg-white shadow-sm"
          />
        ) : (
          <div className="text-sm text-muted-foreground">
            <Trans>Loading image...</Trans>
          </div>
        )}
      </div>
      <div className="w-1/2 min-w-0 overflow-auto p-4 space-y-4">
        {page.sectioningTree && page.sectioningTree.source !== "ai" && (
          <div className="flex flex-wrap items-center gap-2">
            <AuthorshipBadge source={page.sectioningTree.source} />
            {page.sectioningTree.source === "manual" && page.versions.sectioning != null && (
              <RevertSectioningEdits
                key={`${bookLabel}:${pageId}:${page.versions.sectioning}`}
                bookLabel={bookLabel}
                pageId={pageId}
                pageNumber={page.pageNumber}
                currentVersion={page.versions.sectioning}
                disabledReason={dirty
                  ? t`Save or discard your edits first`
                  : saving || structuralBusy
                    ? t`Please wait for the current operation to finish`
                    : undefined}
                onBusyChange={(busy) => {
                  if (busy) revertedDraft.current = draft.getPending()
                  setStructuralBusy(busy)
                }}
                onRestored={retireRevertedDraft}
              />
            )}
          </div>
        )}
        {page.renderTree != null && <FixedLayoutBoundaryNote />}
        {page.extractionWarning && (
          <div className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
            <Eye className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
            <span className="text-[12px] text-amber-700 leading-relaxed">
              <Trans>
                This page has no embedded text layer — the text below was
                recovered from the page image (vision). For better summaries,
                metadata, and translations, prefer a text-based version of this
                PDF.
              </Trans>
            </span>
          </div>
        )}
        {mergedSections.length === 0 ? (
          <div className="text-sm text-muted-foreground italic">
            <Trans>No sections on this page</Trans>
          </div>
        ) : (
          mergedSections.map((section, idx) => (
            <div key={section.sectionId}>
              <div className="flex items-center gap-3 mb-2">
                <div className="text-xs font-medium text-muted-foreground">
                  {`#${idx + 1}`}
                </div>
                <div className="text-sm font-semibold">{section.sectionId}</div>
                {sectionTypes ? (
                  <Select
                    value={section.sectionType}
                    onValueChange={(value) =>
                      handleSectionChange({ ...section, sectionType: value })
                    }
                    disabled={saving || structuralBusy}
                  >
                    <SelectTrigger className="h-6 text-[10px] font-medium px-1.5 py-0 w-auto min-w-[80px] border-0 bg-muted/50">
                      <SelectValue>
                        {getSectionTypeLabel(section.sectionType) ||
                          section.sectionType.replace(/_/g, " ")}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(sectionTypes).map(([key, desc]) => (
                        <SelectItem key={key} value={key} className="text-xs">
                          {getSectionTypeLabel(key) || key.replace(/_/g, " ")}
                          <span className="ml-1 text-muted-foreground text-[10px]">
                            {getSectionTypeDescription(key) ?? desc}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <span className="text-xs uppercase tracking-wide text-muted-foreground">
                    {section.sectionType}
                  </span>
                )}
                {section.isPruned ? (
                  <span className="text-xs text-amber-600">
                    <Trans>pruned</Trans>
                  </span>
                ) : null}
                {pendingBySectionId[section.sectionId] ? (
                  <span className="text-xs text-amber-600">
                    <Trans>edited</Trans>
                  </span>
                ) : null}
                <div className="ml-auto">
                  <SectionActionsDropdown
                    sectionIndex={idx}
                    sectionCount={mergedSections.length}
                    isPruned={section.isPruned}
                    hasPrevPage={hasPrevPage}
                    hasNextPage={hasNextPage}
                    onTogglePrune={() =>
                      handleSectionChange({
                        ...section,
                        isPruned: !section.isPruned,
                      })
                    }
                    onMerge={(direction) => handleMergeSection(idx, direction)}
                    onMergeCrossPage={(direction) =>
                      handleMergeCrossPage(idx, direction)
                    }
                    onClone={() => requestCloneSection(idx)}
                    onDelete={() => requestDeleteSection(idx)}
                    onConfirmMerge={(_label, action) => action()}
                    disabled={structuralDisabled}
                    disabledReason={
                      dirty
                        ? t`Save or discard your edits first`
                        : t`Please wait for the current operation to finish`
                    }
                    pruneDisabled={saving || structuralBusy}
                  />
                </div>
              </div>
              <div className="border rounded bg-muted/20 p-3">
                <SectionTreeEditor
                  section={section}
                  pageDrag={pageDrag}
                  onChange={handleSectionChange}
                  bookLabel={bookLabel}
                  textRoles={textTypes}
                  containerStructures={groupTypes}
                  disabled={saving || structuralBusy}
                  // A split is a server-side op that rewrites the stored section
                  // list, so it can't run over unsaved local edits. Disable it visibly
                  // rather than failing with an easily-missed inline error.
                  splitDisabledReason={
                    dirty
                      ? t`Save or discard your edits first`
                      : structuralBusy
                        ? t`Please wait for the current operation to finish`
                        : undefined
                  }
                  onSplitBefore={(beforeNodeIndex) =>
                    requestSplitSection(idx, { beforeNodeIndex })
                  }
                  onSplitSection={(beforeNodeId) =>
                    requestSplitSection(idx, { beforeNodeId })
                  }
                  sectionMergeItems={[
                    ...(idx > 0
                      ? [
                          {
                            label: t`Merge with previous`,
                            onClick: () =>
                              void handleMergeSection(idx, "prev"),
                          },
                        ]
                      : hasPrevPage
                        ? [
                            {
                              label: t`Merge with last section of previous page`,
                              onClick: () =>
                                void handleMergeCrossPage(idx, "prev"),
                            },
                          ]
                        : []),
                    ...(idx < mergedSections.length - 1
                      ? [
                          {
                            label: t`Merge with next`,
                            onClick: () =>
                              void handleMergeSection(idx, "next"),
                          },
                        ]
                      : hasNextPage
                        ? [
                            {
                              label: t`Merge with first section of next page`,
                              onClick: () =>
                                void handleMergeCrossPage(idx, "next"),
                            },
                          ]
                        : []),
                  ]}
                />
              </div>
            </div>
          ))
        )}
      </div>
    </div>

    {pendingOp && (
      <CascadeResetDialog
        open
        onOpenChange={(next) => {
          // Cancelling applies nothing: pending edits stay pending and no
          // structural op runs, so the book is never left half-changed.
          if (!next) { pendingOp.cancel?.(); setPendingOp(null) }
        }}
        affectedStages={downstreamAffected}
        headerStageSlug="sectioning"
        title={pendingOp.title}
        description={
          <>
            {pendingOp.description}
            {downstreamAffected.length > 0 && (
              <>
                {pendingOp.description ? " " : null}
                <Trans>
                  Review the affected stages after this change.
                </Trans>
              </>
            )}
          </>
        }
        confirmLabel={pendingOp.confirmLabel}
        confirmColorClass={pendingOp.colorClass}
        confirmIcon={pendingOp.icon}
        onConfirm={() => {
          const run = pendingOp.run
          setPendingOp(null)
          run()
        }}
      />
    )}
    </>
  )
}
