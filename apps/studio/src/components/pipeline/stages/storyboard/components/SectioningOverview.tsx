import { useStoryboardMergeConsent } from "@/hooks/use-storyboard-merge-consent"
import type { StoryboardConsent } from "@adt/types"
import { useState, useEffect, useLayoutEffect, useRef, useCallback } from "react"
import { useQueries, useQuery, useQueryClient, useMutation } from "@tanstack/react-query"
import { api, BASE_URL, type PageSummaryItem, type PageDetail } from "@/api/client"
import type { ContentNodeData, PageSectioningOutput, PageSectioningSection } from "@adt/types"
import { collectLeafNodes, deleteNode, replaceNodeId, toggleNodePruned } from "@adt/types"
import { invalidateStoryboardDependents } from "@/hooks/use-page-mutations"
import {
  ChevronDown,
  ChevronRight,
  Layers,
  Image,
  FileText,
  Loader2,
  SlidersHorizontal,
  Eye,
} from "lucide-react"
import { SectionActionsDropdown } from "./SectionActionsDropdown"
import { SectionEditToolbar } from "./SectionEditToolbar"
import { ImageCropDialog, pageBoundsToCropRect } from "./ImageCropDialog"
import { AiImageDialog } from "./AiImageDialog"
import { SectionTreeEditor } from "@/components/section-tree-editor/SectionTreeEditor"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useBookRun } from "@/hooks/use-book-run"
import { Plural, Trans } from "@lingui/react/macro"
import { useLingui } from "@lingui/react/macro"
import { toast } from "@/components/ui/sonner"
import { cn } from "@/lib/utils"
import { FixedLayoutSectioningNote } from "./FixedLayoutSectioningNote"

type DetailPanel = "preview" | "metadata" | "content" | "images" | "prunedImages"
const ALL_PANELS: DetailPanel[] = ["preview", "metadata", "content", "images", "prunedImages"]

interface SectioningOverviewProps {
  bookLabel: string
  pages: PageSummaryItem[]
  onNavigateToSection?: (pageId: string, sectionIndex: number) => void
  /** Storyboard lists a fixed-layout page's positioned render owners, read-only
   *  for structure; Sectioning always lists the semantic sections (#1206). */
  surface?: "sectioning" | "storyboard"
}

