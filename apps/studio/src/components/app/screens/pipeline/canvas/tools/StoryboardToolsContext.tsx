import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { api, type PageSummarySection } from "@/api/client"
import { GenerateActivityDialog, type ActivityGenMode } from "@/components/pipeline/stages/storyboard/components/GenerateActivityDialog"
import { useApiKey, useBookAgentAvailability } from "@/hooks/use-api-key"
import { bookTasksKey, useBookTasks } from "@/hooks/use-book-tasks"
import { useActiveConfig } from "@/hooks/use-debug"
import { isFixedLayoutConfig, pageIsBuiltByAI } from "@/lib/render-strategy"
import type { PageRebuild } from "@/components/app/screens/pipeline/runs/usePageRebuild"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { scrollBehavior } from "@/lib/utils"
import { useActivitySession } from "../activity/ActivitySession"
import { useCanvasEditing } from "../editing/CanvasEditing"
import { currentSectionIndex, hasCustomActivity, isCustomActivity, withPendingPrune } from "../editing/sectioningDraft"
import { AI_EDIT_KIND, AI_IMAGE_KIND, createdSectionIndexOf, finishedTasks, isGenerating, isRunning, staleTaskIds } from "./generateActivity"
import { useAiFailure } from "./useAiFailure"
import { RebuildPageDialog } from "./RebuildPageDialog"
import { SectionActionDialog } from "./SectionActionDialog"
import { useSectionActions, type MergeTarget, type SectionWork } from "./useSectionActions"
import { useOpenHumanPanel } from "@/components/app/screens/pipeline/shared/rightPanelTab"

export interface CompletionBanner {
  taskId: string
  kind: "activity" | "image" | "duplicated"
  targetSectionIndex?: number
}

interface StoryboardToolsValue {
  label: string
  page: PipelinePage | null
  sections: PageSummarySection[]
  current: PageSummarySection | null
  currentHasHtml: boolean
  storyboardRunning: boolean
  htmlOpen: boolean
  htmlVisible: boolean
  setHtmlOpen: (open: boolean) => void
  htmlHeight: number
  setHtmlHeight: (height: number) => void
  agentAvailable: boolean
  generating: boolean
  /** The AI is changing the open page, or drawing a picture for it. */
  aiEditing: boolean
  imageGenerating: boolean
  /** An AI picture couldn't be started: shown where its result would be. */
  reportImageFailure: (error: unknown) => void
  openGenerate: () => void
  /** The open page is being built again. */
  rebuilding: boolean
  rebuildBlocked: string | null
  openRebuild: () => void
  /** The one section being rebuilt, when it isn't the whole page. */
  rebuildingSection: number | null
  /** The current section's own rebuild, asked for in the panel on the right. */
  sectionRebuildBlocked: string | null
  sectionRebuildOpen: boolean
  /** The section is built by the AI, which takes instructions. */
  sectionTakesInstruction: boolean
  openSectionRebuild: () => void
  closeSectionRebuild: () => void
  rebuildSection: (instruction?: string) => void
  /** Merge, duplicate and delete. They write at once, so the page must have no unsaved change. */
  sectionActionsBlocked: string | null
  sectionWork: SectionWork | null
  mergeTargets: MergeTarget[]
  askMerge: (target: MergeTarget) => void
  askDelete: () => void
  duplicateSection: () => void
  banner: CompletionBanner | null
  dismissBanner: () => void
  error: string | null
  /** Shows on the canvas a failure whose own place is not on screen. */
  showError: (message: string) => void
  dismissError: () => void
  view: (sectionIndex: number) => void
  highlighted: number | null
}

const StoryboardToolsContext = createContext<StoryboardToolsValue | null>(null)

export function useStoryboardTools(): StoryboardToolsValue | null {
  return useContext(StoryboardToolsContext)
}

const BANNER_MS = 10_000
const HIGHLIGHT_MS = 1_800

