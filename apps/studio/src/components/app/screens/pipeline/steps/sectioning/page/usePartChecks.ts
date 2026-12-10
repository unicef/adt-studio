import { useMemo } from "react"
import { useLingui } from "@lingui/react/macro"
import type { PageSummaryItem } from "@/api/client"
import { usePartCheckAnswers, answerKey, type PartCheckAnswer, type PartCheckKind } from "./checkStore"

type CheckPage = Pick<PageSummaryItem, "pageId" | "sectionCount" | "prunedSections" | "sections" | "sectioningVersion">

/** Order of the questions on a page: the one that matters most first. */
const ORDER: PartCheckKind[] = ["failed", "none", "out", "other"]

/**
 * The checks that fire on a page, from the page list alone (design §1.3): not in the book (every part left out), no
 * parts, did not finish, a part of kind "Not sure". "Kind and content disagree" needs picture counts per part, which
 * the page list does not send (gap 2), so it is not asked.
 */
export function firingChecks(page: CheckPage, { busy, failed }: { busy: boolean; failed: boolean }): PartCheckKind[] {
  const kinds = new Set<PartCheckKind>()
  if (failed) kinds.add("failed")
  if (page.sectionCount === 0) {
    if (!busy) kinds.add("none")
  } else if (page.prunedSections.length >= page.sectionCount) kinds.add("out")
  if (page.sections.some((section) => section.sectionType === "other" && !section.isPruned)) kinds.add("other")
  return ORDER.filter((kind) => kinds.has(kind))
}

/** A firing check is answered only by "it is right as it is" on this very version; the failed one never is. */
export function isAnswered(kind: PartCheckKind, answer: PartCheckAnswer | undefined, version: number | null): boolean {
  return kind !== "failed" && !!answer && answer.a === "kept" && answer.v === version
}

/**
 * The book's checks (grid, rail, page view): which pages need a look, which ones are checked, and why. Shared by the
 * grid's "Needs a look" filter and the page view's "To check" scope so the two always agree.
 */
export function usePartChecks({ label, pages, busy, failedPageIds }: { label: string; pages: readonly CheckPage[]; busy: boolean; failedPageIds: ReadonlySet<string> }) {
  const { t } = useLingui()
  const { answers, setAnswer, restamp } = usePartCheckAnswers(label)

  const model = useMemo(() => {
    const open = new Map<string, PartCheckKind[]>()
    const checked = new Set<string>()
    for (const page of pages) {
      const firing = firingChecks(page, { busy, failed: failedPageIds.has(page.pageId) })
      const unanswered = firing.filter((kind) => !isAnswered(kind, answers[answerKey(page.pageId, kind)], page.sectioningVersion))
      if (unanswered.length > 0) open.set(page.pageId, unanswered)
      else if (ORDER.some((kind) => answers[answerKey(page.pageId, kind)])) checked.add(page.pageId)
    }
    return { open, checked, needsLook: new Set(open.keys()) }
  }, [pages, busy, failedPageIds, answers])

  const reasonWords = (kind: PartCheckKind) =>
    kind === "out" ? t`Not in the book` : kind === "none" ? t`No parts found` : kind === "failed" ? t`Did not finish` : t`Kind not sure`

  return {
    needsLook: model.needsLook,
    checkedPages: model.checked,
    answers,
    setAnswer,
    restamp,
    /** The first open question of a page, in words ("Not in the book"), for the grid tag and the rail. */
    reasonOf: (pageId: string) => {
      const kind = model.open.get(pageId)?.[0]
      return kind ? reasonWords(kind) : null
    },
    reasonWords,
  }
}

export type PartChecksApi = ReturnType<typeof usePartChecks>
