import { useEffect, useRef, type ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { ArrowRight, RotateCcw, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { CheckNav } from "../../../shared/page-view/checkNav"
import { CheckBarShell, type CheckBarTone } from "../../../shared/page-view/CheckBarShell"
import type { PageCheck } from "../usePageCheck"
import { Kbd } from "./Decide"
import { usePageWords } from "../../../shared/list/pageWords"

/**
 * The check bar (design §2.4): fixed height and always present at the foot of the side column, so deciding never moves anything.
 * Open → "1 picture to decide" + Skip; checked → "Page 1 is checked" + Next to check (focus moves to it);
 * the last one → "All checked" + Next: Sectioning.
 */
export function CheckBar({
  check,
  nav,
  page,
  compact = false,
  short = false,
  keys = false,
  saveError = null,
  className,
}: {
  check: PageCheck
  nav: CheckNav
  page: { pageId: string; pageNumber: number }
  compact?: boolean
  /** The side column is under 440 px (1024–1440): the longer labels take their short form so nothing truncates. */
  short?: boolean
  keys?: boolean
  /** A change that could not be saved: shown in the bar's own slot (never a banner that pushes the page down, EP04). */
  saveError?: { message: string; dismiss: () => void } | null
  className?: string
}) {
  const { t } = useLingui()
  const pageWords = usePageWords()
  const primaryRef = useRef<HTMLButtonElement>(null)
  const wasChecked = useRef(check.checked)
  useEffect(() => {
    if (check.checked && !wasChecked.current) requestAnimationFrame(() => primaryRef.current?.focus({ preventScroll: true }))
    wasChecked.current = check.checked
  }, [check.checked])

  const pageName = pageWords.page(page)
  const nextPage = nav.nextToCheck
  const goNext = nextPage ? () => nav.goTo(nextPage.pageId) : null
  const nextName = nextPage ? pageWords.pageInText(nextPage) : ""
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
    sub = t`Extract could not read all of it. Try again to read it once more.`
    actions = nav.failed.canRun ? (
      <Button ref={primaryRef} variant="stage" size="compact" onClick={nav.failed.run}>
        <RotateCcw aria-hidden />
        {t`Try again`}
      </Button>
    ) : null
  } else if (saveError) {
    tone = "warn"
    state = "not-saved"
    title = t`Your change was not saved`
    sub = saveError.message
    actions = (
      <Button variant="ghost" size="icon-compact" onClick={saveError.dismiss} title={t`Dismiss`} aria-label={t`Dismiss`} className="text-muted-foreground hover:bg-muted hover:text-foreground" data-check-bar="dismiss">
        <X aria-hidden />
      </Button>
    )
  } else if (check.toCheck.length > 0 && !check.checked) {
    state = "open"
    title = compact
      ? t`${plural(check.open, { one: "# picture to decide", other: "# pictures to decide" })}`
      : t`${plural(check.open, { one: "# picture to decide on this page", other: "# pictures to decide on this page" })}`
    // The header already says where you are ("1 of 2 to check"): the bar says what is left (EP12).
    sub = nav.remaining > 0 ? t`${plural(nav.remaining, { one: "# other page to check", other: "# other pages to check" })}` : inScope ? t`The last page to check` : null
    actions = goNext ? (
      <Button variant="quiet" size="compact" onClick={goNext} data-check-bar="skip">
        <span className="truncate">{t`Skip to ${nextName}`}</span>
        {arrow}
      </Button>
    ) : null
  } else if (check.checked && nav.remaining > 0) {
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
  } else if (check.checked) {
    const pages = t`${plural(Math.max(1, nav.lookTotal), { one: "# page", other: "# pages" })}`
    const all = inScope || nav.lookTotal > 0
    tone = all ? "done" : "tick"
    state = all ? "all" : "checked"
    // A narrow bar keeps the title short and moves the page count to the line under it.
    title = all ? (keys ? t`All checked · ${pages}` : t`All checked`) : t`${pageName} checked`
    sub = all && !keys ? t`${pages} checked` : compact ? null : t`Every left-out picture that could matter has a decision.`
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

  return <CheckBarShell tone={tone} stateKey={state} title={title} sub={sub} actions={actions} className={className} />
}
