import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { Copy, Merge, Scissors, Trash2 } from "lucide-react"
import type { PageDetail } from "@/api/client"
import type { PageSectioningSection } from "@adt/types"
import { useActiveConfig } from "@/hooks/use-debug"
import { useBookRun } from "@/hooks/use-book-run"
import { useEditableActivities } from "@/hooks/use-editable-activities"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { useSectioningEdits, type JoinAt, type SectioningEdits } from "../useSectioningEdits"
import type { CheckNav } from "../../shared/page-view/checkNav"
import { blocksOf, countsOf, likelySeam, makesPage, suggestedFix, type PartBlock, type SuggestedFix } from "./partModel"
import { moveBetweenSections } from "@/components/pipeline/stages/sectioning/move-between-sections"
import { consequencesOf } from "./saveModel"
import { usePartWords } from "./partWords"
import { answerKey, type PartCheckKind } from "./checkStore"
import { firingChecks, isAnswered, type PartChecksApi } from "./usePartChecks"

/** One part as the page views show it. */
export interface Part {
  index: number
  section: PageSectioningSection
  blocks: PartBlock[]
  lines: number
  pictures: number
  pictureIds: string[]
  first: string
  /** "Storyboard page n" (its place among the parts in the book); null when left out. */
  bookPage: number | null
  /** The guessed place to split it (design §4), or null. */
  seam: number | null
}

export interface PageQuestion {
  kind: PartCheckKind
  /** open: waits for an answer; kept: "it is right as it is"; fixed: an edit answered it. */
  state: "open" | "kept" | "fixed"
}

/** What the check bar says for a moment after a change, with Undo (design §1.4: 10 s). */
export interface RecentChange {
  at: number
  words: string
  undo: (() => void) | null
  /** saved: a change the book has now · fix: the one-step split that put a half in the book · decision: an answer
   * that changes nothing in the book ("Keep it out"). */
  kind: "saved" | "fix" | "decision"
  /** The page's question this change answered: its card shows the result and the one Undo (NF04). */
  answers?: PartCheckKind
}

const RECENT_MS = 10_000

/**
 * Everything the three page views share (design §3): the parts with their words and counts, the page's questions and
 * their answers, the fix actions (auto-saved, with Undo) and what locks them.
 */