function defaultHtmlHeight(): number {
  return typeof window === "undefined" ? 280 : Math.max(180, Math.floor(window.innerHeight * 0.3))
}

export function StoryboardToolsProvider({
  label,
  page,
  pages,
  storyboardRunning,
  rebuild,
  onShowPanel,
  children,
}: {
  label: string
  page: PipelinePage | null
  /** The book's pages, in order: a section at the edge of its page can join the page beside it. */
  pages: PipelinePage[]
  storyboardRunning: boolean
  rebuild: PageRebuild
  /** Brings the panel on the right back when the canvas put it away. */
  onShowPanel?: () => void
  children: ReactNode
}) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const editing = useCanvasEditing()
  const session = useActivitySession()
  const unsaved = editing.dirty || editing.saving || !!session?.draft
  const { tasks } = useBookTasks(label)
  const agentAvailable = useBookAgentAvailability(label)
  const { apiKey, anthropicKey, googleKey } = useApiKey()
  const [htmlOpen, setHtmlOpen] = useState(false)
  const [htmlHeight, setHtmlHeight] = useState(defaultHtmlHeight)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [toRebuild, setToRebuild] = useState<{ pageId: string; pageNumber: number } | null>(null)
  const { data: config } = useActiveConfig(label)
  const [banner, setBanner] = useState<CompletionBanner | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [highlighted, setHighlighted] = useState<number | null>(null)
  const pageId = page?.pageId ?? null

  const sections = useMemo(
    () => withPendingPrune(page?.sections ?? [], editing.pendingSectioning),
    [page?.sections, editing.pendingSectioning],
  )
  const currentIndex = currentSectionIndex(sections, editing.selection?.sectionIndex, editing.focusedSection)
  const current = sections.find((section) => section.sectionIndex === currentIndex) ?? null
  const currentHasHtml = current ? !!editing.sectionHtml(current.sectionIndex) : false
  const generating = isGenerating(tasks, pageId)
  const aiEditing = isRunning(tasks, pageId, AI_EDIT_KIND)
  const imageGenerating = isRunning(tasks, pageId, AI_IMAGE_KIND)
  const describeFailure = useAiFailure()
  const reportImageFailure = useCallback((failure: unknown) => setError(describeFailure(failure, t`Generation failed`)), [describeFailure, t])
  const rebuilding = !!pageId && rebuild.rebuilding.has(pageId)
  const pageNumber = page?.pageNumber ?? 0

  const rebuildingSection = (rebuilding && pageId ? rebuild.rebuildingSections?.get(pageId) : undefined) ?? null
  const openHuman = useOpenHumanPanel()
  const [sectionRebuildOpen, setSectionRebuildOpen] = useState(false)
  useEffect(() => setSectionRebuildOpen(false), [pageId, currentIndex])

  let rebuildBlocked: string | null = null
  if (!page?.hasRendering) rebuildBlocked = t`Available once this page is built`
  else if (page.isDiscarded) rebuildBlocked = t`It is left out of the book.`
  else if (rebuilding) rebuildBlocked = rebuildingSection === null ? t`Rebuilding page ${pageNumber}…` : t`Rebuilding section ${rebuildingSection + 1}…`
  else if (rebuild.disabledReason) rebuildBlocked = rebuild.disabledReason
  else if (generating) rebuildBlocked = t`Wait for the activity to finish generating`
  else if (editing.lockReason) rebuildBlocked = editing.lockReason
  else if (unsaved) rebuildBlocked = t`Save or discard your changes first`
  let sectionRebuildBlocked = current ? rebuildBlocked : t`This page has no sections yet`
  if (!sectionRebuildBlocked && current?.isPruned) sectionRebuildBlocked = t`It is left out of the book.`
  else if (!sectionRebuildBlocked && isCustomActivity(current?.sectionType)) sectionRebuildBlocked = t`This is a custom activity, and rebuilding would remove its script. Use HTML source or Ask AI instead.`
  // The renderer builds from the sections, which don't hold a custom activity's script (develop's guard).
  if (!rebuildBlocked && page && hasCustomActivity(page)) rebuildBlocked = t`This page has a custom activity, and rebuilding would remove its script. Use HTML source or Ask AI instead.`

  let sectionActionsBlocked: string | null = null
  if (!current) sectionActionsBlocked = t`This page has no sections yet`
  else if (storyboardRunning) sectionActionsBlocked = t`Wait for the storyboard to finish building`
  else if (generating) sectionActionsBlocked = t`Wait for the activity to finish generating`
  else if (editing.lockReason) sectionActionsBlocked = editing.lockReason
  else if (unsaved) sectionActionsBlocked = t`Save or discard your changes first`
  const clearNews = useCallback(() => {
    setBanner(null)
    setError(null)
  }, [])
  const closeActivity = session?.close
  const startAction = useCallback(() => {
    clearNews()
    closeActivity?.()
  }, [clearNews, closeActivity])
  const tellDuplicated = useCallback(() => setBanner({ taskId: "duplicated", kind: "duplicated" }), [])
  const actions = useSectionActions({
    label,
    page,
    pages,
    current,
    blocked: sectionActionsBlocked,
    rebuild,
    onStart: startAction,
    onError: setError,
    onDuplicated: tellDuplicated,
  })

  // Before the news of the page is read: work that ended while another page was open is told when this one opens.
  useEffect(() => {
    setBanner(null)
    setError(null)
  }, [pageId])

  const announced = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (tasks.length === 0 && !announced.current) return
    if (!announced.current) announced.current = new Set(staleTaskIds(tasks, Date.now()))
    const seen = announced.current
    for (const task of finishedTasks(tasks, pageId, "failed", seen)) {
      seen.add(task.taskId)
      setError(describeFailure(task, task.kind === AI_IMAGE_KIND ? t`Generation failed` : t`Activity generation failed`))
    }
    for (const task of finishedTasks(tasks, pageId, "completed", seen)) {
      seen.add(task.taskId)
      const image = task.kind === AI_IMAGE_KIND
      // The page has a new version with the picture in it.
      if (image) void queryClient.invalidateQueries({ queryKey: ["books", label, "pages", task.pageId] })
      setBanner(image ? { taskId: task.taskId, kind: "image" } : { taskId: task.taskId, kind: "activity", targetSectionIndex: createdSectionIndexOf(task.result) })
    }
  }, [tasks, pageId, label, queryClient, describeFailure, t])

  useEffect(() => {
    if (highlighted === null) return
    const handle = setTimeout(() => setHighlighted(null), HIGHLIGHT_MS)
    return () => clearTimeout(handle)
  }, [highlighted])

  useEffect(() => {
    if (!banner) return
    const handle = setTimeout(() => setBanner(null), BANNER_MS)
    return () => clearTimeout(handle)
  }, [banner])

  const submit = useCallback(
    (description: string, options: { inclusiveDesign: boolean; mode: ActivityGenMode }) => {
      setDialogOpen(false)
      if (!agentAvailable || !pageId) return
      setError(null)
      api
        .agentGenerateActivity(label, pageId, description, apiKey, options, {
          anthropicApiKey: anthropicKey || undefined,
          googleApiKey: googleKey || undefined,
        })
        .then(() => queryClient.invalidateQueries({ queryKey: bookTasksKey(label) }))
        .catch((err: unknown) => {
          setError(describeFailure(err, t`Activity generation failed`))
        })
    },
    [agentAvailable, pageId, label, apiKey, anthropicKey, googleKey, queryClient, describeFailure, t],
  )

  const { focusSection } = editing
  const view = useCallback(
    (sectionIndex: number) => {
      focusSection(sectionIndex)
      setHighlighted(sectionIndex)
      requestAnimationFrame(() => {
        document
          .querySelector(`[data-canvas-section="${sectionIndex}"]`)
          ?.scrollIntoView({ behavior: scrollBehavior(), block: "start" })
      })
    },
    [focusSection],
  )

  const byAI = useCallback((types: string[]) => !isFixedLayoutConfig(config?.merged) && pageIsBuiltByAI(config?.merged, types), [config?.merged])
  const sectionTakesInstruction = !!current && byAI([current.sectionType])
  const openSectionRebuild = useCallback(() => {
    if (currentIndex === null) return
    // The section's own controls show when none of its elements is picked.
    focusSection(currentIndex)
    onShowPanel?.()
    openHuman()
    setSectionRebuildOpen(true)
  }, [currentIndex, focusSection, onShowPanel, openHuman])
  const { rebuild: startRebuild } = rebuild
  const rebuildSection = useCallback(
    (instruction?: string) => {
      if (!pageId || currentIndex === null || sectionRebuildBlocked) return
      setSectionRebuildOpen(false)
      startRebuild([pageId], instruction, currentIndex)
    },
    [pageId, currentIndex, sectionRebuildBlocked, startRebuild],
  )

  const value = useMemo<StoryboardToolsValue>(
    () => ({
      label,
      page,
      sections,
      current,
      currentHasHtml,
      storyboardRunning,
      htmlOpen,
      htmlVisible: htmlOpen && currentHasHtml,
      setHtmlOpen,
      htmlHeight,
      setHtmlHeight,
      agentAvailable,
      generating,
      aiEditing,
      imageGenerating,
      reportImageFailure,
      openGenerate: () => setDialogOpen(true),
      rebuilding,
      rebuildBlocked,
      openRebuild: () => pageId && setToRebuild({ pageId, pageNumber }),
      rebuildingSection,
      sectionRebuildBlocked,
      sectionRebuildOpen,
      sectionTakesInstruction,
      openSectionRebuild,
      closeSectionRebuild: () => setSectionRebuildOpen(false),
      rebuildSection,
      sectionActionsBlocked,
      sectionWork: actions.work,
      mergeTargets: actions.mergeTargets,
      askMerge: actions.askMerge,
      askDelete: actions.askDelete,
      duplicateSection: actions.duplicate,
      banner,
      dismissBanner: () => setBanner(null),
      error,
      showError: setError,
      dismissError: () => setError(null),
      view,
      highlighted,
    }),
    [label, page, sections, current, currentHasHtml, storyboardRunning, htmlOpen, htmlHeight, agentAvailable, generating, aiEditing, imageGenerating, reportImageFailure, rebuilding, rebuildBlocked, pageId, pageNumber, rebuildingSection, sectionRebuildBlocked, sectionRebuildOpen, sectionTakesInstruction, openSectionRebuild, rebuildSection, sectionActionsBlocked, actions, banner, error, view, highlighted],
  )

  return (
    <StoryboardToolsContext value={value}>
      {children}
      {dialogOpen && page && (
        <GenerateActivityDialog
          anchorPageId={page.pageId}
          anchorPageNumber={page.pageNumber}
          onSubmit={submit}
          onClose={() => setDialogOpen(false)}
        />
      )}
      {toRebuild && toRebuild.pageId === pageId && (
        <RebuildPageDialog
          pageNumber={toRebuild.pageNumber}
          takesInstruction={byAI(sections.filter((section) => !section.isPruned).map((section) => section.sectionType))}
          blocked={rebuildBlocked}
          onRebuild={(instruction) => {
            setToRebuild(null)
            rebuild.rebuild([toRebuild.pageId], instruction)
          }}
          onClose={() => setToRebuild(null)}
        />
      )}
      {actions.asking && <SectionActionDialog {...actions.asking} blocked={sectionActionsBlocked} onClose={actions.cancel} />}
    </StoryboardToolsContext>
  )
}
