import { useCallback, useMemo, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { api, type PageSummarySection } from "@/api/client"
import { useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { usePage } from "@/hooks/use-pages"
import { invalidateStoryboardDependents } from "@/hooks/use-page-mutations"
import type { PageRebuild } from "@/components/app/screens/pipeline/runs/usePageRebuild"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { useCanvasEditing } from "../editing/CanvasEditing"
import { hasCustomActivity, isCustomActivity } from "../editing/sectioningDraft"
import { useAiFailure } from "./useAiFailure"

export type SectionWork = "merge" | "duplicate" | "delete"

/** What the section can join: the one before or after it, or at the edge of its page the nearest one of the page beside it. */
export interface MergeTarget {
  direction: "prev" | "next"
  /** Set when the other section is on the page beside this one. */
  page?: PipelinePage
  section: PageSummarySection
  /** Why it can't be joined now, though this page is free. */
  blocked?: string
}

export interface SectionQuestion {
  title: string
  body: string
  /** What the person may not expect, one line each. */
  warnings?: string[]
  confirm: string
  danger?: boolean
  onConfirm: () => void
}

export function mergeTargetsOf(pages: readonly PipelinePage[], page: PipelinePage | null, current: PageSummarySection | null): MergeTarget[] {
  if (!page || !current) return []
  const at = page.sections.findIndex((section) => section.sectionIndex === current.sectionIndex)
  const pageAt = pages.findIndex((candidate) => candidate.pageId === page.pageId)
  if (at < 0) return []
  return (["prev", "next"] as const).flatMap((direction) => {
    const step = direction === "prev" ? -1 : 1
    const beside = page.sections[at + step]
    if (beside) return [{ direction, section: beside }]
    const other = pageAt < 0 ? undefined : pages[pageAt + step]
    const section = other?.sections.at(direction === "prev" ? -1 : 0)
    return other && section ? [{ direction, page: other, section }] : []
  })
}

/**
 * Merge, duplicate and delete for the current section, as develop's section menu: each writes at once as a new version,
 * against the version on screen, and a merge then builds what it touched again.
 */
export function useSectionActions({
  label,
  page,
  pages,
  current,
  blocked,
  rebuild,
  onStart,
  onError,
  onDuplicated,
}: {
  label: string
  page: PipelinePage | null
  pages: PipelinePage[]
  current: PageSummarySection | null
  blocked: string | null
  rebuild: PageRebuild
  /** The news of the work before this one goes. */
  onStart: () => void
  onError: (message: string) => void
  onDuplicated: () => void
}) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const { holdForRestore, focusSection, keptPages } = useCanvasEditing()
  const describeFailure = useAiFailure()
  const canRender = useBookStructuredTextAvailability(label)
  const pageId = page?.pageId ?? ""
  const baseVersion = usePage(label, pageId).data?.versions.sectioning ?? 0
  const [work, setWork] = useState<SectionWork | null>(null)
  const [asking, setAsking] = useState<(SectionQuestion & { pageId: string }) | null>(null)
  const shown = useRef(pageId)
  shown.current = pageId
  const mergeTargets = useMemo(
    () =>
      mergeTargetsOf(pages, page, current).map((target) => {
        // The merge writes a new version of the other page too: what it keeps could then never be saved.
        const kept = keptPages.find((each) => each.pageId === target.page?.pageId)?.pageNumber
        return kept === undefined ? target : { ...target, blocked: t`Page ${kept} has changes that couldn't be saved. Open it to save or discard them first.` }
      }),
    [pages, page, current, keptPages, t],
  )

  /** `act` writes and says which section to stand on. The page can't be edited until it is read again. */
  const run = useCallback(
    async (kind: SectionWork, fallback: string, act: () => Promise<number>, after?: (sectionIndex: number) => void) => {
      if (work || blocked || !holdForRestore(true)) return
      onStart()
      setWork(kind)
      try {
        const next = await act()
        await queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
        void queryClient.invalidateQueries({ queryKey: ["editable-activities", label] })
        invalidateStoryboardDependents(queryClient, label)
        if (shown.current === pageId) focusSection(next)
        after?.(next)
      } catch (error) {
        // Changed somewhere else meanwhile: the page is read again, so the next try is made on what is there.
        void queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
        onError(describeFailure(error, fallback))
      } finally {
        holdForRestore(false)
        setWork(null)
      }
    },
    [work, blocked, holdForRestore, queryClient, label, pageId, focusSection, onStart, onError, describeFailure],
  )

  const merge = useCallback(
    (sectionIndex: number, target: MergeTarget) => {
      const other = target.page
      if (!other)
        return run(
          "merge",
          t`Merge failed`,
          async () => (await api.mergeSection(label, pageId, sectionIndex, target.direction, canRender, baseVersion)).mergedSectionIndex,
          (merged) => canRender && page?.hasRendering && rebuild.rebuild([pageId], undefined, merged),
        )
      return run(
        "merge",
        t`Merge failed`,
        async () => {
          await api.mergeSectionCrossPage(label, pageId, sectionIndex, target.direction, baseVersion)
          return Math.max(0, sectionIndex - 1)
        },
        () => canRender && rebuild.rebuild([page, other].flatMap((each) => (each?.hasRendering ? [each.pageId] : []))),
      )
    },
    [run, label, pageId, canRender, baseVersion, page, rebuild, t],
  )

  const askMerge = useCallback(
    (target: MergeTarget) => {
      if (!page || !current) return
      const number = current.sectionIndex + 1
      const otherNumber = target.section.sectionIndex + 1
      const otherPage = target.page?.pageNumber
      const custom = target.page ? hasCustomActivity(page) || hasCustomActivity(target.page) : isCustomActivity(current.sectionType) || isCustomActivity(target.section.sectionType)
      // Joined, the content follows the section it joins (the upper one on a page, the other page's across pages).
      const upper = target.direction === "next" ? current : target.section
      const kept = target.page ? target.section : upper
      const moved = kept === current ? target.section : current
      const keptNumber = kept.sectionIndex + 1
      const movedNumber = moved.sectionIndex + 1
      const pageNumber = page.pageNumber
      let place: string | undefined
      if (kept.isPruned && !moved.isPruned)
        place = target.page
          ? t`That section of page ${otherPage} is left out of the book, so this section's content leaves the book too.`
          : t`Section ${keptNumber} is left out of the book, so the content of section ${movedNumber} leaves the book too.`
      else if (moved.isPruned && !kept.isPruned)
        place = target.page
          ? t`This section is left out of the book. On page ${otherPage}, its content goes back in.`
          : t`Section ${movedNumber} is left out of the book. In section ${keptNumber}, its content goes back in.`
      const emptied = !!target.page && !current.isPruned && page.sections.every((section) => section === current || section.sectionIndex === current.sectionIndex || section.isPruned)
      const activity = current.isActivity ? number : !target.page && target.section.isActivity ? otherNumber : null
      setAsking({
        pageId: page.pageId,
        title: !target.page
          ? t`Merge section ${number} with section ${otherNumber}?`
          : target.direction === "prev"
            ? t`Merge section ${number} with the last section of page ${otherPage}?`
            : t`Merge section ${number} with the first section of page ${otherPage}?`,
        body: target.page
          ? canRender
            ? t`They become one section, and both pages are rebuilt. This action cannot be undone.`
            : t`They become one section, and both pages lose their layout. Without an AI provider, run Storyboard again to build them. This action cannot be undone.`
          : canRender
            ? t`They become one section, and the page is rebuilt with it. This action cannot be undone.`
            : t`They become one section. Without an AI provider, run Storyboard again to lay it out as one. This action cannot be undone.`,
        warnings: [
          place,
          emptied ? t`Page ${pageNumber} has nothing else in the book, so it makes no page after this.` : undefined,
          custom
            ? t`A custom activity would lose its script, and stop checking answers. To keep it, change it in HTML source instead.`
            : activity !== null
              ? t`Section ${activity} is an activity. Its layout and answers may change.`
              : target.page && target.section.isActivity
                ? t`The section on page ${otherPage} is an activity. Its layout and answers may change.`
                : undefined,
        ].filter((line) => line !== undefined),
        confirm: t`Merge sections`,
        onConfirm: () => void merge(current.sectionIndex, target),
      })
    },
    [page, current, canRender, merge, t],
  )

  const askDelete = useCallback(() => {
    if (!page || !current) return
    const { sectionIndex } = current
    const number = sectionIndex + 1
    setAsking({
      pageId: page.pageId,
      title: t`Delete section ${number}?`,
      body: t`This action cannot be undone. To keep it but leave it out of the book, hide it with the eye button.`,
      confirm: t`Delete`,
      danger: true,
      onConfirm: () =>
        void run("delete", t`Delete failed`, async () => {
          const { remainingSections } = await api.deleteSection(label, page.pageId, sectionIndex, baseVersion)
          return Math.max(0, Math.min(sectionIndex, remainingSections - 1))
        }),
    })
  }, [page, current, run, label, baseVersion, t])

  const duplicate = useCallback(() => {
    if (!current) return
    void run("duplicate", t`Duplicate failed`, async () => (await api.cloneSection(label, pageId, current.sectionIndex, baseVersion)).clonedSectionIndex, onDuplicated)
  }, [current, run, label, pageId, baseVersion, onDuplicated, t])

  const cancel = useCallback(() => setAsking(null), [])
  const shownQuestion = asking?.pageId === pageId ? asking : null
  // One value, so the tools' readers draw again only when something changed.
  return useMemo(
    () => ({ work, mergeTargets, askMerge, askDelete, duplicate, asking: shownQuestion, cancel }),
    [work, mergeTargets, askMerge, askDelete, duplicate, shownQuestion, cancel],
  )
}
