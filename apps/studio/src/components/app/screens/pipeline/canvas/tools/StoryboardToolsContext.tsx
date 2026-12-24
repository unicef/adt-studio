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
import { useCanvasEditing } from "../editing/CanvasEditing"
import { currentSectionIndex, hasCustomActivity, withPendingPrune } from "../editing/sectioningDraft"
import { AI_EDIT_KIND, AI_IMAGE_KIND, createdSectionIndexOf, finishedTasks, isGenerating, isRunning, staleTaskIds } from "./generateActivity"
import { useAiFailure } from "./useAiFailure"
import { RebuildPageDialog } from "./RebuildPageDialog"

export interface CompletionBanner {
  taskId: string
  kind: "activity" | "image"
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
  storyboardRunning,
  rebuild,
  children,
}: {
  label: string
  page: PipelinePage | null
  storyboardRunning: boolean
  rebuild: PageRebuild
  children: ReactNode
}) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const editing = useCanvasEditing()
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

  let rebuildBlocked: string | null = null
  if (!page?.hasRendering) rebuildBlocked = t`Available once this page is built`
  else if (page.isDiscarded) rebuildBlocked = t`It is left out of the book.`
  else if (rebuilding) rebuildBlocked = t`Rebuilding page ${pageNumber}…`
  else if (rebuild.disabledReason) rebuildBlocked = rebuild.disabledReason
  else if (generating) rebuildBlocked = t`Wait for the activity to finish generating`
  else if (editing.lockReason) rebuildBlocked = editing.lockReason
  else if (editing.dirty || editing.saving) rebuildBlocked = t`Save or discard your changes first`
  // The renderer builds from the sections, which don't hold a custom activity's script (develop's guard).
  else if (hasCustomActivity(page)) rebuildBlocked = t`This page has a custom activity, and rebuilding would remove its script. Use HTML source or Ask AI instead.`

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
      banner,
      dismissBanner: () => setBanner(null),
      error,
      showError: setError,
      dismissError: () => setError(null),
      view,
      highlighted,
    }),
    [label, page, sections, current, currentHasHtml, storyboardRunning, htmlOpen, htmlHeight, agentAvailable, generating, aiEditing, imageGenerating, reportImageFailure, rebuilding, rebuildBlocked, pageId, pageNumber, banner, error, view, highlighted],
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
          takesInstruction={!isFixedLayoutConfig(config?.merged) && pageIsBuiltByAI(config?.merged, sections.filter((section) => !section.isPruned).map((section) => section.sectionType))}
          blocked={rebuildBlocked}
          onRebuild={(instruction) => {
            setToRebuild(null)
            rebuild.rebuild([toRebuild.pageId], instruction)
          }}
          onClose={() => setToRebuild(null)}
        />
      )}
    </StoryboardToolsContext>
  )
}
