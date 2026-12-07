import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { ArrowLeft, Check as CheckIcon, Languages, LayoutTemplate, Sparkles } from "lucide-react"
import type { SetupRecommendation } from "@adt/types"
import { cn, prefersReducedMotion } from "@/lib/utils"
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
import { AssistantSays } from "../ending/AssistantSays"
import { NextSteps } from "../ending/NextSteps"
import { StatusLine } from "../ending/StatusLine"
import { endKind, useBecameDone, useEndStatus } from "../ending/status"
import { EndBar } from "../ending/EndBar"
import { Collapsible } from "@/components/ui/collapsible"
import { ErrorDetails } from "../../errors/ErrorState"
import type { CreateRun } from "../shared/useCreateRun"
import { PagesScreen } from "./screens/PagesScreen"
import { SpreadsScreen } from "./screens/SpreadsScreen"
import { activitiesQuestions, activityFacts, barLeads, barMode, bookLanguage, confirmedVariety, screenFacts, screenSure, type BarMode, type ScreenId } from "./screens"
import { focusVariety, varietyMissing } from "./screens/LanguageChoice"
import { layoutAsked } from "./screens/LookDecision/decide"
import { useStore } from "@tanstack/react-form"
import { useWizardForm } from "../../../core/wizardForm"
import type { Check } from "./useCheck"
import { screenTitle } from "./words"

const HEADING = "gd-check-title"

/** How long a new screen ignores its button, so a double-click never presses the next screen's (or creates the book). */
const SETTLE_MS = 500

/**
 * The bar's button per mode (barMode): its icon, its label, and the key that replays the label's
 * entrance when it changes. "Back to the summary" has the screen's own icon (a check when it's sure).
 */
