import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { ArrowLeft, Check as CheckIcon, Languages, LayoutTemplate, Sparkles } from "lucide-react"
import type { SetupRecommendation } from "@adt/types"
import { cn } from "@/lib/utils"
import { useCreate } from "./nameField"
import { PrimaryButton } from "../../../core/ui"
import { LC_PRIMARY } from "../shared/Create"
import type { Answers } from "../shared/useAnswers"
import { ActivitiesScreen } from "./screens/ActivitiesScreen"
import { QUESTION } from "./SurePick"
import { useCheckSays, WizardReply } from "./WizardReply"
import { settleRange } from "./screens/pageRange"
import { KindScreen } from "./screens/KindScreen"
import { LanguageScreen } from "./screens/LanguageScreen"
import { LookScreen } from "./screens/LookScreen"
import { BookCard } from "./screens/NameScreen"
import { AssistantSays, endKind, NextSteps, StatusLine, useBecameDone, useEndStatus } from "../ending/parts"
import { EndBar } from "../ending/EndBar"
import { Collapsible } from "@/components/ui/collapsible"
import { ErrorDetails } from "../../errors/ErrorState"
import type { CreateRun } from "../shared/useCreateRun"
import { PagesScreen } from "./screens/PagesScreen"
import { SpreadsScreen } from "./screens/SpreadsScreen"
import { activityFacts, bookLanguage, confirmedVariety, screenFacts, screenSure, type ScreenId } from "./screens"
import { focusVariety, varietyMissing } from "./screens/LanguageChoice"
import { layoutAsked } from "./screens/LookDecision/decide"
import { useStore } from "@tanstack/react-form"
import { useWizardForm } from "../../../core/wizardForm"
import type { Check } from "./useCheck"
import { screenTitle } from "./words"

const HEADING = "gd-check-title"

/** How long a new screen ignores its button, so a double-click never presses the next screen's (or creates the book). */
const SETTLE_MS = 500

/** Enter moves on unless focus is in a field or on something Enter already presses. */
// eslint-disable-next-line lingui/no-unlocalized-strings -- a CSS selector
const OWN_ENTER = "input, textarea, select, button, a[href], [role='slider'], [role='switch'], [contenteditable='true']"
// eslint-disable-next-line lingui/no-unlocalized-strings -- a CSS selector
const DIALOG = "[role='dialog'], [role='alertdialog']"

type Props = {
  rec: SetupRecommendation
  chat: Answers
  check: Check
  values: Record<string, string>
  file: File | null | undefined
  pageCount: number
  locked: boolean
  /** The PDF's first page: the book's cover on the summary. */
  cover?: string | null
  /** Set up book was pressed (saving, or set up): the summary stays, read-only, and its bar becomes Open the book. */
  ended?: { run: CreateRun; onOpen: () => void } | null
  /** False while the manual wizard is open over this (hidden) flow: its keys are not ours. */
  active: boolean
  onCreate: () => void
  /** Set to this screen's button, so "Try again" after a failed set-up goes through the same checks. */
  pressRef?: RefObject<() => void>
}

/**
 * Check, one small screen at a time: the screen's heading, its one decision (or two that belong
 * together), then Back, the screen's button ("Looks right" when the engine is sure, "Continue"
 * when it asked) and "Skip to the end with my picks". The last screen creates the book. Focus
 * moves to the heading of each new screen; Enter presses the screen's button.
 */
