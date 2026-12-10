import { useEffect, useRef, useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { Check, Eye, Loader2, Pencil, RotateCcw, Scissors, Shapes, TriangleAlert, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { DecisionCard } from "../../../shared/page-view/DecisionCard"
import { Kbd, MoreMenu, type MoreMenuItem } from "../../../shared/page-view/DecideParts"
import type { PageQuestion, PartsPage } from "../usePartsPage"
import { usePartWords } from "../partWords"
import { focusWhenReady } from "../focusWhenReady"

/** The shared `…` menu, closing once an item is picked. */
export function PartMoreMenu(props: { items: MoreMenuItem[]; label: string; size?: "sm" | "md"; width?: string; trigger?: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return <MoreMenu {...props} open={open} onOpenChange={setOpen} />
}

export const SECTION_LABEL = "text-[10.5px] font-semibold tracking-[0.08em] text-muted-foreground uppercase"

export interface DecisionHandlers {
  /** "Split first…": show the likely seam (A focuses it, B draws it, C offers the tile). */
  onSplitFirst?: () => void
  onPickKind: (partIndex: number) => void
  onEdit: (partIndex: number) => void
  /** Run Sectioning again (no parts / did not finish). */
  retry: { run: () => void; canRun: boolean } | null
}

/** "To check on this page · 0 of 1 decided" over the decision cards. */
export function QuestionsHead({ data, short = false }: { data: PartsPage; short?: boolean }) {
  const { t } = useLingui()
  const decided = data.questions.length - data.openQuestions
  return (
    <header className="flex h-7 items-center gap-2">
      <h3 className={cn(SECTION_LABEL, "min-w-0 flex-1 truncate")}>{data.openQuestions === 0 ? (short ? t`Checked` : t`Checked on this page`) : short ? t`To check` : t`To check on this page`}</h3>
      <span key={decided} className="shrink-0 text-[11.5px] text-muted-foreground tabular-nums motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200">
        {t`${decided} of ${data.questions.length} decided`}
      </span>
    </header>
  )
}

/**
 * One question on the page (design §1.3), in the shared decision card: amber while it waits, green once answered.
 * Two answers, and "it is right as it is" is always one of them; both save at once, the decided line has Undo.
 */
export function PartDecision({
  question,
  data,
  handlers,
  stack = false,
  keys = true,
  menu = true,
  className,
}: {
  question: PageQuestion
  data: PartsPage
  handlers: DecisionHandlers
  /** Narrow column (On the page): the buttons one under the other. */
  stack?: boolean
  keys?: boolean
  /** The `…` menu (Split first, Change kind, Edit); off where the column is too narrow for three buttons. */
  menu?: boolean
  className?: string
}) {
  const { t } = useLingui()
  const words = usePartWords()
  const parts = data.parts
  const only = parts.length === 1 ? parts[0] : null
  const otherPart = parts.find((part) => part.section.sectionType === "other" && !part.section.isPruned) ?? parts.find((part) => part.section.sectionType === "other")
  const busy = data.saving || data.edits.structuralBusy
  const decided = question.state !== "open"

  let title: string
  let reason: React.ReactNode
  if (question.kind === "out") {
    title = t`This page is not in the book`
    const kind = only ? words.kind(only.section.sectionType) : ""
    reason = only ? (
      data.prunedKinds.has(only.section.sectionType) ? (
        <Trans>
          Its only part is <b className="font-semibold text-foreground">{kind}</b>. Parts of that kind are left out unless you put them back.
        </Trans>
      ) : (
        <Trans>
          Its only part, <b className="font-semibold text-foreground">{kind}</b>, was left out.
        </Trans>
      )
    )
      : t`${plural(parts.length, { one: "Its # part is left out.", other: "All # parts are left out." })}`
  } else if (question.kind === "none") {
    title = t`Nothing was found on this page`
    reason = t`Sectioning found no text or pictures to use.`
  } else if (question.kind === "failed") {
    title = t`This page did not finish`
    reason = t`The last run could not finish this page. Try again to read it once more.`
  } else {
    title = t`The AI was not sure what this is`
    reason = otherPart ? t`It could not match part ${otherPart.index + 1} to a kind.` : t`It could not match a part to a kind.`
  }

  const decidedWords =
    question.state === "kept"
      ? question.kind === "out"
        ? t`Kept out by you`
        : t`Left as it is by you`
      : question.kind === "out"
        ? data.recent?.kind === "fix"
          ? t`Split and put in the book by you`
          : t`Put in the book by you`
        : question.kind === "other"
          ? t`Kind picked by you`
          : t`Fixed by you`
  const decidedSub =
    question.state === "kept"
      ? question.kind === "out"
        ? t`It stays out of the book.`
        : t`Nothing changes.`
      : question.kind === "out"
        ? data.recent?.kind === "fix"
          ? t`The rest of the page stays out.`
          : t`The page is in the book now.`
        : null
  // The one Undo of this decision (NF04): the bar names the change, the card takes it back.
  const undo = question.state === "kept" ? () => data.actions.reopen(question.kind) : data.recent?.answers === question.kind ? data.recent.undo : null
  // The answer's button goes when the card turns green (and comes back with Undo): the focus moves to the card's new
  // control instead of falling to the page (NF02), but only when it was lost, so it never jumps away from the user.
  const card = useRef<HTMLElement>(null)
  const wasDecided = useRef(decided)
  useEffect(() => {
    if (wasDecided.current === decided) return
    wasDecided.current = decided
    const pick = () => card.current?.querySelector<HTMLElement>(decided ? "[data-decide='undo']" : "[data-decide]:not(:disabled)") ?? null
    const active = document.activeElement
    // The focus was in this card (its answer button, about to go): it follows to the new control.
    if (active && card.current?.contains(active) && active !== document.body) {
      const frame = requestAnimationFrame(() => pick()?.focus())
      return () => cancelAnimationFrame(frame)
    }
    return focusWhenReady(pick)
  }, [decided])

  const more: MoreMenuItem[] =
    question.kind === "out" || question.kind === "other"
      ? [
          ...(handlers.onSplitFirst ? [{ label: t`Split first…`, icon: <Scissors className="size-3.5" aria-hidden />, onClick: handlers.onSplitFirst, disabled: !!data.lock }] : []),
          { label: t`Change kind…`, icon: <Shapes className="size-3.5" aria-hidden />, onClick: () => handlers.onPickKind(otherPart?.index ?? 0) },
          { label: t`Edit text and roles`, icon: <Pencil className="size-3.5" aria-hidden />, onClick: () => handlers.onEdit(otherPart?.index ?? 0) },
        ]
      : []

  // "Not in the book" with a likely split (SF04–SF06): three answers, the split first, each one undoable step.
  const fix = question.kind === "out" ? data.fix : null
  const fixButton = fix ? (
    <Button variant="stage" size="compact" onClick={data.actions.splitIntoBook} disabled={busy || !!data.lock} title={data.lock ?? t`Splits the page and puts ${words.half(fix.half)} in the book as ${words.kind(fix.kind)}. The rest stays out.`} className={cn("w-full min-w-0", stack && "h-auto min-h-8 py-1.5")} data-decide="split-in">
      {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Scissors aria-hidden />}
      <span className={cn("min-w-0 flex-1 text-left", stack ? "line-clamp-2 leading-4 whitespace-normal" : "truncate")}>{t`Split and put ${words.half(fix.half)} in the book`}</span>
      {keys && <Kbd onPrimary>K</Kbd>}
    </Button>
  ) : null

  const primary = (() => {
    if (question.kind === "out")
      return fix ? (
        <Button variant="quiet" size="compact" onClick={data.actions.putAllIn} disabled={busy || !!data.lock} title={data.lock ?? t`Every part of this page goes into the book.`} className={cn(!stack && "min-w-0 flex-auto")} data-decide="put-in">
          <span className="truncate">{t`Put the whole page in`}</span>
        </Button>
      ) : (
        <Button variant="stage" size="compact" onClick={data.actions.putAllIn} disabled={busy || !!data.lock} title={data.lock ?? t`Every part of this page goes into the book.`} className={cn(!stack && "min-w-0 flex-1")} data-decide="put-in">
          {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : null}
          <span className="truncate">{t`Put it in the book`}</span>
          {keys && <Kbd onPrimary>K</Kbd>}
        </Button>
      )
    if (question.kind === "other")
      return (
        <Button variant="stage" size="compact" onClick={() => handlers.onPickKind(otherPart?.index ?? 0)} className={cn(!stack && "min-w-0 flex-1")} data-decide="pick-kind">
          <span className="truncate">{t`Pick a kind`}</span>
          {keys && <Kbd onPrimary>K</Kbd>}
        </Button>
      )
    return (
      <Button variant="stage" size="compact" onClick={handlers.retry?.run} disabled={!handlers.retry?.canRun} className={cn(!stack && "min-w-0 flex-1")} data-decide="retry">
        <RotateCcw aria-hidden />
        <span className="truncate">{question.kind === "failed" ? t`Try again` : t`Run Sectioning again`}</span>
      </Button>
    )
  })()

  return (
    <DecisionCard
      ref={card}
      tone={decided ? "kept" : "open"}
      className={className}
      data-check-card={decided ? "decided" : "open"}
      data-question={question.kind}
      header={
        <>
          <span className={cn("grid size-5 shrink-0 place-items-center rounded-[5px]", decided ? "bg-emerald-600 text-white" : "bg-[#f59e0b] text-white dark:bg-[#fbbf24] dark:text-black")}>
            {decided ? <Check className="size-3" strokeWidth={3} aria-hidden /> : question.kind === "failed" ? <TriangleAlert className="size-3" aria-hidden /> : <Eye className="size-3" aria-hidden strokeWidth={2.4} />}
          </span>
          <b className={cn("min-w-0 text-[13px] leading-[18px] font-semibold", stack ? "line-clamp-2" : "truncate")}>{title}</b>
        </>
      }
      foot={
        decided ? (
          <div className="flex min-h-8 min-w-0 items-center gap-2" role="status">
            <span className="min-w-0 flex-1 leading-4">
              <b className="block truncate text-[12.5px] font-semibold">{decidedWords}</b>
              {decidedSub && <small className="block truncate text-[11.5px] text-muted-foreground">{decidedSub}</small>}
            </span>
            {undo && (
              <Button variant="ghost" size="xs" onClick={undo} disabled={busy} title={question.state === "kept" ? t`Opens the question again` : words.undoRestores} className="text-muted-foreground hover:bg-muted hover:text-foreground" data-decide="undo">
                <Undo2 aria-hidden />
                {t`Undo`}
              </Button>
            )}
          </div>
        ) : (
          <div className={cn("flex min-w-0 gap-2", stack || fixButton ? "flex-col" : "items-center")}>
            {fixButton}
            <div className={cn("flex min-w-0 gap-2", stack ? "flex-col [&>button]:w-full" : "items-center")}>
              {primary}
              {question.kind !== "failed" && (
                <Button variant="quiet" size="compact" onClick={() => data.actions.keepAsIs(question.kind)} className={cn(!stack && (fix ? "min-w-0 flex-auto" : "min-w-0 flex-1"))} data-decide="keep-as-is">
                  <span className="truncate">{question.kind === "out" ? t`Keep it out` : t`Leave it as it is`}</span>
                  {keys && <Kbd>L</Kbd>}
                </Button>
              )}
              {!stack && menu && more.length > 0 && <PartMoreMenu label={t`More for this page`} items={more} width="w-56" />}
            </div>
          </div>
        )
      }
    >
      {!decided && <p className="text-[12.5px] leading-[18px] text-muted-foreground">{reason}</p>}
    </DecisionCard>
  )
}
