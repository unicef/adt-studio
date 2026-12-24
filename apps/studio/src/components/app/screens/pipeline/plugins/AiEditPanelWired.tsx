import { openBookSettingsSurface } from "@/components/app/screens/pipeline/book-settings/bookSettingsSurface"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useRouter } from "@tanstack/react-router"
import { Trans, useLingui } from "@lingui/react/macro"
import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import { ArrowUp, Loader2, Sparkles } from "lucide-react"
import { api, ApiError, type PageSummarySection } from "@/api/client"
import { ScrollArea } from "@/components/ui/scroll-area"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useAiEditOutcomes } from "@/components/pipeline/stages/storyboard/components/use-ai-edit-outcomes"
import { AiEditNotice } from "@/components/pipeline/stages/storyboard/components/AiEditNotice"
import { useCanvasEditing } from "@/components/app/screens/pipeline/canvas/editing/CanvasEditing"
import { useStoryboardTools } from "@/components/app/screens/pipeline/canvas/tools/StoryboardToolsContext"
import { useRightPanelTab } from "@/components/app/screens/pipeline/shared/rightPanelTab"
import { useAiFailure } from "@/components/app/screens/pipeline/canvas/tools/useAiFailure"
import { bookTasksKey, useBookTasks } from "@/hooks/use-book-tasks"
import { useAiEditHistory, usePage } from "@/hooks/use-pages"
import { cn } from "@/lib/utils"
import { HistoryTurn, Shell, type ShellHeader } from "./AiEditShell"

const SUGGESTIONS: MessageDescriptor[] = [
  msg`Make the title larger and bolder`,
  msg`Place the image beside the text`,
  msg`Add more space between paragraphs`,
  msg`Make the text larger and easier to read`,
]

export interface AiEditPanelWiredProps {
  label: string
  pageId: string | null
  pageLabel?: string
  sections?: PageSummarySection[]
  sectionIndex?: number | null
  onSelectSection?: (sectionIndex: number) => void
  empty?: boolean
  open: boolean
  onCollapse: () => void
  header?: ShellHeader
}