export function CheckFlow({ rec, chat, check, values, file, pageCount, locked, cover, ended = null, active, onCreate, pressRef }: Props) {
  const { i18n, t } = useLingui()
  const derived = chat.derived!
  const facts = activityFacts(rec, derived.current)
  const { screens } = check
  const at = check.at
  // The summary ("name") is step 4, Set up: Check's count and segments are the screens before it.
  const steps = screens.filter((s) => s !== "name")
  const index = screens.indexOf(at)
  const last = at === "name"
  // Pages is the user's own pick, so it just continues; the others are sure unless the engine asked.
  // A language spoken in several countries needs its variety picked before the flow goes on.
  const form = useWizardForm()
  const editing = useStore(form.store, (st) => st.values.editingLanguage).trim()
  // A variety the book itself confirms (pt-BR read on the pages and in its text) needs no pick.
  const noVariety = varietyMissing(editing || confirmedVariety(rec) || "", bookLanguage(rec))
  // Until it's picked, the button leads there instead of going on (on Language: it takes focus to
  // the varieties; on the summary, if Language was skipped: back to Language). It never sits disabled.
  const blocked = noVariety && (at === "language" || last)
  // The same for the page layout when the engine was unsure of it (the Look chat): until one is
  // confirmed, the button leads to the chat (on Look: into it; on the summary: back to Look).
  const noLayout = layoutAsked(rec, derived.current) && !chat.confirmedRenderStrategy
  const layoutBlocked = !blocked && noLayout && (at === "look" || last)
  const leads = blocked || layoutBlocked
  // The moment the variety is picked, the button that just woke up pulses once.
  const [woke, setWoke] = useState(false)
  const wasBlocked = useRef(leads)
  useEffect(() => {
    if (wasBlocked.current && !leads) {
      setWoke(true)
      const t = window.setTimeout(() => setWoke(false), 1000)
      wasBlocked.current = leads
      return () => window.clearTimeout(t)
    }
    wasBlocked.current = leads
  }, [leads])
  const sure = at !== "pages" && !(at === "language" && noVariety) && screenSure(rec, derived.current, at)
  const create = useCreate(onCreate)
  const heading = useRef<HTMLHeadingElement>(null)
  const moved = useRef(false)
  // The space kept under the content is the bar's own height (less the page's own bottom padding, 24px), so a page that fits never scrolls.
  const bar = useRef<HTMLDivElement>(null)
  const [barH, setBarH] = useState(88)
  useLayoutEffect(() => {
    const el = bar.current
    if (!el) return
    const fit = () => {
      setBarH(Math.max(0, el.offsetHeight - 12))
      // The scroller keeps the same room at its bottom when it scrolls a focused control into view (Guided's scroll-padding).
      el.closest<HTMLElement>("[data-gd-scroller]")?.style.setProperty("--gd-bar-h", `${el.offsetHeight + 8}px`)
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // Which way the flow went, so the new screen slides in from that side.
  const way = useRef<{ at: ScreenId; index: number; dir: "next" | "back" }>({ at, index, dir: "next" })
  if (way.current.at !== at) way.current = { at, index, dir: index >= way.current.index ? "next" : "back" }
  const dir = way.current.dir

  // When this screen came in: a press right after it (the second click of a double-click, a quick
  // run of clicks on the same spot) is meant for the screen before, so it does nothing.
  const since = useRef(0)
  useLayoutEffect(() => {
    since.current = performance.now()
  }, [at])
  // Leaving Pages puts a typed range in order (as leaving its field does).
  const settle = () => at === "pages" && settleRange(form, pageCount)
  const primary = () => {
    if (last && ended) return ended.run.status === "done" ? ended.onOpen() : undefined
    if (locked || performance.now() - since.current < SETTLE_MS) return
    if (blocked) {
      if (last) check.go("language", true)
      else focusVariety()
      return
    }
    if (layoutBlocked) {
      if (last) return check.go("look", true)
      // The chat's next step; while the assistant is typing or an answer is on its way, the thread itself.
      const step = document.querySelector<HTMLElement>("[data-look-next]:not(:disabled)") ?? document.querySelector<HTMLElement>("[data-look-log]")
      step?.scrollIntoView({ block: "nearest", behavior: "smooth" })
      step?.focus({ preventScroll: true })
      return
    }
    if (last) return create()
    // The answers on this screen are settled now (the guess, unless another was picked).
    for (const f of screenFacts(rec, derived.current, at)) if (f.ask && !(f.id in chat.answers)) chat.answer(f.id, derived.current[f.id])
    settle()
    check.next()
  }

  // A new screen: focus its heading (not on the first one, which comes in with the step).
  useEffect(() => {
    if (!moved.current) {
      moved.current = true
      return
    }
    heading.current?.focus({ preventScroll: true })
    // Each screen opens at its top (the assistant's line first), wherever the last one was scrolled to.
    heading.current?.closest<HTMLElement>("[data-gd-scroller]")?.scrollTo({ top: 0 })
    heading.current?.scrollIntoView({ block: "nearest" })
  }, [at])

  const press = useRef(primary)
  press.current = primary
  useLayoutEffect(() => {
    if (pressRef) pressRef.current = primary
  })
  const section = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.repeat || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const target = e.target as HTMLElement | null
      // Only Enter on this screen (or with focus nowhere): never in a dialog over it or elsewhere on the page.
      if (!target || (target !== document.body && !section.current?.contains(target))) return
      if (target.closest(OWN_ENTER) || target.closest(DIALOG)) return
      e.preventDefault()
      press.current()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [active])

  const says = useCheckSays()
  // Step 4 after Set up book (saving, or set up; a failed run stays editable).
  const run = last && ended ? ended.run : null
  const status = useEndStatus(run)
  const became = useBecameDone(run)
  const kind = run ? endKind(run) : null
  // Cheer only when the book is fully set up: its conversion can start, or it is split for sharing.
  // Thinking only while it is being set up; set up with something left to do, it is back to its hello pose.
  const cheer = kind === "started" || kind === "split"
  // Two questions on Activities: the screen's name is its title, the assistant speaks once under it, and each question is a sub-heading.
  const titled = at === "pages" || (at === "activities" && facts.length > 1)
  let body: ReactNode = null
  if (at === "kind") body = <KindScreen rec={rec} chat={chat} file={file} />
  else if (at === "language") body = <LanguageScreen rec={rec} missing={noVariety} />
  else if (at === "look") body = <LookScreen rec={rec} chat={chat} file={file} />
  else if (at === "spreads") body = <SpreadsScreen rec={rec} chat={chat} file={file} />
  else if (at === "pages") body = <PagesScreen pageCount={pageCount} />
  else if (at === "activities") body = <ActivitiesScreen rec={rec} chat={chat} file={file} />
  else
    // Step 4, Set up: the assistant, then the book as a card to name, with the choices to edit. Set up
    // book keeps it on screen: the name and the choices lock, the assistant cheers, and what happens next comes in.
    body = (
      <div className="flex flex-col gap-4 [@media(max-height:820px)]:gap-2">
        {says != null && (
          <AssistantSays pose={cheer ? "celebrate" : kind === "saving" ? "thinking" : "hello"} hop={became && cheer}>
            {says}
          </AssistantSays>
        )}
        <BookCard rec={rec} facts={facts} screens={screens} values={values} settings={derived.effective} pageCount={pageCount} cover={cover} readOnly={!!run} done={cheer} status={<StatusLine text={status.text} tone={status.tone} />} onEdit={(s) => check.go(s, true)} onCreate={() => press.current()}>
          <Collapsible shown={!!run}>
            {run && (
              <div className="pt-5 [@media(max-height:820px)]:pt-3">
                <h3 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-foreground/70">
                  <Trans>What happens next</Trans>
                </h3>
                <NextSteps run={run} className="mt-3" />
                {run.status === "done" && run.warning && <ErrorDetails detail={run.warning} className="mt-3 items-start [&>button]:-ml-2" />}
              </div>
            )}
          </Collapsible>
        </BookCard>
      </div>
    )

  return (
    <section ref={section} aria-labelledby={HEADING} inert={locked && !run} className="flex flex-col">
      <div key={at} data-dir={dir} className="gd-screen-in -mx-2 flex flex-col gap-3 px-2 pb-2 pt-1 lg:gap-4">
        {/* The decision leads: a screen that asks a question shows it as its title (and the assistant
            answers under it), so its name here is for screen readers; Pages and the summary ask none,
            so their name is their title, with the assistant's words under it. The count lives in the bottom bar. */}
        <h2 id={HEADING} ref={heading} tabIndex={-1} className={titled ? cn(QUESTION, "outline-none") : "sr-only"}>
          {at === "pages" ? <Trans>Which pages should I convert?</Trans> : i18n._(screenTitle(at, facts))}
        </h2>
        {titled && says != null && <WizardReply says={says} className="mb-1" />}
        {body}
      </div>
      {/* The bar stays at the bottom of the window, so the button never moves; the space above keeps it off the content. */}
      {run && ended ? (
        <EndBar run={run} status={status} onOpen={ended.onOpen} cheer={!!cheer} segments={steps.length} />
      ) : (
      <>
      <div aria-hidden style={{ height: barH }} />
      <div ref={bar} className="gd-bar fixed inset-x-0 bottom-0 z-20 border-t border-border bg-[var(--lc-bg)]">
        <div className="mx-auto flex w-full max-w-[760px] flex-wrap items-center justify-between gap-x-6 lg:max-w-[880px] gap-y-3 px-4 py-4 sm:px-6">
          {/* Where you are: this screen, the steps of Check as segments, and the count. */}
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="flex items-baseline gap-2 text-[14px]">
              <span key={at} data-dir={dir} className="gd-bar-in font-semibold">
                {i18n._(screenTitle(at, facts))}
              </span>
              {!last && (
                <span key={`n-${at}`} data-dir={dir} className="gd-bar-in tabular-nums text-muted-foreground">
                  <Trans>
                    {index + 1} of {steps.length}
                  </Trans>
                </span>
              )}
            </span>
            <span aria-hidden className="flex gap-1">
              {steps.map((s, i) => (
                <span key={s} className="relative h-1 w-7 overflow-hidden rounded-full bg-border">
                  <span className={cn("gd-seg absolute inset-0 origin-left rounded-full bg-[var(--gd-step)]", i < index || check.done.includes(s) ? "scale-x-100 opacity-100" : s === at ? "scale-x-100 opacity-45" : "scale-x-0 opacity-100")} />
                </span>
              ))}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {/* On the summary, why the button goes back: next to it, where the eye goes to continue. */}
            {leads && last && (
              <span id="gd-blocked" className="text-[13.5px] font-medium text-[var(--lc-accent-text)]">
                {blocked ? <Trans>The book&apos;s language needs its variety.</Trans> : <Trans>The page layout needs your pick.</Trans>}
              </span>
            )}
            {!last && !check.returning && !leads && (
              <button type="button" onClick={() => (settle(), check.end())} className="hidden min-h-11 items-center rounded-full px-3 text-[13.5px] text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground sm:inline-flex">
                <Trans>Skip to the end</Trans>
              </button>
            )}
            {index > 0 && (
              <button type="button" onClick={() => (settle(), check.back())} className="gd-bar-in inline-flex min-h-11 items-center gap-1.5 rounded-[12px] px-3.5 text-[14.5px] font-medium ring-1 ring-border transition-colors hover:bg-[var(--lc-bubble)]">
                <ArrowLeft className="size-4" />
                <Trans>Back</Trans>
              </button>
            )}
            <PrimaryButton
              onClick={primary}
              disabled={locked}
              describedBy={leads && last ? "gd-blocked" : undefined}
              pulse={woke}
              icon={leads ? last ? <ArrowLeft className="size-4" /> : blocked ? <Languages className="size-4" /> : <LayoutTemplate className="size-4" /> : last ? <Sparkles className="size-4" /> : sure ? <CheckIcon className="size-4" /> : undefined}
              className={cn(LC_PRIMARY, "min-w-[148px] lg:h-12 lg:min-w-[168px] lg:px-7 lg:text-[15.5px]")}
            >
              <span key={blocked ? "leads" : layoutBlocked ? "layout" : last ? "last" : check.returning ? "return" : sure ? "sure" : "go"} className="gd-bar-in">
                {blocked ? <Trans>Pick the variety</Trans> : layoutBlocked ? <Trans>Pick the layout</Trans> : last ? <Trans>Set up book</Trans> : check.returning ? <Trans>Back to the summary</Trans> : sure ? <Trans>Looks right</Trans> : <Trans>Continue</Trans>}
              </span>
            </PrimaryButton>
          </div>
        </div>
      </div>
      </>
      )}
    </section>
  )
}

