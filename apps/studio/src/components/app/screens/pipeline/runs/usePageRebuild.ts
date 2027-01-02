import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "@/components/ui/sonner"
import type { StoryboardRenderRequest } from "@adt/types"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useBookRun } from "@/hooks/use-book-run"
import { useActiveConfig } from "@/hooks/use-debug"
import { isFixedLayoutConfig } from "@/lib/render-strategy"
import { bookTasksKey, useBookTasks } from "@/hooks/use-book-tasks"
import { invalidateStoryboardDependents } from "@/hooks/use-page-mutations"
import { useAiFailure } from "@/components/app/screens/pipeline/canvas/tools/useAiFailure"
import { useStoryboardPageConsent } from "./ProtectedRunConsent"
import { submitRebuild } from "./useRebuildConsent"
import { useLabRebuildSim } from "@/components/app/lab/rebuildSim"

const RE_RENDER_KIND = "re-render"
const NO_IDS: ReadonlySet<string> = new Set()

export interface PageRebuild {
  /** The instruction guides the AI on a single page, or on one section of it; the batch call takes neither. */
  rebuild: (pageIds: string[], instruction?: string, sectionIndex?: number) => void
  /** Builds what the server handed back after a merge; it was agreed to with the merge. Rejects when it couldn't start. */
  send: (requests: StoryboardRenderRequest[], sectionIndex?: number) => Promise<void>
  rebuilding: ReadonlySet<string>
  /** The one section being rebuilt, by page, when it isn't the whole page. */
  rebuildingSections?: ReadonlyMap<string, number>
  canRebuild: boolean
  disabledReason: string | null
}

/**
 * Rebuilds individual storyboard pages from their current sections — one page
 * through the single-page re-render, several as one batch task — instead of
 * re-running the whole Storyboard stage.
 */
export function usePageRebuild(label: string): PageRebuild {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const describeFailure = useAiFailure()
  const { prepareRebuild } = useStoryboardPageConsent()
  const { apiKey } = useApiKey()
  // Any AI provider the book can use, as develop's storyboard (not only an OpenAI key).
  const connected = useBookStructuredTextAvailability(label)
  // A fixed layout is drawn from the PDF, without AI (develop's rule).
  const { data: config } = useActiveConfig(label)
  const hasProvider = connected || isFixedLayoutConfig(config?.merged)
  const { tasks } = useBookTasks(label)
  const storyboardState = useBookRun().stageState("storyboard")
  const sim = useLabRebuildSim(label)
  const [submitting, setSubmitting] = useState<ReadonlySet<string>>(NO_IDS)
  const [batches, setBatches] = useState<Record<string, string[]>>({})
  const [sectionOf, setSectionOf] = useState<ReadonlyMap<string, number>>(new Map())
  const settled = useRef(new Set<string>())

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
    invalidateStoryboardDependents(queryClient, label)
  }, [queryClient, label])

  useEffect(() => {
    let changed = false
    for (const task of tasks) {
      const pageIds = batches[task.taskId]
      if (!pageIds || settled.current.has(task.taskId)) continue
      if (task.status !== "completed" && task.status !== "failed") continue
      settled.current.add(task.taskId)
      changed = true
      if (task.status === "failed") toast.error(describeFailure(task, t`Rebuilding the pages failed.`))
    }
    if (changed) refresh()
  }, [tasks, batches, refresh, describeFailure, t])

  const rebuilding = useMemo(() => {
    const ids = new Set(submitting)
    for (const task of tasks) {
      if (task.kind !== RE_RENDER_KIND || (task.status !== "running" && task.status !== "queued")) continue
      for (const id of batches[task.taskId] ?? (task.pageId ? [task.pageId] : [])) ids.add(id)
    }
    if (sim) for (const id of sim.rebuilding) ids.add(id)
    return ids
  }, [submitting, tasks, batches, sim])

  const storyboardRunning = storyboardState === "running" || storyboardState === "queued"
  const disabledReason = sim
    ? null
    : storyboardRunning
      ? t`Wait for the storyboard to finish building`
      : !hasProvider
        ? t`Connect an AI provider to run storyboard.`
        : null

  const send = useCallback(
    async (requests: StoryboardRenderRequest[], sectionIndex?: number) => {
      const ids = requests.map((request) => request.pageId)
      const inSection = requests.length === 1 && requests[0].origin.scope === "section"
      setSubmitting((previous) => new Set([...previous, ...ids]))
      setSectionOf((previous) => {
        const next = new Map(previous)
        for (const id of ids) next.delete(id)
        if (inSection && sectionIndex !== undefined) next.set(ids[0], sectionIndex)
        return next
      })
      try {
        const { taskId } = await submitRebuild(label, apiKey, requests, sectionIndex)
        if (taskId) setBatches((previous) => ({ ...previous, [taskId]: ids }))
        else refresh()
        void queryClient.invalidateQueries({ queryKey: bookTasksKey(label) })
      } finally {
        setSubmitting((previous) => {
          const next = new Set(previous)
          for (const id of ids) next.delete(id)
          return next
        })
      }
    },
    [label, apiKey, refresh, queryClient],
  )

  const rebuild = useCallback(
    (pageIds: string[], instruction?: string, sectionIndex?: number) => {
      const ids = pageIds.filter((id) => !rebuilding.has(id))
      if (ids.length === 0 || disabledReason) return
      if (sim) {
        sim.rebuild(ids)
        return
      }
      void (async () => {
        try {
          const requests = await prepareRebuild(ids, { instruction, sectionIndex })
          if (requests) await send(requests, sectionIndex)
        } catch (err) {
          // Asked again before the first reading came back.
          if (err instanceof DOMException && err.name === "AbortError") return
          toast.error(describeFailure(err, sectionIndex === undefined ? t`Rebuilding the pages failed.` : t`Rebuilding the section failed.`))
        }
      })()
    },
    [rebuilding, disabledReason, sim, prepareRebuild, send, describeFailure, t],
  )

  return { rebuild, send, rebuilding, rebuildingSections: sectionOf, canRebuild: !disabledReason, disabledReason }
}