export function usePartsPage({
  label,
  pageId,
  page,
  summary,
  pages,
  nav,
  checks,
}: {
  label: string
  pageId: string
  page: PageDetail
  summary: PipelinePage
  pages: readonly PipelinePage[]
  nav: CheckNav
  checks: PartChecksApi
}) {
  const { t } = useLingui()
  const words = usePartWords()
  const { stageState } = useBookRun()
  // What a save costs later stages (SF01): the Storyboard when it has been built, and every image description.
  const descriptions = useMemo(() => pages.reduce((sum, other) => sum + (other.captionCount ?? 0), 0), [pages])
  const storyboardBuilt = stageState("storyboard") === "done"
  const consequences = useMemo(() => consequencesOf(storyboardBuilt, descriptions), [storyboardBuilt, descriptions])
  const edits = useSectioningEdits(label, pageId, page, { autoSave: true, consequences })
  const { data: configData } = useActiveConfig(label)
  const activities = useEditableActivities(label, pageId)
  const merged = configData?.merged
  const prunedKinds = useMemo(() => new Set((merged?.pruned_section_types as string[] | undefined) ?? []), [merged])
  const disabledKinds = useMemo(() => new Set((merged?.disabled_section_types as string[] | undefined) ?? []), [merged])
  const textRoles = merged?.role_types as Record<string, string> | undefined
  const containerStructures = merged?.structure_types as Record<string, string> | undefined

  // ── Parts ──
  // While the save question is open, the page keeps what the book has: nothing claims the change before the user says
  // yes (NF01). The question names the change instead.
  // That includes the moment between the click and the question (a costly change that is not saving yet).
  const asking = !!edits.pendingOp?.discardOnCancel || (!!consequences && edits.dirty && !edits.saving && !edits.saveError && !edits.drafts)
  const sections = asking ? edits.savedSections : edits.mergedSections
  const bookOrder = useMemo(() => {
    // Parts in the book before this page, from the page list; this page's own from the live edits.
    let before = 0
    for (const other of pages) {
      if (other.pageId === pageId) break
      before += other.sections.filter((section) => !section.isPruned).length
    }
    return before
  }, [pages, pageId])
  const parts = useMemo<Part[]>(() => {
    let inBook = bookOrder
    return sections.map((section, index) => {
      const counts = countsOf(section)
      return {
        index,
        section,
        blocks: blocksOf(section),
        lines: counts.lines,
        pictures: counts.pictures,
        pictureIds: counts.pictureIds,
        first: counts.first,
        bookPage: makesPage(section) ? ++inBook : null,
        seam: likelySeam(section),
      }
    })
  }, [sections, bookOrder])

  // ── Locks (design §1.4): nothing structural while a run works on the book or a change is saving. ──
  const storyboardRunning = stageState("storyboard") === "running" || stageState("storyboard") === "queued"
  const sectioningRunning = stageState("sectioning") === "running" || stageState("sectioning") === "queued"
  const lock = storyboardRunning
    ? t`The Storyboard is being built. You can change parts once it finishes.`
    : sectioningRunning
      ? t`Sectioning is running. You can change parts once it finishes.`
      : edits.structuralBusy
        ? t`Please wait for the current change to finish.`
        : null
  // Split / join undo by moving the page back a version. Editable activities are keyed by part number and are not
  // versioned with the page, so on a page that has them split and join keep today's confirmation.
  const hasEditableActivities = Object.keys(activities.data?.activities ?? {}).length > 0
  const undoable = !hasEditableActivities

  // ── Recent change (check bar, 10 s) ──
  const [recent, setRecent] = useState<RecentChange | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!recent) return
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, recent.at + RECENT_MS - Date.now()) + 20)
    return () => clearTimeout(timer)
  }, [recent])
  const recentLive = recent && now < recent.at + RECENT_MS ? recent : null
  const pendingWords = useRef<{ words: string; answers?: PartCheckKind } | null>(null)
  // A field change shows once it is saved, with its Undo.
  const lastChange = edits.lastChange
  const lastChangeAt = lastChange?.at ?? null
  const [seenChangeAt, setSeenChangeAt] = useState<number | null>(null)
  if (lastChangeAt !== seenChangeAt) {
    setSeenChangeAt(lastChangeAt)
    if (lastChange && pendingWords.current) {
      const said = pendingWords.current.words
      setRecent({ at: lastChange.at, words: said, undo: () => lastChange.undo(t`Undo “${said}”?`), kind: "saved", answers: pendingWords.current.answers })
      setNow(Date.now())
      pendingWords.current = null
    }
  }
  // The one-step fix names its result in the check bar ("Split, and the title page is in the book").
  const structuralWords = useRef<{ words: string; answers?: PartCheckKind } | null>(null)
  const lastStructural = edits.lastStructural
  const structuralAt = lastStructural?.at ?? null
  const [seenStructuralAt, setSeenStructuralAt] = useState<number | null>(null)
  if (structuralAt !== seenStructuralAt) {
    setSeenStructuralAt(structuralAt)
    if (lastStructural) {
      const fixWords = structuralWords.current
      structuralWords.current = null
      setRecent({
        at: lastStructural.at,
        words: fixWords?.words ?? (lastStructural.kind === "split" ? t`Split in two` : t`Joined into one part`),
        undo: lastStructural.undo,
        kind: fixWords ? "fix" : "saved",
        answers: fixWords?.answers,
      })
      setNow(Date.now())
    }
  }

  // ── Actions ──
  // Each change names itself: in the check bar once saved ("Put in the book"), and in the save question before
  // ("Put pages 4–5 in the book?", NF05).
  const pageInText = words.pageInText(summary)
  const change = useCallback(
    (next: PageSectioningSection | PageSectioningSection[], said: string, question: string, answers?: PartCheckKind) => {
      pendingWords.current = { words: said, answers }
      edits.changeSection(next, { now: true, question })
    },
    [edits],
  )
  const setKind = useCallback(
    (index: number, kind: string) => {
      const section = sections[index]
      if (!section || section.sectionType === kind) return
      const name = words.kind(kind)
      change(
        { ...section, sectionType: kind },
        t`Kind changed to ${name}`,
        sections.length > 1 ? t`Change part ${index + 1} to ${name}?` : t`Change the kind to ${name}?`,
        section.sectionType === "other" ? "other" : undefined,
      )
    },
    [sections, change, words, t],
  )
  const toggleOut = useCallback(
    (index: number) => {
      const section = sections[index]
      if (!section || lock) return
      const allOut = sections.every((other) => other.isPruned)
      const question = section.isPruned
        ? sections.length > 1
          ? t`Put part ${index + 1} back in the book?`
          : t`Put ${pageInText} in the book?`
        : sections.length > 1
          ? t`Leave part ${index + 1} out of the book?`
          : t`Leave ${pageInText} out of the book?`
      change({ ...section, isPruned: !section.isPruned }, section.isPruned ? t`Put back in the book` : t`Left out of the book`, question, section.isPruned && allOut ? "out" : undefined)
    },
    [sections, change, lock, pageInText, t],
  )
  /** Moves a block to another part of this page, beside the part it left: a later part gets it first, an earlier one last. */
  const moveBlock = useCallback(
    (from: number, nodeId: string, to: number) => {
      const source = sections[from]
      const target = sections[to]
      if (!source || !target || lock) return
      const moved = moveBetweenSections(sections, { sectionId: source.sectionId, nodeId }, target.sectionId, { parentNodeId: null, index: to > from ? 0 : target.nodes.length })
      if (moved === sections) return
      change(
        moved.filter((section, index) => section !== sections[index]),
        t`Moved to part ${to + 1}`,
        t`Move this block to part ${to + 1}?`,
      )
    },
    [sections, change, lock, t],
  )
  const putAllIn = useCallback(() => {
    if (lock) return
    change(
      sections.filter((section) => section.isPruned).map((section) => ({ ...section, isPruned: false })),
      t`Put in the book`,
      t`Put ${pageInText} in the book?`,
      "out",
    )
  }, [sections, change, lock, pageInText, t])
  // Words of the questions the page view asks before an operation (stage words, never "section" or "merge").
  const ask = useCallback(
    (title: string, description: string | undefined, confirmLabel: string, icon: typeof Merge, run: () => void, danger = false, join?: JoinAt) =>
      edits.requestOp({ title, description, confirmLabel, icon, colorClass: danger ? "bg-destructive hover:bg-destructive/90" : "bg-sky-600 hover:bg-sky-700", run, costly: !!consequences, noUndo: true, join }),
    [edits, consequences],
  )
  const noUndoHere = t`This page has activities you edited, so Undo is not offered for this change.`
  const split = useCallback(
    (index: number, beforeNodeIndex: number) => {
      if (lock) return
      structuralWords.current = null
      if (undoable) edits.splitNow(index, { beforeNodeIndex }, undefined, sections.length > 1 ? { title: t`Split part ${index + 1} in two?`, confirmLabel: t`Split` } : undefined)
      else ask(t`Split this part?`, noUndoHere, t`Split`, Scissors, () => edits.splitSection(index, { beforeNodeIndex }))
    },
    [edits, undoable, lock, ask, noUndoHere, sections.length, t],
  )
  // The next / previous PDF page, named in the cross-page join question (NF05).
  const neighbourText = useCallback(
    (direction: "prev" | "next") => {
      const at = pages.findIndex((other) => other.pageId === pageId)
      const other = pages[direction === "prev" ? at - 1 : at + 1]
      return other ? words.pageInText(other) : null
    },
    [pages, pageId, words],
  )
  const join = useCallback(
    (index: number, direction: "prev" | "next") => {
      if (lock) return
      const other = direction === "prev" ? index - 1 : index + 1
      if (other >= 0 && other < sections.length) {
        structuralWords.current = null
        if (undoable) edits.joinNow(index, direction, { title: t`Join part ${Math.min(index, other) + 1} and part ${Math.max(index, other) + 1}?`, confirmLabel: t`Join` })
        else ask(t`Join these two parts?`, noUndoHere, t`Join`, Merge, () => edits.mergeSection(index, direction), false, { sectionIndex: index, direction })
        return
      }
      // Across pages: two pages change, and a restore covers one, so it asks (design gap 5).
      const neighbour = neighbourText(direction)
      ask(
        neighbour ? t`Join with ${neighbour}?` : direction === "prev" ? t`Join with the page before?` : t`Join with the next page?`,
        neighbour
          ? direction === "prev"
            ? t`This part joins the last part of ${neighbour}. Two pages change, so Undo is not offered; you can split it again afterwards.`
            : t`The first part of ${neighbour} joins this part. Two pages change, so Undo is not offered; you can split it again afterwards.`
          : direction === "prev"
            ? t`This part joins the last part of the page before. Two pages change, so Undo is not offered; you can split it again afterwards.`
            : t`The first part of the next page joins this part. Two pages change, so Undo is not offered; you can split it again afterwards.`,
        t`Join`,
        Merge,
        () => edits.mergeSectionCrossPage(index, direction),
        false,
        { sectionIndex: index, direction, crossPage: true },
      )
    },
    [edits, sections.length, undoable, lock, ask, noUndoHere, neighbourText, t],
  )
  const duplicate = useCallback(
    (index: number) => ask(t`Duplicate this part?`, t`A copy is added right after it. You can delete the copy from its … menu.`, t`Duplicate`, Copy, () => edits.cloneSection(index)),
    [ask, edits, t],
  )
  const remove = useCallback(
    (index: number) =>
      ask(t`Delete this part for good?`, t`Its text and pictures leave the project. To keep it out of the book but in your project, use Leave out.`, t`Delete`, Trash2, () => edits.deleteSection(index), true),
    [ask, edits, t],
  )
  // ── The one-step fix (SF04–SF06): split at the likely seam, put the title page (or picture) half in the book with a
  // reading kind; one Undo. Only where split can be undone.
  const fix = useMemo<SuggestedFix | null>(
    () => (undoable ? suggestedFix(parts, (kind) => prunedKinds.has(kind) || disabledKinds.has(kind)) : null),
    [undoable, parts, prunedKinds, disabledKinds],
  )
  const fixWords = fix ? words.half(fix.half) : null
  const splitIntoBook = useCallback(() => {
    if (!fix || !fixWords || lock) return
    structuralWords.current = { words: t`Split, and ${fixWords} is in the book`, answers: "out" }
    edits.splitNow(fix.partIndex, { beforeNodeIndex: fix.before }, { sectionType: fix.kind, isPruned: false }, { title: t`Split and put ${fixWords} in the book?`, confirmLabel: t`Split and put in` })
  }, [fix, fixWords, lock, edits, t])

  // ── Questions (design §1.3) ──
  const live = useMemo(
    () =>
      firingChecks(
        {
          pageId,
          sectionCount: sections.length,
          prunedSections: sections.flatMap((section, index) => (section.isPruned ? [index] : [])),
          sections: sections.map((section, index) => ({ sectionId: section.sectionId, sectionIndex: index, sectionType: section.sectionType, isPruned: section.isPruned, isActivity: false, textPreview: "" })),
          sectioningVersion: summary.sectioningVersion,
        },
        { busy: false, failed: !!nav.failed },
      ),
    [pageId, sections, summary.sectioningVersion, nav.failed],
  )
  // The questions shown on this page are frozen when it opens (fired, or answered before), so a fix turns its card
  // green in place instead of removing it.
  const [asked] = useState<PartCheckKind[]>(() => {
    const answered = (["failed", "none", "out", "other"] as PartCheckKind[]).filter((kind) => checks.answers[answerKey(pageId, kind)])
    return [...new Set([...live, ...answered])]
  })
  const firing = useMemo(() => new Set(live), [live])
  const version = summary.sectioningVersion
  const questions = useMemo<PageQuestion[]>(
    () =>
      asked
        .filter((kind) => kind !== "failed" || firing.has(kind))
        .map((kind) => {
          const answer = checks.answers[answerKey(pageId, kind)]
          if (!firing.has(kind)) return { kind, state: "fixed" as const }
          return { kind, state: isAnswered(kind, answer, version) ? ("kept" as const) : ("open" as const) }
        }),
    [asked, firing, checks.answers, pageId, version],
  )
  // An edit that answered a question is remembered ("fixed"); undoing the edit opens it again.
  const { setAnswer, restamp } = checks
  useEffect(() => {
    for (const kind of asked) {
      const answer = checks.answers[answerKey(pageId, kind)]
      if (!firing.has(kind) && !answer && kind !== "failed") setAnswer(pageId, kind, { a: "fixed", v: version })
      if (firing.has(kind) && answer?.a === "fixed") setAnswer(pageId, kind, null)
    }
  }, [asked, firing, checks.answers, pageId, version, setAnswer])
  // The user's own saves make a new version: keep this page's answers valid through them.
  const seenVersion = useRef(version)
  useEffect(() => {
    if (seenVersion.current !== version) restamp(pageId, seenVersion.current, version)
    seenVersion.current = version
  }, [version, pageId, restamp])

  const reopen = useCallback((kind: PartCheckKind) => setAnswer(pageId, kind, null), [setAnswer, pageId])
  // "Keep it out" changes nothing in the book; it is still the last thing done here, so Z and the bar's Undo take it
  // back like any change (SF03).
  const lastDecision = useRef<PartCheckKind | null>(null)
  const keepAsIs = useCallback(
    (kind: PartCheckKind) => {
      setAnswer(pageId, kind, { a: "kept", v: version })
      lastDecision.current = kind
      setRecent({ at: Date.now(), words: kind === "out" ? t`Kept out of the book` : t`Left as it is`, undo: () => reopen(kind), kind: "decision", answers: kind })
      setNow(Date.now())
    },
    [setAnswer, pageId, version, reopen, t],
  )
  // The bar's change goes the moment it is taken back (SF03): a "Keep it out" whose question is open again, or any
  // change whose Undo was used, never stays on screen until its 10 s run out.
  const recentShown = useMemo<RecentChange | null>(() => {
    if (!recentLive) return null
    if (recentLive.kind === "decision" && questions.find((question) => question.kind === recentLive.answers)?.state !== "kept") return null
    const undo = recentLive.undo
    return undo
      ? {
          ...recentLive,
          undo: () => {
            setRecent(null)
            undo()
          },
        }
      : recentLive
  }, [recentLive, questions])
  // One Undo per decision (NF04): when the change answered a question on this page, its card has the Undo.
  const recentOnCard = !!recentShown?.answers && questions.some((question) => question.kind === recentShown.answers && question.state !== "open")
  const drafts = edits.drafts
  const undoLast = useCallback(() => {
    if (drafts) return drafts.undo()
    if (recentShown?.undo) return recentShown.undo()
    const kind = lastDecision.current
    if (kind && checks.answers[answerKey(pageId, kind)]?.a === "kept") {
      lastDecision.current = null
      reopen(kind)
    }
  }, [drafts, recentShown, checks.answers, pageId, reopen])
  const open = questions.filter((question) => question.state === "open").length

  return {
    edits: edits as SectioningEdits,
    parts,
    prunedKinds,
    disabledKinds,
    textRoles,
    containerStructures,
    lock,
    undoable,
    recent: recentShown,
    recentOnCard,
    questions,
    openQuestions: open,
    checked: questions.length > 0 && open === 0,
    // Waiting for the user (the question is open, or changes wait for Apply) is not "saving"; nor is the moment
    // before a costly change's question opens, so its button keeps the focus (NF02).
    saving: edits.saving || (edits.dirty && !edits.saveError && !edits.pendingOp && !edits.drafts && !consequences),
    changed: !!lastChange || !!lastStructural || (edits.dirty && !asking),
    consequences,
    fix,
    actions: { setKind, toggleOut, moveBlock, putAllIn, split, join, duplicate, remove, splitIntoBook, undoLast, keepAsIs, reopen },
  }
}

export type PartsPage = ReturnType<typeof usePartsPage>