export function AiEditPanelWired({
  label,
  pageId,
  pageLabel,
  sections,
  sectionIndex,
  onSelectSection,
  empty,
  open,
  onCollapse,
  header,
}: AiEditPanelWiredProps) {
  const { t, i18n } = useLingui()
  const queryClient = useQueryClient()
  const { apiKey } = useApiKey()
  const canEdit = useBookStructuredTextAvailability(label)
  const { tasks } = useBookTasks(label)
  const inputRef = useRef<HTMLInputElement>(null)
  const router = useRouter()

  const visible = (sections ?? []).filter((section) => !section.isPruned)
  const [picked, setPicked] = useState<number | null>(null)
  useEffect(() => setPicked(null), [pageId])
  const current = sectionIndex ?? picked ?? visible[0]?.sectionIndex ?? 0
  const position = visible.findIndex((section) => section.sectionIndex === current)

  const history = useAiEditHistory(label, pageId ?? "", current, {
    enabled: open && !empty && !!pageId,
  })
  const turns = history.data?.history ?? []
  // Edit guard: the page's sectioning and rendering versions as the screen shows them (develop's Storyboard section
  // editor). The server rejects the edit (409) if either changed since; the error shows under the composer.
  const page = usePage(label, pageId ?? "", { enabled: open && !empty && !!pageId })
  const versions = page.data?.versions

  const [instruction, setInstruction] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const running = tasks.some(
    (task) => task.kind === "ai-edit" && task.pageId === pageId && (task.status === "running" || task.status === "queued"),
  )
  const busy = submitting || running

  // An edit works from the saved page and writes a new one: not while the page is being written, nor over changes
  // that aren't saved (develop's rule and words).
  const { lockReason, dirty, saving } = useCanvasEditing()
  const blocked = busy ? null : lockReason ? t`Task running...` : dirty || saving ? t`Save or discard your changes before AI editing` : null

  const describeFailure = useAiFailure()
  const described = useMemo(() => tasks.map((task) => (task.kind === "ai-edit" && task.status === "failed" ? { ...task, error: describeFailure(task, t`AI edit failed`) } : task)), [tasks, describeFailure, t])
  // With the panel put away or on its other tab, the failure is said on the canvas.
  const [tab] = useRightPanelTab()
  const showOnCanvas = useStoryboardTools()?.showError
  const inView = open && tab === "ai"
  const inViewRef = useRef(inView)
  inViewRef.current = inView
  const onFailed = useCallback(
    (message: string) => {
      setError(message)
      if (!inView) showOnCanvas?.(message)
    },
    [inView, showOnCanvas],
  )
  const { notice, dismissNotice, trackSubmission, reportResult } = useAiEditOutcomes({ tasks: described, pageId: pageId ?? "", sectionIndex: current, onFailed, setInstruction })
  useEffect(() => setError(null), [pageId, current])
  // Said once on the canvas too when nobody is looking at this panel.
  useEffect(() => {
    if (notice && !inViewRef.current) showOnCanvas?.(notice.kind === "unsupported" ? t`AI editing can't do this` : t`This AI edit may not have been fully applied`)
  }, [notice, showOnCanvas, t])

  const wasRunning = useRef(false)
  useEffect(() => {
    if (running) {
      wasRunning.current = true
      return
    }
    if (!wasRunning.current) return
    wasRunning.current = false
    void queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
  }, [running, label, queryClient])

  const choose = (index: number) => {
    setPicked(index)
    onSelectSection?.(index)
  }

  const submit = (text: string) => {
    const trimmed = text.trim()
    if (!trimmed || !pageId || !canEdit || busy || blocked || !versions) return
    setError(null)
    dismissNotice()
    setSubmitting(true)
    const target = { pageId, sectionIndex: current, instruction: trimmed }
    setInstruction("")
    api
      .aiEditSection(label, pageId, current, trimmed, apiKey, undefined, versions.sectioning ?? 0, versions.rendering ?? 0)
      .then((response) => {
        if (response.status === "submitted") trackSubmission(response.taskId, target)
        else reportResult(response, target)
        return queryClient.invalidateQueries({ queryKey: bookTasksKey(label) })
      })
      .catch((err: unknown) => {
        setInstruction(trimmed)
        setError(describeFailure(err, t`AI edit failed`))
        // Rejected as stale: load the page as the book has it now, so a second try is made against it.
        if (err instanceof ApiError && err.status === 409) void queryClient.invalidateQueries({ queryKey: ["books", label, "pages", pageId] })
      })
      .finally(() => setSubmitting(false))
  }

  const sectionName = position >= 0 ? t`section ${position + 1}` : t`section`

  const composer = !canEdit && !empty ? (
    <div className="flex items-center justify-between gap-3 border-t p-3">
      <span className="text-[12px] leading-snug text-muted-foreground">
        <Trans>Edit with AI needs an AI provider for this book.</Trans>
      </span>
      <button
        type="button"
        onClick={() => openBookSettingsSurface(router, "models")}
        className="shrink-0 rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition-colors hover:bg-muted"
      >
        <Trans>Set up AI access</Trans>
      </button>
    </div>
  ) : (
    <form
      className="border-t p-3"
      onSubmit={(event) => {
        event.preventDefault()
        submit(instruction)
      }}
    >
      <div
        className={cn(
          "flex items-center gap-2 rounded-[10px] border bg-card py-1.5 pl-3 pr-1.5 transition-[border-color,box-shadow] focus-within:border-brand-400 focus-within:shadow-[0_0_0_3px_var(--brand-50)]",
          (!canEdit || empty || blocked) && "opacity-60",
        )}
      >
        <Sparkles className="size-3.5 shrink-0 text-brand-600" />
        <input
          ref={inputRef}
          type="text"
          value={instruction}
          onChange={(event) => setInstruction(event.target.value)}
          disabled={!canEdit || empty || !pageId || !!blocked}
          title={blocked ?? undefined}
          placeholder={
            empty
              ? t`Available once this page is built`
              : blocked
              ? blocked
              : canEdit
                ? t`Ask the AI to change ${sectionName}…`
                : t`Set up an AI provider to edit with AI`
          }
          aria-label={t`Instruction for the AI`}
          className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
        />
        <button
          type="submit"
          disabled={!instruction.trim() || busy || !!blocked || !canEdit || !versions}
          aria-label={t`Send`}
          className="grid size-7 shrink-0 place-items-center rounded-lg bg-brand-600 text-white transition-[opacity,transform] duration-150 hover:bg-brand-700 active:scale-95 disabled:opacity-35"
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <ArrowUp className="size-3.5" />}
        </button>
      </div>
    </form>
  )

  return (
    <Shell
      title={<Trans>Edit with AI</Trans>}
      meta={pageLabel ? `${pageLabel} · ${sectionName}` : ""}
      composerPlaceholder=""
      composer={composer}
      onCollapse={onCollapse}
      header={header}
    >
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-3 p-3.5">
          {empty ? (
            <p className="rounded-xl border border-dashed px-3 py-6 text-center text-[11.5px] leading-relaxed text-muted-foreground">
              <Trans>AI edits change a page's layout, so they work once the page is built. Pages land here as the storyboard lays them out.</Trans>
            </p>
          ) : (
            <>
              {notice && (
                <div className="overflow-hidden rounded-xl border border-amber-200 *:border-b-0 dark:border-amber-900">
                  <AiEditNotice
                    notice={notice}
                    hint={notice.kind === "unverified" ? t`The change was saved. Check the page.` : instruction ? t`Your instruction is back in the box, so you can word it differently.` : undefined}
                    onDismiss={dismissNotice}
                  />
                </div>
              )}
              {visible.length > 1 && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    <Trans>Section</Trans>
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {visible.map((section, index) => (
                      <button
                        key={section.sectionIndex}
                        type="button"
                        onClick={() => choose(section.sectionIndex)}
                        title={section.textPreview || section.sectionType}
                        className={cn(
                          "min-w-7 rounded-md border px-2 py-1 text-[11px] font-medium tabular-nums transition-colors duration-150",
                          section.sectionIndex === current
                            ? "border-brand-300 bg-brand-50 text-brand-700"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                      >
                        {index + 1}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {turns.length === 0 && !busy && (
                <p className="py-4 text-center text-[11.5px] leading-relaxed text-muted-foreground">
                  <Trans>No AI edits on this section yet.</Trans>
                </p>
              )}
              {turns.map((turn) => (
                <HistoryTurn key={turn.correlationId} turn={turn} />
              ))}

              {busy && (
                <div className="flex items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-3 py-2.5 text-[12px] text-brand-800 animate-in fade-in duration-200">
                  <Loader2 className="size-3.5 animate-spin" />
                  <Trans>Editing {sectionName}… the page refreshes when it is done.</Trans>
                </div>
              )}
              {error && (
                <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[11.5px] text-red-700 animate-in fade-in duration-200">
                  {error}
                </p>
              )}

              <div className="flex flex-col gap-1.5 border-t border-dashed pt-2.5">
                <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  <Trans>Try</Trans>
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion.id ?? String(suggestion.message)}
                      type="button"
                      disabled={!canEdit || busy || !!blocked}
                      onClick={() => {
                        setInstruction(i18n._(suggestion))
                        inputRef.current?.focus()
                      }}
                      className="rounded-full border px-2.5 py-1 text-[11px] text-foreground transition-colors hover:border-brand-300 hover:bg-brand-50 disabled:opacity-50"
                    >
                      {i18n._(suggestion)}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </ScrollArea>
    </Shell>
  )
}