const BAR: Record<Exclude<BarMode, "open">, { icon?: ReactNode; label: ReactNode; key: string }> = {
  variety: { icon: <Languages className="size-4" />, label: <Trans>Pick the variety</Trans>, key: "leads" },
  "variety-back": { icon: <ArrowLeft className="size-4" />, label: <Trans>Pick the variety</Trans>, key: "leads" },
  layout: { icon: <LayoutTemplate className="size-4" />, label: <Trans>Pick the layout</Trans>, key: "layout" },
  "layout-back": { icon: <ArrowLeft className="size-4" />, label: <Trans>Pick the layout</Trans>, key: "layout" },
  create: { icon: <Sparkles className="size-4" />, label: <Trans>Set up book</Trans>, key: "last" },
  return: { label: <Trans>Back to the summary</Trans>, key: "return" },
  sure: { icon: <CheckIcon className="size-4" />, label: <Trans>Looks right</Trans>, key: "sure" },
  go: { label: <Trans>Continue</Trans>, key: "go" },
}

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
  const index = screens.indexOf(at)
  const last = at === "name"
  // Pages is the user's own pick, so it just continues; the others are sure unless the engine asked.
  // A language spoken in several countries needs its variety picked before the flow goes on.
  const form = useWizardForm()
  const editing = useStore(form.store, (st) => st.values.editingLanguage).trim()
  // A variety the book itself confirms (pt-BR read on the pages and in its text) needs no pick.
  const noVariety = varietyMissing(editing || confirmedVariety(rec) || "", bookLanguage(rec))
  // The same for the page layout when the engine was unsure of it (the Look chat): until one is
  // confirmed, the button leads to the chat. Until a missing pick is made, the button leads there
  // instead of going on (barMode); it never sits disabled.
  const noLayout = layoutAsked(rec, derived.current) && !chat.confirmedRenderStrategy
  const sure = at !== "pages" && !(at === "language" && noVariety) && screenSure(rec, derived.current, at)
  const mode = barMode({ at, noVariety, noLayout, returning: check.returning, sure, ended: !!ended })
  const leads = barLeads(mode)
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
  const create = useCreate(onCreate)
  const heading = useRef<HTMLHeadingElement>(null)
  const moved = useRef(false)
  // The space kept under the content is the bar's own height (less the page's own bottom padding, 24px), so a page that fits never scrolls.
  // A callback ref, so a bar that comes back (Set up book failed after EndBar replaced it) is measured
  // again, and the observer of one that left is let go (a removed element would measure 0).
  const [barH, setBarH] = useState(88)
  const barObserver = useRef<ResizeObserver | null>(null)
  const bar = useCallback((el: HTMLDivElement | null) => {
    barObserver.current?.disconnect()
    barObserver.current = null
    if (!el) return
    const fit = () => {
      if (!el.isConnected) return
      setBarH(Math.max(0, el.offsetHeight - 12))
      // The scroller keeps the same room at its bottom when it scrolls a focused control into view (Guided's scroll-padding).
      el.closest<HTMLElement>("[data-gd-scroller]")?.style.setProperty("--gd-bar-h", `${el.offsetHeight + 8}px`)
    }
    fit()
    barObserver.current = new ResizeObserver(fit)
    barObserver.current.observe(el)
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
    if (mode === "open") return ended!.run.status === "done" ? ended!.onOpen() : undefined
    if (locked || performance.now() - since.current < SETTLE_MS) return
    switch (mode) {
      case "variety":
        return focusVariety()
      case "variety-back":
        return check.go("language", true)
      case "layout": {
        // The chat's next step; while the assistant is typing or an answer is on its way, the thread itself.
        const step = document.querySelector<HTMLElement>("[data-look-next]:not(:disabled)") ?? document.querySelector<HTMLElement>("[data-look-log]")
        step?.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" })
        step?.focus({ preventScroll: true })
        return
      }
      case "layout-back":
        return check.go("look", true)
      case "create":
        return create()
    }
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
  const titled = at === "pages" || (at === "activities" && activitiesQuestions(rec, derived.current).stacked)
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
      {mode === "open" ? (
        <EndBar run={ended!.run} status={status} onOpen={ended!.onOpen} cheer={!!cheer} />
      ) : (
      <>
      <div aria-hidden style={{ height: barH }} />
      <div ref={bar} className="gd-bar fixed inset-x-0 bottom-0 z-20 border-t border-border bg-[var(--lc-bg)]">
        <div className="mx-auto flex w-full max-w-[760px] flex-wrap items-center justify-between gap-x-6 lg:max-w-[880px] gap-y-3 px-4 py-4 sm:px-6">
          {/* Back on its own at the left, away from the button that goes on; the forward actions on the right. */}
          {index > 0 && (
            <button type="button" onClick={() => (settle(), check.back())} className="gd-bar-in inline-flex min-h-11 items-center gap-1.5 rounded-[12px] px-3.5 text-[14.5px] font-medium ring-1 ring-border transition-colors hover:bg-[var(--lc-bubble)]">
              <ArrowLeft className="size-4" />
              <Trans>Back</Trans>
            </button>
          )}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {/* On the summary, why the button goes back: next to it, where the eye goes to continue. */}
            {leads && last && (
              <span id="gd-blocked" className="text-[13.5px] font-medium text-[var(--lc-accent-text)]">
                {mode === "variety-back" ? <Trans>The book&apos;s language needs its variety.</Trans> : <Trans>The page layout needs your pick.</Trans>}
              </span>
            )}
            {!last && !check.returning && !leads && (
              <button type="button" onClick={() => (settle(), check.end())} className="hidden min-h-11 items-center rounded-full px-3 text-[13.5px] text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground sm:inline-flex">
                <Trans>Skip to the end</Trans>
              </button>
            )}
            <PrimaryButton
              onClick={primary}
              disabled={locked}
              describedBy={leads && last ? "gd-blocked" : undefined}
              pulse={woke}
              icon={mode === "return" ? (sure ? BAR.sure.icon : undefined) : BAR[mode].icon}
              className={cn(LC_PRIMARY, "min-w-[148px] lg:h-12 lg:min-w-[168px] lg:px-7 lg:text-[15.5px]")}
            >
              {/* A missing pick keeps its label (and its key) whether it's asked for here or from the summary. */}
              <span key={BAR[mode].key} className="gd-bar-in">
                {BAR[mode].label}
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

