import { useEffect, useRef, type ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { ArrowRight, Check, Loader2, MessageCircleQuestion, RotateCcw, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { CheckNav } from "../../../shared/page-view/checkNav"
import { CheckBarShell, type CheckBarTone } from "../../../shared/page-view/CheckBarShell"
import { Kbd } from "../../../shared/page-view/DecideParts"
import type { PartsPage } from "../usePartsPage"
import { usePartWords } from "../partWords"

/**
 * Sectioning's check bar (design §3): the shared 56 px shell at the foot of the side column. Open → "1 part to
 * decide on this page" + Skip; a split / join / kind change → its words with Undo for 10 s, in the same slot; checked → "Next
 * to check"; the last one → "All checked" + Next: Storyboard.
 */
export function PartCheckBar({ data, nav, pageName, short = false, keys = false, extra, className }: { data: PartsPage; nav: CheckNav; pageName: string; short?: boolean; keys?: boolean; extra?: ReactNode; className?: string }) {
  const { t } = useLingui()
  const words = usePartWords()
  const primaryRef = useRef<HTMLButtonElement>(null)
  const wasChecked = useRef(data.checked)
  useEffect(() => {
    if (data.checked && !wasChecked.current) requestAnimationFrame(() => primaryRef.current?.focus({ preventScroll: true }))
    wasChecked.current = data.checked
  }, [data.checked])

  const nextPage = nav.nextToCheck
  const goNext = nextPage ? () => nav.goTo(nextPage.pageId) : null
  const nextName = nextPage ? words.pageInText(nextPage) : ""
  const nextLabel = nextPage ? (short ? t`Next: ${nextName}` : t`Next to check: ${nextName}`) : null
  const arrow = <ArrowRight aria-hidden />
  const inScope = nav.scope === "look"

  let tone: CheckBarTone = "open"
  let state: string
  let title: string
  let sub: string | null = null
  let actions: ReactNode = null

  if (nav.failed) {
    tone = "warn"
    state = "failed"
    title = t`This page did not finish`
    sub = t`Sectioning could not read all of it. Try again to read it once more.`
    actions = nav.failed.canRun ? (
      <Button ref={primaryRef} variant="stage" size="compact" onClick={nav.failed.run}>
        <RotateCcw aria-hidden />
        {t`Try again`}
      </Button>
    ) : null
  } else if (data.edits.pendingOp) {
    // A question is open (what a save costs): nothing saves until it is answered, so nothing spins (SF09).
    state = "waiting"
    title = t`Waiting for you`
    sub = t`Nothing is saved until you answer.`
    actions = <MessageCircleQuestion className="size-4 text-muted-foreground" aria-hidden />
  } else if (data.edits.conflict && !data.edits.saving) {
    // Someone else changed the same parts meanwhile (develop's save conflict): the parts show theirs until one is picked.
    const { resolve } = data.edits.conflict
    tone = "warn"
    state = "conflict"
    title = t`Conflicting changes detected`
    sub = t`Nothing is saved until you answer.`
    actions = (
      <>
        <Button variant="quiet" size="compact" onClick={() => resolve("latest")} title={t`Replace your overlapping changes with the latest saved values.`} data-check-bar="latest">
          {t`Load latest saved values`}
        </Button>
        <Button ref={primaryRef} variant="stage" size="compact" onClick={() => resolve("draft")} title={t`Keep the values you entered where changes overlap.`} data-check-bar="keep">
          {t`Keep my changes`}
        </Button>
      </>
    )
  } else if (data.edits.saveError && !data.edits.saving) {
    // In the bar's own slot, so a failed save never pushes the page down. The parts show the saved state; Try again
    // sends the change once more, Undo lets it go (SF08).
    tone = "warn"
    state = "not-saved"
    title = t`Not saved`
    sub = data.edits.saveError
    actions = (
      <>
        <Button variant="quiet" size="compact" onClick={data.edits.dismissError} title={t`Keep the parts as they are saved`} data-check-bar="forget">
          <Undo2 aria-hidden />
          {t`Undo`}
        </Button>
        {data.edits.canRetry && (
          <Button ref={primaryRef} variant="stage" size="compact" onClick={data.edits.saveNow} data-check-bar="retry">
            <RotateCcw aria-hidden />
            {t`Try again`}
          </Button>
        )}
      </>
    )
  } else if (data.edits.drafts && !data.edits.saving) {
    // Mode "apply" (saveModel.ts): the changes wait here; Apply states the cost once and saves them together.
    const drafts = data.edits.drafts
    state = "drafts"
    title = t`${plural(drafts.count, { one: "# change to apply", other: "# changes to apply" })}`
    sub = data.consequences ? words.consequences(data.consequences).join(" · ") : null
    actions = (
      <>
        <Button variant="quiet" size="compact" onClick={drafts.undo} data-check-bar="undo">
          <Undo2 aria-hidden />
          {t`Undo`}
          {keys && <Kbd>Z</Kbd>}
        </Button>
        <Button variant="stage" size="compact" onClick={drafts.apply} data-check-bar="apply">
          <Check aria-hidden />
          {t`Apply`}
        </Button>
      </>
    )
  } else if (data.recent) {
    state = `recent-${data.recent.at}`
    title = data.recent.words
    // The card that asked has this change's Undo (NF04), so the bar only says what happened.
    const undoHere = !!data.recent.undo && !data.recentOnCard
    sub = data.recent.kind === "decision" ? t`Nothing in the book changed.` : undoHere ? t`Saved. ${words.undoRestores}.` : t`Saved.`
    actions = undoHere && data.recent.undo ? (
      <Button variant="quiet" size="compact" onClick={data.recent.undo} disabled={data.edits.structuralBusy || data.edits.saving} title={data.recent.kind === "decision" ? t`Opens the question again` : words.undoRestores} data-check-bar="undo">
        <Undo2 aria-hidden />
        {t`Undo`}
        {keys && <Kbd>Z</Kbd>}
      </Button>
    ) : null
  } else if (data.edits.structuralBusy || data.saving) {
    state = "saving"
    title = t`Saving…`
    sub = null
    actions = <Loader2 className="size-4 animate-spin text-muted-foreground motion-reduce:animate-none" aria-hidden />
  } else if (data.openQuestions > 0) {
    state = "open"
    title = short
      ? t`${plural(data.openQuestions, { one: "# part to decide", other: "# parts to decide" })}`
      : t`${plural(data.openQuestions, { one: "# part to decide on this page", other: "# parts to decide on this page" })}`
    sub = nav.remaining > 0 ? t`${plural(nav.remaining, { one: "# other page to check", other: "# other pages to check" })}` : inScope ? t`The last page to check` : null
    actions = goNext ? (
      <Button variant="quiet" size="compact" onClick={goNext} data-check-bar="skip">
        <span className="truncate">{short ? t`Skip` : t`Skip to ${nextName}`}</span>
        {arrow}
      </Button>
    ) : null
  } else if (data.checked && nav.remaining > 0) {
    tone = "tick"
    state = "checked"
    title = t`${pageName} checked`
    sub = t`${plural(nav.remaining, { one: "# more page to check", other: "# more pages to check" })}`
    actions = goNext ? (
      <Button ref={primaryRef} variant="stage" size="compact" onClick={goNext} data-check-bar="next">
        <span className="truncate">{nextLabel}</span>
        {keys && <Kbd onPrimary>N</Kbd>}
        {arrow}
      </Button>
    ) : null
  } else if (data.checked) {
    tone = "done"
    state = "all"
    title = t`All checked`
    sub = t`${plural(Math.max(1, nav.lookTotal), { one: "# page checked", other: "# pages checked" })}`
    actions = (
      <>
        <Button ref={primaryRef} variant="stage" size="compact" onClick={nav.onClose} data-check-bar="done">
          <span className="truncate">{t`Back to all pages`}</span>
          {arrow}
        </Button>
      </>
    )
  } else {
    state = "nothing"
    title = short ? t`Nothing to check here` : t`Nothing to check on this page`
    sub = nextPage ? t`${plural(nav.remaining, { one: "# page in this book needs a look", other: "# pages in this book need a look" })}` : null
    actions = goNext ? (
      <Button variant="quiet" size="compact" onClick={goNext} data-check-bar="next">
        <span className="truncate">{nextLabel}</span>
        {arrow}
      </Button>
    ) : null
  }

  return (
    <CheckBarShell
      tone={tone}
      stateKey={state}
      stacked={state === "conflict"}
      title={title}
      sub={sub}
      actions={
        <>
          {extra}
          {actions}
        </>
      }
      className={className}
    />
  )
}
