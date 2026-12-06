import { useEffect, useRef, useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { ArrowLeftRight, Check } from "lucide-react"
import type { SetupRecommendation } from "@adt/types"
import { cn } from "@/lib/utils"
import { layoutArt } from "../../../shared/art/ConceptArt"
import { TermTag, useTerm } from "../../../shared/TermTag"
import { LAYOUT_AT_A_GLANCE } from "../../../shared/optionGuide"
import { useLayoutName } from "../../../shared/layoutName"
import type { Answers } from "../../../shared/useAnswers"
import { LookChatComposer, LookChatTurns, useLookChat } from "./AskBox"
import { Chip } from "../../../shared/bubbles"
import { Reply, Says, Thumb, WIZARD_TYPING_MS, WizardTyping } from "./ChatParts"
import { chatLayouts, decided, isChatLayout, fits, QUESTIONS, questionsFor, sidesOf, winnerOf, type ChatAnswer, type QuestionId, type Side } from "./decide"
import { useThreadScroll } from "./useThreadScroll"
import { ANSWER_EN, QUESTION_EN } from "./forAI"

/**
 * The Look screen when the engine is unsure of the layout (its two readings disagree, and where the
 * words sit still decides it): a short chat. The assistant says it couldn't pick and shows the two
 * layouts it's between, then asks up to three set questions that split them (the page itself,
 * phones, the printed design, the AI's cost; rules in decide.ts). The result says why, from the
 * answers, and the person confirms a layout; Check's button waits for that (CheckFlow). Where the API
 * offers it (staging builds only), an "Ask something else…" box answers free questions with the AI (AskBox).
 * Its answers live in `chat.lookChat`, so going back to Look picks the chat up where it was.
 */
export function LookDecision({ rec, chat, file }: { rec: SetupRecommendation; chat: Answers; file: File | null | undefined }) {
  const { i18n, t } = useLingui()
  const name = useLayoutName()
  const termOf = useTerm()
  // eslint-disable-next-line lingui/no-unlocalized-strings -- a setting id, never shown
  const RENDER = "renderStrategy"
  const derived = chat.derived!
  const preset = derived.effective.preset?.value
  const { sides, body, comparison } = sidesOf(rec, derived.current, preset)
  const [a, b] = sides
  const { answers, choosing } = chat.lookChat
  const setAnswers = (next: ChatAnswer[]) => chat.setLookChat({ answers: next, choosing: false })
  const [typing, setTyping] = useState(false)

  useEffect(() => {
    if (!typing) return
    const timer = window.setTimeout(() => setTyping(false), WIZARD_TYPING_MS)
    return () => window.clearTimeout(timer)
  }, [typing])

  const pool = questionsFor(a.strategy, b.strategy, comparison)
  const done = decided(answers, pool, a, b)
  const next: QuestionId | null = done || choosing || typing ? null : (pool[answers.length] ?? null)
  const winner = winnerOf(answers, a, b)
  const other = winner === a ? b : a
  const shown = done && !typing && !choosing ? winner : null
  const locked = rec.lockedSettings.includes("renderStrategy")
  const selected = chat.confirmedRenderStrategy

  function confirmLayout(id: string) {
    if (locked || selected === id) return
    // eslint-disable-next-line lingui/no-unlocalized-strings -- a setting id, never shown
    chat.override("renderStrategy", id)
    chat.confirmRenderStrategy(id)
  }

  const thread = useRef<HTMLDivElement>(null)
  const allowed = chatLayouts(preset)
  const candidates = sides.filter((side, i) => isChatLayout(side.strategy) && allowed.includes(side.strategy) && sides.findIndex((c) => c.strategy === side.strategy) === i)
  const live = useLookChat(
    chat,
    rec.id,
    {
      allowed,
      layoutNames: Object.fromEntries(allowed.map((id) => [id, name(id)])),
      candidates: candidates.flatMap((side) => (isChatLayout(side.strategy) ? [{ id: side.strategy, pages: comparison || !rec.readings?.labels ? null : side.count }] : [])),
      // The AI gets the question and answer the person saw, in plain English, not their ids.
      answers: answers.map(({ q, value }) => ({ question: QUESTION_EN[q](b.page), answer: ANSWER_EN[`${q}:${value}`] ?? value })),
    },
    answers.length + Number(choosing),
    typing,
  )
  const scroll = useThreadScroll(thread, answers.length > 0 || choosing || live.turns.length > 0, [answers.length, choosing, live.turns, typing])

  // Focus follows the chat: a picked chip or an edited answer goes away, so focus goes to what
  // comes next (the next question's first answer, the recommendation's button, or the layouts to choose from).
  const nextFocus = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (typing) return
    const active = document.activeElement
    if (active && active !== document.body) return
    nextFocus.current?.focus({ preventScroll: true })
  }, [typing, next, shown?.strategy, choosing])

  const answer = (q: QuestionId, value: string) => {
    scroll.follow()
    setTyping(true)
    setAnswers([...answers, { q, value }])
  }
  const editFrom = (i: number) => {
    setAnswers(answers.slice(0, i))
    live.clearAfter(i)
  }
  // Back to the questions: the layouts list goes, with any free question asked while it was open.
  const unchoose = () => {
    chat.setLookChat({ answers, choosing: false })
    live.clearAfter(answers.length)
  }
  const choose = () => {
    scroll.follow()
    setTyping(true)
    chat.setLookChat({ answers, choosing: true })
  }

  // The page to look at: one of the kind the second reading saw (the one in doubt).
  const askPage = b.page
  const question = (q: QuestionId): { says: ReactNode; picture?: ReactNode; labels: Record<string, string> } => {
    if (q === "page")
      return {
        says: <Trans>First, look at page {askPage} of your book. Are its words part of the picture?</Trans>,
        picture: <Thumb file={file} page={askPage} className="mt-3 h-[150px] w-[112px]" />,
        labels: { "in-art": t`Yes, drawn into it`, beside: t`No, they sit beside it`, text: t`It's mostly words`, unsure: t`Not sure` },
      }
    if (q === "phone") return { says: <Trans>Will most people read it on a phone?</Trans>, labels: { phone: t`Yes, mostly phones`, big: t`No, bigger screens`, both: t`Both` } }
    if (q === "design") return { says: <Trans>How much does the printed design matter?</Trans>, labels: { same: t`It must look the same`, reading: t`Easy reading matters more` } }
    return { says: <Trans>Is it fine if the AI takes longer and the AI service may charge for it?</Trans>, labels: { ok: t`Yes, that's fine`, free: t`I'd rather keep it quick and free` } }
  }

  // Why the result: the answers that pointed to it, in the person's own words, as one sentence.
  const because = shown ? answers.filter((x) => fits(shown.strategy, x.q, x.value) && (QUESTIONS[x.q].find((o) => o.value === x.value)?.weight ?? 0) > 0).map((x) => t`“${question(x.q).labels[x.value]}”`) : []
  const list = new Intl.ListFormat(i18n.locale, { type: "conjunction" }).format(because)
  const best = (s: Side) => (LAYOUT_AT_A_GLANCE[s.strategy] ? i18n._(LAYOUT_AT_A_GLANCE[s.strategy]!.best) : "")
  const at = shown ? LAYOUT_AT_A_GLANCE[shown.strategy] : null
  const turnsAfter = (index: number) => <LookChatTurns index={index} chat={live} name={name} selected={selected ?? ""} onSelect={confirmLayout} allowed={allowed} locked={locked} assistant={(content) => <Says>{content}</Says>} />

  const why = (s: Side) => {
    const layout = name(s.strategy)
    if (because.length) return <Trans><strong className="font-semibold">I&apos;d go with {layout}</strong> because you said {list}.</Trans>
    if (comparison) return <Trans><strong className="font-semibold">I&apos;d go with {layout}.</strong></Trans>
    const count = s.count
    if (s.count > (s === a ? b : a).count) return <Trans><strong className="font-semibold">I&apos;d go with {layout}</strong> since it fits more of your pages ({count} of {body}).</Trans>
    return <Trans><strong className="font-semibold">I&apos;d go with {layout}.</strong> Both fit your book about as well; this one is my default.</Trans>
  }

  return (
    <div ref={thread} data-chat-style className="mx-auto flex w-full max-w-[760px] flex-col gap-3">
      <h2 id="gd-layout" className="sr-only">
        <Trans>How should the pages look on screen?</Trans>
      </h2>
      {/* The thread; "Pick the layout" focuses it when nothing in it can take focus yet (the assistant is typing). */}
      <div role="log" tabIndex={-1} data-look-log aria-label={t`How should the pages look on screen?`} className="flex flex-col gap-3 outline-none">
        <Says>
          <p>{comparison ? <Trans>I read your PDF and found two ways to show the pages. Here’s how they compare.</Trans> : <Trans>I read your PDF. The words and pictures are arranged differently across the book, so I’m weighing these two layouts.</Trans>}</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {sides.map((s) => (
              <div key={`${s.comp}-${s.strategy}`} className="flex min-w-0 flex-col items-start gap-3 rounded-[14px] bg-[var(--lc-stage,var(--muted))] p-4">
                <span className="block h-[76px] w-[112px] max-w-full shrink-0">{layoutArt(s.strategy)}</span>
                <span className="flex min-w-0 flex-col">
                  <span className="text-base font-semibold leading-tight">{name(s.strategy)}</span>
                  <span className="text-sm leading-snug text-[var(--lc-muted)]">
                    <Trans comment="{0} is a list of the kinds of book the layout suits">Best for: {best(s)}</Trans>
                  </span>
                </span>
              </div>
            ))}
          </div>
          {pool.length > 0 && (
            <p className="mt-3">
              <Trans>A few quick questions and I&apos;ll pick.</Trans>
            </p>
          )}
        </Says>

        {answers.map((x, i) => {
          const qd = question(x.q)
          return (
            <div key={`${x.q}-${i}`} className="flex flex-col gap-3">
              <Says>
                <p>{qd.says}</p>
                {qd.picture}
              </Says>
              {turnsAfter(i)}
              <Reply disabled={live.busy} onEdit={() => editFrom(i)} label={qd.labels[x.value]}>
                {qd.labels[x.value]}
              </Reply>
            </div>
          )
        })}

        {next &&
          (() => {
            const qd = question(next)
            return (
              <>
                <Says key={next}>
                  <p>{qd.says}</p>
                  {qd.picture}
                  <div role="group" aria-label={t`Your answer`} className="mt-3 flex flex-wrap gap-2">
                    {QUESTIONS[next].map((o, i) => (
                      // The first answer carries `data-look-next`, where "Pick the layout" sends focus.
                      <Chip key={o.value} size="sm" data-look-next={i === 0 || undefined} ref={i === 0 ? (el) => void (nextFocus.current = el) : undefined} disabled={live.busy} onClick={() => answer(next, o.value)}>
                        {qd.labels[o.value]}
                      </Chip>
                    ))}
                    {!locked && (
                      <Chip size="sm" disabled={live.busy} onClick={choose}>
                        <Trans>I know which one I want</Trans>
                      </Chip>
                    )}
                  </div>
                </Says>
                {turnsAfter(answers.length)}
              </>
            )
          })()}

        {shown && (
          <Says key={shown.strategy}>
            <p>
              {answers.length >= 2 && answers.length < pool.length && (
                <>
                  <Trans>You&apos;ve told me enough.</Trans>{" "}
                </>
              )}
              {why(shown)} {at && i18n._(at.phone)}
            </p>
            <div className="mt-3 flex min-w-0 flex-col items-start gap-3 rounded-[14px] bg-[var(--lc-stage,var(--muted))] p-4">
              <span className="block h-[52px] w-[72px] shrink-0">{layoutArt(shown.strategy)}</span>
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-[15.5px] font-semibold leading-tight">{name(shown.strategy)}</span>
                <span className="flex flex-wrap items-center gap-2 text-[12.5px] text-[var(--lc-muted)]">
                  {termOf(RENDER, shown.strategy) && <TermTag>{termOf(RENDER, shown.strategy)}</TermTag>}
                  <Trans>You can change it later</Trans>
                </span>
              </span>
            </div>
            {!locked && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button ref={(el) => void (nextFocus.current = el)} data-look-next type="button" aria-pressed={selected === shown.strategy} onClick={() => confirmLayout(shown.strategy)} className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--lc-accent)] px-3 py-2 text-sm font-semibold text-[var(--lc-accent-ink)] aria-pressed:ring-2 aria-pressed:ring-[var(--lc-accent)] aria-pressed:ring-offset-2 aria-pressed:ring-offset-[var(--lc-bubble)]">
                  {selected === shown.strategy && <Check aria-hidden className="size-4 shrink-0" />}
                  <span>
                    <Trans comment="{0} is a page layout's name, as the screen shows it">Use {name(shown.strategy)}</Trans>
                  </span>
                </button>
                <button type="button" aria-pressed={selected === other.strategy} onClick={() => confirmLayout(other.strategy)} className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-medium hover:bg-muted aria-pressed:border-[var(--lc-accent)]">
                  {selected === other.strategy ? <Check aria-hidden className="size-4 shrink-0" /> : <ArrowLeftRight aria-hidden className="size-4 shrink-0" />}
                  <span>
                    <Trans comment="{0} is a page layout's name, as the screen shows it">Use {name(other.strategy)} instead</Trans>
                  </span>
                </button>
              </div>
            )}
          </Says>
        )}
        {shown && turnsAfter(answers.length)}
        {choosing && (
          <>
            {/* Free questions asked before choosing stay where they were asked. */}
            {turnsAfter(answers.length)}
            <Reply disabled={live.busy} onEdit={unchoose} label={t`I know which one I want`}>
              <Trans>I know which one I want</Trans>
            </Reply>
            {!typing && (
              <Says>
                <p>
                  <Trans>Which layout would you like to use?</Trans>
                </p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {candidates.map((side, i) => (
                    <button
                      key={side.strategy}
                      ref={i === 0 ? (el) => void (nextFocus.current = el) : undefined}
                      data-look-next={i === 0 || undefined}
                      type="button"
                      aria-pressed={selected === side.strategy}
                      onClick={() => confirmLayout(side.strategy)}
                      className="flex min-w-0 flex-col items-start gap-3 rounded-xl border bg-background p-4 text-left hover:border-[var(--lc-accent)] aria-pressed:border-[var(--lc-accent)]"
                    >
                      <span aria-hidden className="block h-[76px] w-[112px] max-w-full shrink-0">
                        {layoutArt(side.strategy)}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-base font-semibold leading-tight">{name(side.strategy)}</span>
                        <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{best(side)}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </Says>
            )}
            {turnsAfter(answers.length + 1)}
          </>
        )}
        {typing && (
          <Says>
            <WizardTyping />
          </Says>
        )}
      </div>
      <LookChatComposer chat={live} onSend={scroll.follow} />
    </div>
  )
}