export function SectioningOverview({ bookLabel, pages, onNavigateToSection, surface = "sectioning" }: SectioningOverviewProps) {
  const { t } = useLingui()
  const prepareMerge = useStoryboardMergeConsent(bookLabel)
  const queryClient = useQueryClient()
  const { apiKey } = useApiKey()
  const hasStructuredTextProvider = useBookStructuredTextAvailability(bookLabel)
  const { stageState } = useBookRun()
  const storyboardRunning = stageState("storyboard") === "running" || stageState("storyboard") === "queued"
  const [confirmDialog, setConfirmDialog] = useState<{ message: string; onConfirm: () => void } | null>(null)
  const confirmationEpoch = useRef(0)
  const requestConfirmation = useCallback((dialog: { message: string; onConfirm: () => void } | null) => {
    ++confirmationEpoch.current
    setConfirmDialog(dialog)
  }, [])
  useLayoutEffect(() => {
    requestConfirmation(null)
    return () => { ++confirmationEpoch.current }
  }, [bookLabel, requestConfirmation])
  const [visiblePanels, setVisiblePanels] = useState<Set<DetailPanel>>(() => new Set(ALL_PANELS))
  const [allExpanded, setAllExpanded] = useState(false)
  const [expandSignal, setExpandSignal] = useState<{ action: "expand" | "collapse"; tick: number }>({ action: "collapse", tick: 0 })

  const togglePanel = (panel: DetailPanel) => {
    setVisiblePanels((prev) => {
      const next = new Set(prev)
      if (next.has(panel)) next.delete(panel)
      else next.add(panel)
      return next
    })
  }

  const panelLabels: Record<DetailPanel, string> = {
    preview: t`Preview`,
    metadata: t`Metadata`,
    content: t`Content`,
    images: t`Images`,
    prunedImages: t`Pruned Images`,
  }

  // Active config drives the role/structure dropdowns in the tree editor.
  const configQuery = useQuery({
    queryKey: ["books", bookLabel, "config", "active"],
    queryFn: () => api.getActiveConfig(bookLabel),
    staleTime: 5 * 60 * 1000,
  })
  const textRoles = configQuery.data?.merged?.role_types as
    | Record<string, string>
    | undefined
  const containerStructures = configQuery.data?.merged?.structure_types as
    | Record<string, string>
    | undefined

  // Fetch full page details for all pages that have sections
  const pagesWithSections = pages.filter((p) => p.sectionCount > 0 || (surface === "storyboard" && p.renderOwners != null))
  const pageQueries = useQueries({
    queries: pagesWithSections.map((p) => ({
      queryKey: ["books", bookLabel, "pages", p.pageId],
      queryFn: () => api.getPage(bookLabel, p.pageId),
      staleTime: 30_000,
    })),
  })

  const isLoading = pageQueries.some((q) => q.isLoading)
  const pageDetails = pageQueries
    .map((q) => q.data)
    .filter((d): d is PageDetail => d != null)

  // Build ordered list of all page IDs (including those without sections) for adjacency
  const allPageIds = pages.map((p) => p.pageId)

  const invalidatePages = (...pageIds: string[]) => {
    for (const pid of pageIds) {
      queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "pages", pid] })
    }
    queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "pages"] })
    invalidateStoryboardDependents(queryClient, bookLabel)
  }

  const sectionVersion = (pageId: string) => pageDetails.find((p) => p.pageId === pageId)?.versions.sectioning ?? 0

  const mergeMutation = useMutation({
    mutationFn: ({ pageId, sectionIndex, direction, consent }: { pageId: string; sectionIndex: number; direction: "prev" | "next"; consent: StoryboardConsent }) =>
      api.mergeSection(bookLabel, pageId, sectionIndex, direction, false, consent.pages[0].sourceVersion, consent),
    onSuccess: (_data, vars) => invalidatePages(vars.pageId),
  })

  const mergeCrossPageMutation = useMutation({
    mutationFn: ({ pageId, sectionIndex, direction, consent, targetBaseVersion }: { pageId: string; sectionIndex: number; direction: "prev" | "next"; consent: StoryboardConsent; targetBaseVersion: number }) =>
      api.mergeSectionCrossPage(bookLabel, pageId, sectionIndex, direction, consent.pages.find(p => p.pageId === pageId)!.sourceVersion, targetBaseVersion, consent),
    onSuccess: (data) => invalidatePages(data.sourcePageId, data.targetPageId),
  })

  const requestMerge = async (page: PageDetail, sectionIndex: number, direction: "prev" | "next", crossPage: boolean) => {
    const request = ++confirmationEpoch.current
    const ownsConfirmation = () => confirmationEpoch.current === request
    setConfirmDialog(null)
    try {
      const prepared = await prepareMerge(page.pageId, sectionIndex, direction, crossPage, page)
      if (!ownsConfirmation()) return
      const mergeAction = crossPage ? direction === "prev" ? t`merge this section into the last section of the previous page` : t`merge this section into the first section of the next page` : direction === "prev" ? t`merge with previous section` : t`merge with next section`
      const entries = page.rendering?.sections.filter(s => s.sectionIndex === sectionIndex || s.sectionIndex === sectionIndex + (direction === "next" ? 1 : -1)) ?? []
      const sourceTypes = page.sectioningTree?.sections.filter((_s, i) => i === sectionIndex || i === sectionIndex + (direction === "next" ? 1 : -1)).map(s => s.sectionType) ?? []
      const types = [...entries.map(s => s.sectionType), ...sourceTypes]
      const fixed = prepared.targetLayout === "fixed" || types.includes("fixed-layout-page")
      const custom = sourceTypes.some(type => type.startsWith("activity_custom"))
      const recovery = crossPage ? t`Both pages will be emptied. Run Storyboard to render them again. Previous versions stay in history.`
        : prepared.consent.pages[0].classification === "merge-invalidated" ? t`This page is empty. Run Storyboard to render it again. Previous versions stay in history.`
        : fixed ? t`Section Re-render is unavailable for this content. Review saved versions in version history.`
        : custom ? entries.some(s => s.html) ? t`Re-render is unavailable for this custom activity. Use ‘View HTML source’ to edit the combined content. Previous versions stay in history.` : t`Section Re-render is unavailable for this content. Review saved versions in version history.`
        : t`The sections will be combined but not re-rendered. Once an AI provider is set up, use Re-render on the combined section.`
      setConfirmDialog({ message: [t`Are you sure you want to ${mergeAction}?`, prepared.disclosure, recovery].join(" "), onConfirm: () => {
        if (!ownsConfirmation()) return
        const variables = { pageId: page.pageId, sectionIndex, direction, consent: prepared.consent }
        const action = crossPage ? mergeCrossPageMutation.mutateAsync({ ...variables, targetBaseVersion: prepared.targetBaseVersion }) : mergeMutation.mutateAsync(variables)
        void action.catch(error => { if (ownsConfirmation()) toast.error(error instanceof Error ? error.message : t`Saved content could not be verified. Try again.`) })
      } })
    } catch (error) { if (ownsConfirmation() && !(error instanceof DOMException && error.name === "AbortError")) toast.error(error instanceof Error ? error.message : t`Saved content could not be verified. Try again.`) }
  }

  const cloneMutation = useMutation({
    mutationFn: ({ pageId, sectionIndex }: { pageId: string; sectionIndex: number }) =>
      api.cloneSection(bookLabel, pageId, sectionIndex, sectionVersion(pageId)),
    onSuccess: (_data, vars) => {
      invalidatePages(vars.pageId)
      // Container/text ids are fresh; image leaves keep their ids, so their
      // authored element audio still resolves in the clone.
      toast.info(t`Section duplicated. Its images keep their authored element audio.`)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: ({ pageId, sectionIndex }: { pageId: string; sectionIndex: number }) =>
      api.deleteSection(bookLabel, pageId, sectionIndex, sectionVersion(pageId)),
    onSuccess: (_data, vars) => invalidatePages(vars.pageId),
  })

  const togglePruneMutation = useMutation({
    mutationFn: ({ pageId, sectionIndex }: { pageId: string; sectionIndex: number }) => {
      const page = pageDetails.find((p) => p.pageId === pageId)
      if (!page?.sectioningTree) throw new Error("No sectioning data")
      const updated: PageSectioningOutput = {
        ...page.sectioningTree,
        sections: page.sectioningTree.sections.map((s, i) =>
          i === sectionIndex ? { ...s, isPruned: !s.isPruned } : s
        ),
      }
      // Pruning only filters the section out at read time; its HTML stays in
      // web-rendering, so the toggle leaves the storyboard current. Unpruning a
      // section that was pruned when the storyboard ran is the case that needs
      // work: it was skipped then, so it has no HTML and the LLM has to produce
      // it. Render just that section rather than marking the whole stage stale —
      // this is the normal way content gets brought in, one section at a time.
      const wasPruned = page.sectioningTree.sections[sectionIndex]?.isPruned ?? false
      const owner = page.sectioningTree.sections[sectionIndex]?.sectionId
      const hasHtml = (page.rendering?.sections ?? []).some(
        s => (s.sectionId ? s.sectionId === owner : s.sectionIndex === sectionIndex) && !!s.html
      )
      const needsRerender = wasPruned && !hasHtml
      return api
        .saveStoryboard(bookLabel, pageId, {
          sectioning: updated,
          baseVersion: page.versions.sectioning ?? 0,
          // Without a key we cannot fill the HTML, so the stage must report it.
          renderingInSync: !needsRerender || hasStructuredTextProvider,
        })
        .then(async (result) => {
          // Sectioning is saved with the section unpruned, so the re-render will
          // actually emit it — `web-rendering` skips pruned sections. The task
          // marks the storyboard stale itself if it fails; a rejected submission
          // never reaches the runner, so take the completion mark back here.
          if (!needsRerender || !hasStructuredTextProvider) return result
          try {
            await api.reRenderPage(bookLabel, pageId, apiKey, sectionIndex, undefined, { origin: { kind: "unprune", scope: "section" }, targetSectionId: owner })
          } catch (err) {
            await api
              .saveStoryboard(bookLabel, pageId, { sectioning: updated, renderingInSync: false, baseVersion: result.sectioningVersion ?? 0 })
              .catch(() => {})
            throw err
          }
          return result
        })
    },
    onSuccess: (_data, vars) => invalidatePages(vars.pageId),
    onError: (_error, vars) => {
      invalidatePages(vars.pageId)
      toast.error(t`The section update did not finish. Reload the page to review its saved content and version history.`)
    },
  })

  const isMutating = storyboardRunning || mergeMutation.isPending || mergeCrossPageMutation.isPending || cloneMutation.isPending || deleteMutation.isPending || togglePruneMutation.isPending

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        <Trans>Loading sectioning data...</Trans>
      </div>
    )
  }

  if (pageDetails.length === 0) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        <Trans>No sectioning data available.</Trans>
      </div>
    )
  }

  return (
    <div className="h-full overflow-auto">
      <div className="p-4 space-y-3">
        {/* Filter bar */}
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="text-xs text-muted-foreground"><Trans>Show:</Trans></span>
          {ALL_PANELS.map((panel) => (
            <button
              key={panel}
              type="button"
              onClick={() => togglePanel(panel)}
              className={cn(
                "px-2 py-1 text-xs rounded border transition-colors",
                visiblePanels.has(panel)
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-background text-muted-foreground border-border hover:bg-accent"
              )}
            >
              {panelLabels[panel]}
            </button>
          ))}
        </div>

        <div className="border rounded-lg overflow-hidden">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-muted/50 border-b">
                <th className="text-left px-3 py-2 font-medium text-muted-foreground w-8">
                  <button
                    type="button"
                    onClick={() => {
                      const next = !allExpanded
                      setAllExpanded(next)
                      setExpandSignal({ action: next ? "expand" : "collapse", tick: Date.now() })
                    }}
                    className="hover:bg-accent rounded p-0.5 transition-colors"
                    title={allExpanded ? t`Collapse all sections` : t`Expand all sections`}
                  >
                    {allExpanded ? (
                      <ChevronDown className="h-3 w-3 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="h-3 w-3 text-muted-foreground" />
                    )}
                  </button>
                </th>
                <th className="text-left px-3 py-2 font-medium text-muted-foreground w-24">
                  <Trans>Page</Trans>
                </th>
                <th className="text-left px-3 py-2 font-medium text-muted-foreground w-40">
                  <Trans>Section</Trans>
                </th>
                <th className="text-left px-3 py-2 font-medium text-muted-foreground w-36">
                  <Trans>Type</Trans>
                </th>
                <th className="text-left px-3 py-2 font-medium text-muted-foreground">
                  <Trans>Content</Trans>
                </th>
                <th className="text-left px-3 py-2 font-medium text-muted-foreground w-16 text-center">
                  <Trans>Parts</Trans>
                </th>
                <th className="text-left px-3 py-2 font-medium text-muted-foreground w-10" />
              </tr>
            </thead>
            <tbody>
              {pageDetails.map((page) => {
                const pageIdx = allPageIds.indexOf(page.pageId)
                const hasPrevPage = pageIdx > 0
                const hasNextPage = pageIdx < allPageIds.length - 1

                return (
                  <PageSectionRows
                    key={page.pageId}
                    page={page}
                    surface={surface}
                    bookLabel={bookLabel}
                    hasPrevPage={hasPrevPage}
                    hasNextPage={hasNextPage}
                    onNavigateToSection={onNavigateToSection}
                    onMerge={(sectionIndex, direction) =>
                      void requestMerge(page, sectionIndex, direction, false)
                    }
                    onMergeCrossPage={(sectionIndex, direction) =>
                      void requestMerge(page, sectionIndex, direction, true)
                    }
                    onClone={(sectionIndex) =>
                      cloneMutation.mutate({ pageId: page.pageId, sectionIndex })
                    }
                    onDelete={(sectionIndex) =>
                      deleteMutation.mutate({ pageId: page.pageId, sectionIndex })
                    }
                    onTogglePrune={(sectionIndex) =>
                      togglePruneMutation.mutate({ pageId: page.pageId, sectionIndex })
                    }
                    onConfirmAction={requestConfirmation}
                    isMutating={isMutating}
                    visiblePanels={visiblePanels}
                    expandSignal={expandSignal}
                    onInvalidatePages={invalidatePages}
                    textRoles={textRoles}
                    containerStructures={containerStructures}
                  />
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Confirmation dialog */}
      {confirmDialog && (
        <ConfirmDialog
          message={confirmDialog.message}
          onConfirm={() => {
            confirmDialog.onConfirm()
            setConfirmDialog(null)
          }}
          onCancel={() => requestConfirmation(null)}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Confirmation dialog
// ---------------------------------------------------------------------------

function ConfirmDialog({
  message,
  onConfirm,
  onCancel,
}: {
  message: string
  onConfirm: () => void
  onCancel: () => void
}) {
  const { t } = useLingui()

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-popover border rounded-lg shadow-lg p-4 max-w-sm mx-4">
        <p className="text-sm mb-4">{message}</p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 text-xs rounded border hover:bg-accent transition-colors"
          >
            {t`Cancel`}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="px-3 py-1.5 text-xs rounded bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
          >
            {t`Continue`}
          </button>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Per-page section rows (with reasoning header)
// ---------------------------------------------------------------------------

function PageSectionRows({
  page,
  surface,
  bookLabel,
  hasPrevPage,
  hasNextPage,
  onNavigateToSection,
  onMerge,
  onMergeCrossPage,
  onClone,
  onDelete,
  onTogglePrune,
  onConfirmAction,
  isMutating,
  visiblePanels,
  expandSignal,
  onInvalidatePages,
  textRoles,
  containerStructures,
}: {
  page: PageDetail
  surface: "sectioning" | "storyboard"
  bookLabel: string
  hasPrevPage: boolean
  hasNextPage: boolean
  onNavigateToSection?: (pageId: string, sectionIndex: number) => void
  onMerge: (sectionIndex: number, direction: "prev" | "next") => void
  onMergeCrossPage: (sectionIndex: number, direction: "prev" | "next") => void
  onClone: (sectionIndex: number) => void
  onDelete: (sectionIndex: number) => void
  onTogglePrune: (sectionIndex: number) => void
  onConfirmAction: (dialog: { message: string; onConfirm: () => void }) => void
  isMutating: boolean
  visiblePanels: Set<DetailPanel>
  expandSignal: { action: "expand" | "collapse"; tick: number }
  onInvalidatePages: (...pageIds: string[]) => void
  textRoles?: Record<string, string>
  containerStructures?: Record<string, string>
}) {
  const { t } = useLingui()
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const [reasoningOpen, setReasoningOpen] = useState(false)

  // Storyboard shows a fixed-layout page as its positioned render owners. They
  // are never mapped onto semantic rows by index or ID.
  const renderTree = surface === "storyboard" ? page.renderTree ?? null : null
  const positioned = renderTree?.status === "positioned"
  const sections: PageSectioningSection[] | null = renderTree
    ? renderTree.status === "positioned" ? renderTree.sections : []
    : page.sectioningTree?.sections ?? null
  const lastTick = useRef(expandSignal.tick)
  useEffect(() => {
    if (expandSignal.tick === lastTick.current) return
    lastTick.current = expandSignal.tick
    if (!sections) return
    if (expandSignal.action === "expand") {
      setExpanded(new Set(sections.map((_, i) => i)))
    } else {
      setExpanded(new Set())
    }
  }, [expandSignal, sections])

  if (!sections) return null

  // Sectioning's reasoning explains the semantic tree, not the positioned page.
  const reasoning = renderTree ? undefined : page.sectioningTree?.reasoning

  const toggleSection = (idx: number) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(idx)) next.delete(idx)
      else next.add(idx)
      return next
    })
  }

  return (
    <>
      {/* Page reasoning header row */}
      <tr className="bg-muted/30 border-b border-t">
        <td colSpan={7} className="px-0 py-0">
          <button
            type="button"
            onClick={() => setReasoningOpen(!reasoningOpen)}
            className="flex items-center gap-2 w-full px-3 py-2 text-left hover:bg-muted/50 transition-colors"
          >
            <span className="font-medium text-xs">
              {page.pageId}
              {sections[0]?.pageNumber != null && (
                <span className="text-muted-foreground font-normal ml-1.5">
                  <Trans>(p.{sections[0].pageNumber})</Trans>
                </span>
              )}
            </span>
            <span className="text-muted-foreground text-[10px] ml-1">
              — <Plural value={sections.length} one="# section" other="# sections" />
            </span>
            {page.extractionWarning && (
              <span
                className="inline-flex items-center gap-0.5 text-[10px] bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 px-1 rounded"
                title={t`Text recovered from the page image — this page has no embedded text layer`}
              >
                <Eye className="h-3 w-3" />
                <Trans>vision</Trans>
              </span>
            )}
            {positioned && (
              <span className="text-[10px] bg-sky-100 dark:bg-sky-900/30 text-sky-800 dark:text-sky-300 px-1 rounded">
                <Trans>fixed layout</Trans>
              </span>
            )}
            {reasoning && reasoning !== "No content to section" && (
              <>
                {reasoningOpen ? (
                  <ChevronDown className="h-3 w-3 text-muted-foreground ml-auto shrink-0" />
                ) : (
                  <ChevronRight className="h-3 w-3 text-muted-foreground ml-auto shrink-0" />
                )}
              </>
            )}
          </button>
          {/* Expanded reasoning */}
          {reasoningOpen && reasoning && reasoning !== "No content to section" && (
            <div className="px-3 pb-3 pt-0">
              <div className="rounded border bg-violet-50/50 dark:bg-violet-950/20 p-3">
                <span className="text-[10px] font-medium text-violet-600 dark:text-violet-400 uppercase tracking-wider">
                  {t`Sectioning Reasoning`}
                </span>
                <pre className="text-xs text-muted-foreground whitespace-pre-wrap font-mono leading-relaxed mt-1.5">
                  {reasoning}
                </pre>
              </div>
            </div>
          )}
          {renderTree?.status === "unreadable" && (
            <p role="status" className="px-3 pb-2 text-xs text-amber-800">
              <Trans>This page’s fixed layout could not be read, so Storyboard has nothing to show for it. Its saved content and history are preserved.</Trans>
            </p>
          )}
        </td>
      </tr>

      {/* Section rows */}
      {sections.map((section, idx) => {
        const isExpanded = expanded.has(idx)

        // Get rendering reasoning if available
        const renderSection = page.rendering?.sections.find(
          (r) => positioned ? r.sectionId === section.sectionId : r.sectionIndex === idx
        )

        return (
          <SectionRow
            key={section.sectionId}
            page={page}
            section={section}
            sectionIndex={idx}
            sectionCount={sections.length}
            positioned={positioned}
            hasPrevPage={hasPrevPage}
            hasNextPage={hasNextPage}
            isExpanded={isExpanded}
            onToggle={() => toggleSection(idx)}
            renderReasoning={renderSection?.reasoning}
            bookLabel={bookLabel}
            onNavigate={onNavigateToSection ? () => onNavigateToSection(page.pageId, idx) : undefined}
            onMerge={(direction) => onMerge(idx, direction)}
            onMergeCrossPage={(direction) => onMergeCrossPage(idx, direction)}
            onClone={() => onClone(idx)}
            onDelete={() => onDelete(idx)}
            onTogglePrune={() => onTogglePrune(idx)}
            onConfirmAction={onConfirmAction}
            isMutating={isMutating}
            visiblePanels={visiblePanels}
            renderingVersion={page.versions.rendering}
            onInvalidatePages={onInvalidatePages}
            textRoles={textRoles}
            containerStructures={containerStructures}
          />
        )
      })}
    </>
  )
}

// ---------------------------------------------------------------------------
// Individual section row with expandable detail
// ---------------------------------------------------------------------------

function SectionRow({
  page,
  section,
  sectionIndex,
  sectionCount,
  positioned,
  hasPrevPage,
  hasNextPage,
  isExpanded,
  onToggle,
  renderReasoning,
  bookLabel,
  onNavigate,
  onMerge,
  onMergeCrossPage,
  onClone,
  onDelete,
  onTogglePrune,
  onConfirmAction,
  isMutating,
  visiblePanels,
  renderingVersion,
  onInvalidatePages,
  textRoles,
  containerStructures,
}: {
  page: PageDetail
  section: PageSectioningSection
  sectionIndex: number
  sectionCount: number
  /** A positioned render owner: structural actions are not supported here. */
  positioned: boolean
  hasPrevPage: boolean
  hasNextPage: boolean
  isExpanded: boolean
  onToggle: () => void
  renderReasoning?: string
  bookLabel: string
  onNavigate?: () => void
  onMerge: (direction: "prev" | "next") => void
  onMergeCrossPage: (direction: "prev" | "next") => void
  onClone: () => void
  onDelete: () => void
  onTogglePrune: () => void
  onConfirmAction: (dialog: { message: string; onConfirm: () => void }) => void
  isMutating: boolean
  visiblePanels: Set<DetailPanel>
  renderingVersion: number | null
  onInvalidatePages: (...pageIds: string[]) => void
  textRoles?: Record<string, string>
  containerStructures?: Record<string, string>
}) {
  const { t } = useLingui()
  const leaves = collectLeafNodes(section.nodes)
  const textLeaves = leaves.filter((n) => n.role !== "image")
  const imageLeaves = leaves.filter((n) => n.role === "image")
  const textCount = textLeaves.length
  const imageCount = imageLeaves.length

  const preview = textLeaves
    .map((n) => n.text ?? "")
    .filter(Boolean)
    .join(" ")
    .slice(0, 120) || null

  return (
    <>
      <tr
        className={cn(
          "border-b hover:bg-muted/30 cursor-pointer transition-colors",
          section.isPruned && "opacity-50"
        )}
        onClick={onToggle}
      >
        <td className="px-3 py-2">
          {isExpanded ? (
            <ChevronDown className="h-3 w-3 text-muted-foreground" />
          ) : (
            <ChevronRight className="h-3 w-3 text-muted-foreground" />
          )}
        </td>
        <td className="px-3 py-2">
          <span className="font-mono text-muted-foreground">
            {page.pageId}
          </span>
        </td>
        <td className="px-3 py-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onNavigate?.()
            }}
            className={cn(
              "font-mono hover:underline",
              onNavigate ? "text-violet-600 dark:text-violet-400" : "text-foreground"
            )}
            title={section.sectionId}
          >
            {section.sectionId}
          </button>
          {section.isPruned && (
            <span className="ml-1.5 text-[10px] bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 px-1 rounded">
              <Trans>pruned</Trans>
            </span>
          )}
        </td>
        <td className="px-3 py-2">
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
            <Layers className="h-3 w-3" />
            {section.sectionType}
          </span>
        </td>
        <td className="px-3 py-2 text-muted-foreground truncate max-w-xs">
          {preview ? (
            <span title={preview}>{preview}…</span>
          ) : imageCount > 0 ? (
            <span className="italic"><Trans>Images only</Trans></span>
          ) : (
            <span className="italic"><Trans>Empty section</Trans></span>
          )}
        </td>
        <td className="px-3 py-2 text-center">
          <div className="flex items-center justify-center gap-2">
            {textCount > 0 && (
              <span className="flex items-center gap-0.5" title={t`${textCount} text leaves`}>
                <FileText className="h-3 w-3 text-blue-500" />
                {textCount}
              </span>
            )}
            {imageCount > 0 && (
              <span className="flex items-center gap-0.5" title={t`${imageCount} images`}>
                <Image className="h-3 w-3 text-green-500" />
                {imageCount}
              </span>
            )}
          </div>
        </td>
        <td className="px-3 py-2">
          <SectionActionsDropdown
            sectionIndex={sectionIndex}
            sectionCount={sectionCount}
            isPruned={section.isPruned}
            hasPrevPage={hasPrevPage}
            hasNextPage={hasNextPage}
            onMerge={onMerge}
            onMergeCrossPage={onMergeCrossPage}
            onClone={onClone}
            onDelete={() => {
              onConfirmAction({
                message: t`Are you sure you want to delete this section? This action cannot be undone.`,
                onConfirm: onDelete,
              })
            }}
            onTogglePrune={onTogglePrune}
            onConfirmMerge={(_label, action) => action()}
            disabled={isMutating || positioned}
            disabledReason={positioned
              ? t`This page uses a fixed layout drawn from the PDF. Merging, splitting, duplicating, deleting or excluding it isn’t available in Storyboard. Edit its sections in Sectioning.`
              : undefined}
          />
        </td>
      </tr>

      {/* Expanded detail */}
      {isExpanded && (
        <tr className="border-b bg-muted/10">
          <td colSpan={7} className="px-6 py-3">
            <SectionDetail
              section={section}
              sectionIndex={sectionIndex}
              positioned={positioned}
              imageLeaves={imageLeaves}
              renderReasoning={renderReasoning}
              bookLabel={bookLabel}
              pageId={page.pageId}
              onConfirmAction={onConfirmAction}
              visiblePanels={visiblePanels}
              renderingVersion={renderingVersion}
              onNavigate={onNavigate}
              onInvalidatePages={onInvalidatePages}
              textRoles={textRoles}
              containerStructures={containerStructures}
              isMutating={isMutating}
            />
          </td>
        </tr>
      )}
    </>
  )
}

// ---------------------------------------------------------------------------
// Expanded section detail panel
// ---------------------------------------------------------------------------

function SectionDetail({
  section,
  sectionIndex,
  positioned,
  imageLeaves,
  renderReasoning,
  bookLabel,
  pageId,
  onConfirmAction,
  visiblePanels,
  renderingVersion,
  onNavigate,
  onInvalidatePages,
  textRoles,
  containerStructures,
  isMutating,
}: {
  section: PageSectioningSection
  sectionIndex: number
  positioned: boolean
  imageLeaves: ContentNodeData[]
  renderReasoning?: string
  bookLabel: string
  pageId: string
  onConfirmAction: (dialog: { message: string; onConfirm: () => void }) => void
  visiblePanels: Set<DetailPanel>
  renderingVersion: number | null
  onNavigate?: () => void
  onInvalidatePages: (...pageIds: string[]) => void
  textRoles?: Record<string, string>
  containerStructures?: Record<string, string>
  isMutating: boolean
}) {
  const { t } = useLingui()
  const { apiKey, hasImageProvider } = useApiKey()
  const { stageState: detailStageState } = useBookRun()
  const storyboardRunning = detailStageState("storyboard") === "running" || detailStageState("storyboard") === "queued"
  const queryClient = useQueryClient()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const replaceTargetRef = useRef<string | null>(null)

  const [selectedImage, setSelectedImage] = useState<{
    imageId: string
    isPruned: boolean
    rect: DOMRect
  } | null>(null)
  const [cropTarget, setCropTarget] = useState<string | null>(null)
  const [recropPageSrc, setRecropPageSrc] = useState<string | null>(null)
  const [aiImageTarget, setAiImageTarget] = useState<string | null>(null)

  const handleImageClick = useCallback((e: React.MouseEvent, img: { imageId: string; isPruned: boolean }) => {
    // Image actions write the semantic tree by index; never for a positioned owner.
    if (storyboardRunning || positioned) return
    e.stopPropagation()
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    setSelectedImage({ imageId: img.imageId, isPruned: img.isPruned, rect })
  }, [storyboardRunning, positioned])

  const handleCrop = useCallback((dataId: string) => {
    setSelectedImage(null)
    setCropTarget(dataId)
  }, [])

  const handleCropApply = useCallback(async (blob: Blob) => {
    if (!cropTarget) return
    const result = await api.uploadCroppedImage(bookLabel, pageId, cropTarget, blob)
    const pageData = queryClient.getQueryData<PageDetail>(["books", bookLabel, "pages", pageId])
    if (pageData?.sectioningTree) {
      const updated = updateSectionNodes(pageData.sectioningTree, sectionIndex, (nodes) =>
        replaceNodeId(nodes, cropTarget, result.imageId)
      )
      await api.updateSectioning(bookLabel, pageId, { ...updated, baseVersion: pageData.versions.sectioning ?? 0 })
    }
    setCropTarget(null)
    setRecropPageSrc(null)
    onInvalidatePages(pageId)
  }, [cropTarget, bookLabel, pageId, sectionIndex, queryClient, onInvalidatePages])

  const handleRecropFromPage = useCallback(async (dataId: string) => {
    setSelectedImage(null)
    try {
      const { imageBase64 } = await api.getPageImage(bookLabel, pageId)
      setCropTarget(dataId)
      setRecropPageSrc(`data:image/png;base64,${imageBase64}`)
    } catch (err) {
      console.error(t`Failed to load page image`, err)
    }
  }, [bookLabel, pageId, t])

  const handleReplace = useCallback((dataId: string) => {
    setSelectedImage(null)
    replaceTargetRef.current = dataId
    fileInputRef.current?.click()
  }, [])

  const handleFileUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    const targetId = replaceTargetRef.current
    if (!file || !targetId) return
    e.target.value = ""
    replaceTargetRef.current = null
    const result = await api.uploadCroppedImage(bookLabel, pageId, targetId, file)
    const pageData = queryClient.getQueryData<PageDetail>(["books", bookLabel, "pages", pageId])
    if (pageData?.sectioningTree) {
      const updated = updateSectionNodes(pageData.sectioningTree, sectionIndex, (nodes) =>
        replaceNodeId(nodes, targetId, result.imageId)
      )
      await api.updateSectioning(bookLabel, pageId, { ...updated, baseVersion: pageData.versions.sectioning ?? 0 })
    }
    onInvalidatePages(pageId)
  }, [bookLabel, pageId, sectionIndex, queryClient, onInvalidatePages])

  const handleAiImage = useCallback((dataId: string) => {
    setSelectedImage(null)
    setAiImageTarget(dataId)
  }, [])

  const handleAiImageSubmit = useCallback(async (
    prompt: string,
    referenceImageId?: string,
    options?: { style?: string; imageType?: string; styleImageId?: string },
  ) => {
    if (!aiImageTarget) return
    setAiImageTarget(null)
    await api.aiGenerateImage(bookLabel, pageId, prompt, apiKey, aiImageTarget, referenceImageId, undefined, {
      ...options,
      sectionIndex,
      mode: "swap",
    })
    // Task-based: server saves on completion. Invalidate after a short delay to pick up the task.
    setTimeout(() => onInvalidatePages(pageId), 2000)
  }, [aiImageTarget, bookLabel, pageId, apiKey, sectionIndex, onInvalidatePages])

  const handleDelete = useCallback(async (dataId: string) => {
    setSelectedImage(null)
    const pageData = queryClient.getQueryData<PageDetail>(["books", bookLabel, "pages", pageId])
    if (pageData?.sectioningTree) {
      const updated = updateSectionNodes(pageData.sectioningTree, sectionIndex, (nodes) =>
        deleteNode(nodes, dataId)
      )
      await api.updateSectioning(bookLabel, pageId, { ...updated, baseVersion: pageData.versions.sectioning ?? 0 })
    }
    onInvalidatePages(pageId)
  }, [bookLabel, pageId, sectionIndex, queryClient, onInvalidatePages])

  const handleSectionChange = useCallback(async (next: PageSectioningSection) => {
    const pageData = queryClient.getQueryData<PageDetail>(["books", bookLabel, "pages", pageId])
    if (!pageData?.sectioningTree) return
    const updated: PageSectioningOutput = {
      ...pageData.sectioningTree,
      sections: pageData.sectioningTree.sections.map((s, i) =>
        i === sectionIndex ? next : s
      ),
    }
    await api.updateSectioning(bookLabel, pageId, { ...updated, baseVersion: pageData.versions.sectioning ?? 0 })
    onInvalidatePages(pageId)
  }, [bookLabel, pageId, sectionIndex, queryClient, onInvalidatePages])

  const handleTogglePrune = useCallback(async (dataId: string) => {
    setSelectedImage(null)
    const pageData = queryClient.getQueryData<PageDetail>(["books", bookLabel, "pages", pageId])
    if (pageData?.sectioningTree) {
      const updated = updateSectionNodes(pageData.sectioningTree, sectionIndex, (nodes) =>
        toggleNodePruned(nodes, dataId)
      )
      await api.updateSectioning(bookLabel, pageId, { ...updated, baseVersion: pageData.versions.sectioning ?? 0 })
    }
    onInvalidatePages(pageId)
  }, [bookLabel, pageId, sectionIndex, queryClient, onInvalidatePages])

  // The sectionId names the section's HTML file. Ids are allocated once and
  // never reused, so one cannot be derived from the array index — after a
  // split/clone/delete a positional guess resolves to a *different* section.
  const previewSrc = `${BASE_URL}/books/${bookLabel}/adt-preview/${section.sectionId}.html?embed=1&v=${renderingVersion ?? 0}`

  return (
    <div className="space-y-3">
      <div className="flex gap-4">
        {/* Rendered section thumbnail */}
        {visiblePanels.has("preview") && renderingVersion != null && (
          <div className="shrink-0">
            <h4 className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider mb-1.5">
              <Trans>Preview</Trans>
            </h4>
            <button
              type="button"
              className="w-[200px] h-[260px] border rounded overflow-hidden bg-white relative cursor-pointer hover:ring-2 hover:ring-violet-400 transition-shadow"
              onClick={() => onNavigate?.()}
              title={t`Edit this section`}
            >
              <iframe
                src={previewSrc}
                title={t`Section preview`}
                className="pointer-events-none origin-top-left"
                style={{
                  width: "800px",
                  height: "1040px",
                  transform: "scale(0.25)",
                  transformOrigin: "top left",
                }}
                sandbox="allow-same-origin"
              />
            </button>
          </div>
        )}

        {/* Detail panels */}
        <div className="flex-1 space-y-3 min-w-0">
          {/* Section metadata */}
          {visiblePanels.has("metadata") && (
            <>
              <div className="flex items-center gap-4 text-xs">
                <span className="text-muted-foreground"><Trans>Background</Trans>:</span>
                <span className="flex items-center gap-1">
                  <span
                    className="inline-block w-3 h-3 rounded border"
                    style={{ backgroundColor: section.backgroundColor }}
                  />
                  <span className="font-mono">{section.backgroundColor}</span>
                </span>
                <span className="text-muted-foreground"><Trans>Text</Trans>:</span>
                <span className="flex items-center gap-1">
                  <span
                    className="inline-block w-3 h-3 rounded border"
                    style={{ backgroundColor: section.textColor }}
                  />
                  <span className="font-mono">{section.textColor}</span>
                </span>
              </div>

              {/* Render reasoning */}
              {renderReasoning && (
                <div className="rounded border bg-violet-50/50 dark:bg-violet-950/20 p-2">
                  <span className="text-[10px] font-medium text-violet-600 dark:text-violet-400 uppercase tracking-wider">
                    {t`Render Reasoning`}
                  </span>
                  <p className="text-xs text-muted-foreground mt-1 whitespace-pre-wrap">{renderReasoning}</p>
                </div>
              )}
            </>
          )}

          {/* A positioned owner's content is edited in Sectioning, not here. */}
          {visiblePanels.has("content") && positioned && (
            <FixedLayoutSectioningNote bookLabel={bookLabel} pageId={pageId} />
          )}

          {/* Content tree */}
          {visiblePanels.has("content") && !positioned && section.nodes.length > 0 && (
            <div>
              <h4 className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider mb-1.5">
                <Trans>Content</Trans>
              </h4>
              <SectionTreeEditor
                section={section}
                onChange={handleSectionChange}
                bookLabel={bookLabel}
                textRoles={textRoles}
                containerStructures={containerStructures}
                disabled={isMutating || storyboardRunning}
              />
            </div>
          )}

          {/* Images */}
          {visiblePanels.has("images") && imageLeaves.length > 0 && (() => {
            const showPruned = visiblePanels.has("prunedImages")
            const filteredImages = showPruned
              ? imageLeaves
              : imageLeaves.filter((img) => !img.isPruned)
            if (filteredImages.length === 0) return null
            return (
            <div>
              <h4 className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider mb-1.5">
                <Trans>Images</Trans>
              </h4>
              <div className="flex flex-wrap gap-2">
                {filteredImages.map((img) => (
                  <div
                    key={img.nodeId}
                    className={cn(
                      "border rounded p-1.5 flex flex-col items-center gap-1 cursor-pointer hover:ring-2 hover:ring-primary/50 transition-shadow",
                      img.isPruned && "opacity-50 border-dashed",
                      selectedImage?.imageId === img.nodeId && "ring-2 ring-primary"
                    )}
                    onClick={(e) => handleImageClick(e, { imageId: img.nodeId, isPruned: img.isPruned })}
                  >
                    <img
                      src={`${BASE_URL}/books/${bookLabel}/images/${img.nodeId}`}
                      alt={img.nodeId}
                      className="h-16 w-auto object-contain rounded"
                    />
                    <span className="text-[10px] font-mono text-muted-foreground">{img.nodeId}</span>
                    {img.isPruned && (
                      <span className="text-[10px] text-amber-600"><Trans>pruned</Trans></span>
                    )}
                  </div>
                ))}
              </div>
            </div>
            )
          })()}
        </div>
      </div>

      {/* Image action toolbar (same as storyboard) */}
      {selectedImage && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setSelectedImage(null)} />
          <SectionEditToolbar
            dataId={selectedImage.imageId}
            rect={selectedImage.rect}
            containerOffset={{ top: 0, left: 0 }}
            isImage
            isPruned={selectedImage.isPruned}
            imageSrc={`${BASE_URL}/books/${bookLabel}/images/${selectedImage.imageId}`}
            onCrop={!storyboardRunning ? handleCrop : undefined}
            onRecropFromPage={!storyboardRunning ? handleRecropFromPage : undefined}
            onReplace={!storyboardRunning ? handleReplace : undefined}
            onAiImage={hasImageProvider && !storyboardRunning ? handleAiImage : undefined}
            onDelete={!storyboardRunning ? (dataId) => {
              onConfirmAction({
                message: t`Are you sure you want to delete this image? This action cannot be undone.`,
                onConfirm: () => handleDelete(dataId),
              })
            } : undefined}
            onTogglePrune={!storyboardRunning ? handleTogglePrune : undefined}
          />
        </>
      )}

      {/* Hidden file input for image replace */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFileUpload}
      />

      {/* Crop dialog */}
      {cropTarget && (() => {
        // Overlay the original placement only when recropping from the full page;
        // an in-place crop uses the image itself, where the full frame is correct.
        const bounds = recropPageSrc
          ? queryClient
              .getQueryData<PageDetail>(["books", bookLabel, "pages", pageId])
              ?.imagesMeta.find((m) => m.imageId === cropTarget)?.bounds
          : undefined
        return (
          <ImageCropDialog
            imageSrc={recropPageSrc ?? `${BASE_URL}/books/${bookLabel}/images/${cropTarget}`}
            initialRect={bounds ? pageBoundsToCropRect(bounds) : undefined}
            onApply={handleCropApply}
            onClose={() => { setCropTarget(null); setRecropPageSrc(null) }}
          />
        )
      })()}

      {/* AI image dialog */}
      {aiImageTarget && (
        <AiImageDialog
          currentImageSrc={`${BASE_URL}/books/${bookLabel}/images/${aiImageTarget}`}
          imageId={aiImageTarget}
          bookLabel={bookLabel}
          onSubmit={handleAiImageSubmit}
          onClose={() => setAiImageTarget(null)}
        />
      )}
    </div>
  )
}

// Apply a pure tree transform to a specific section inside a sectioningTree
// payload and return the updated payload ready to send to the API.
function updateSectionNodes(
  tree: PageSectioningOutput,
  sectionIndex: number,
  transform: (nodes: ContentNodeData[]) => ContentNodeData[]
): PageSectioningOutput {
  return {
    ...tree,
    sections: tree.sections.map((s, i) =>
      i === sectionIndex ? { ...s, nodes: transform(s.nodes) } : s
    ),
  }
}
