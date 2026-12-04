/* eslint-disable lingui/no-unlocalized-strings -- setting ids, fact values and data keys below are never shown; the product copy is wrapped */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { ArrowLeftRight, Check, Pencil } from "lucide-react"
import type { SetupRecommendation } from "@adt/types"
import { cn } from "@/lib/utils"
import { RENDER_STRATEGIES } from "@/components/wizard/core/constants"
import { usePageThumb } from "@/components/wizard/core/pdf/usePageThumb"
import { settingsFor, strategiesFor } from "../../../../engine/answers"
import { layoutArt } from "../../../shared/art/ConceptArt"
import { MethodTag } from "../../../shared/MethodTag"
import { LAYOUT_AT_A_GLANCE } from "../../../shared/optionGuide"
import { Assistant } from "../../../shared/Assistant"
import type { Answers } from "../../../shared/useAnswers"
import { plainTitle } from "../../../shared/words"
import { LookChatComposer, LookChatTurns, useLookChat, WizardTyping, WIZARD_TYPING_MS } from "./AskBox"

/**
 * The Look screen when the engine is unsure of the layout (its two readings disagree): a short chat.
 * The assistant says it couldn't pick and shows the two layouts it's between, then asks up to three
 * set questions that split them (the page itself, phones, the printed design, the AI's cost). The
 * result says why, from the answers, and the person confirms the layout before going on. Where the
 * API offers it (staging builds and labs only), an "Ask something else…" box answers free questions
 * with the AI (AskBox).
 */

const PLACEMENT: Record<string, string> = { "text-in-art": "on-art", "text-beside-art": "beside-art", "text-mostly": "text-only" }

/** What each layout is like, for telling two apart. */
const TRAITS: Record<string, { print: boolean; phone: boolean; ai: boolean; words: "in-art" | "beside" | "text" }> = {
  fixed_layout: { print: true, phone: false, ai: false, words: "in-art" },
  "llm-overlay": { print: true, phone: false, ai: true, words: "in-art" },
  two_column_story: { print: false, phone: true, ai: false, words: "beside" },
  single_column: { print: false, phone: true, ai: false, words: "text" },
  llm: { print: false, phone: true, ai: true, words: "text" },
}

type Side = { comp: string; strategy: string; page: number; count: number }
type QuestionId = "page" | "phone" | "design" | "cost"
/** One answer: which trait it asks for (a side scores when it has it), how much, and the reason it gives. */
type Pull = { test: (s: string) => boolean; weight: number } | null
type Answer = { q: QuestionId; value: string; pull: Pull }

function useName() {
  const { i18n, t } = useLingui()
  return (v: string) => {
    const words = plainTitle("renderStrategy", v) ?? RENDER_STRATEGIES.find((r) => r.id === v)?.title
    return words ? i18n._(words) : t`Page layout`
  }
}

function useSides(rec: SetupRecommendation, chat: Answers): { sides: [Side, Side]; body: number; comparison: boolean } {
  const derived = chat.derived!
  const fact = rec.facts.find((f) => f.id === "composition")!
  const labels = rec.readings?.labels
  const body = labels ? Object.values(labels.counts.placement).reduce((a, b) => a + b, 0) : 0
  const side = (comp: string): Side => {
    const key = PLACEMENT[comp]
    const pages = labels?.pages.filter((p) => p.textPlacement === key && p.type !== "cover").map((p) => p.page) ?? []
    return {
      comp,
      strategy: String(settingsFor(rec, { ...derived.current, composition: comp }).renderStrategy?.value),
      page: pages[0] ?? (comp === fact.value ? fact.evidencePages[0] : rec.readings?.questions?.answers.composition?.evidencePages[0]) ?? rec.previewPage,
      count: key && labels ? (labels.counts.placement[key] ?? 0) : 0,
    }
  }
  const a = side(fact.value)
  const b = side(String(fact.secondOpinion ?? fact.value))
  if (a.strategy !== b.strategy) return { sides: b.count > a.count ? [b, a] : [a, b], body, comparison: false }

  const allowed = strategiesFor(derived.effective.preset?.value)
  const alternate = allowed.find((id) => id !== a.strategy && TRAITS[id] && TRAITS[id].print !== TRAITS[a.strategy]?.print)
    ?? allowed.find((id) => id !== a.strategy && TRAITS[id])
  const alternative = { ...b, strategy: alternate ?? b.strategy, count: 0 }
  return { sides: [a, alternative] as [Side, Side], body, comparison: true }
}

function Thumb({ file, page, className }: { file: File | null | undefined; page: number; className?: string }) {
  const src = usePageThumb(file, page, 320)
  return (
    <span className={cn("relative block shrink-0 overflow-hidden rounded-[10px] bg-[var(--lc-stage,var(--muted))] ring-1 ring-black/5", className)}>
      {src ? <img src={src} alt="" className="block h-full w-full object-contain" /> : <span className="block h-full w-full animate-pulse" />}
      <span className="absolute left-1 top-1 rounded-full bg-black/60 px-1.5 text-[10px] font-semibold leading-4 text-white">
        <Trans>p. {page}</Trans>
      </span>
    </span>
  )
}

function Says({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 animate-in fade-in slide-in-from-bottom-2 duration-300 motion-reduce:animate-none">
      <span className="mt-1 flex w-10 shrink-0">
        <Assistant mood="idle" size={40} />
      </span>
      <div className="relative min-w-0 flex-1 rounded-[20px] bg-[var(--lc-bubble)] px-4 py-3.5 text-[16px] leading-[1.55] shadow-[var(--lc-shadow-bubble)] before:absolute before:-left-1 before:top-[18px] before:size-3 before:rotate-45 before:rounded-[2px] before:bg-[var(--lc-bubble)] before:content-[''] sm:px-5 lg:text-[17px]">{children}</div>
    </div>
  )
}

function Reply({ children, onEdit, disabled }: { children: ReactNode; onEdit: () => void; disabled: boolean }) {
  const { t } = useLingui()
  return (
    <div className="flex justify-end animate-in fade-in slide-in-from-bottom-1 duration-200 motion-reduce:animate-none">
      <button type="button" onClick={onEdit} disabled={disabled} title={t`Change this answer`} className="group inline-flex items-center gap-2 rounded-[18px] rounded-br-[6px] bg-[var(--lc-accent)] px-4 py-2 text-[15px] font-medium text-[var(--lc-accent-ink)] disabled:opacity-60">
        {children}
        <Pencil aria-hidden className="size-3.5 opacity-70 group-hover:opacity-100" />
      </button>
    </div>
  )
}

function Chip({ onClick, children, disabled }: { onClick: () => void; children: ReactNode; disabled: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="rounded-full border bg-background px-3 py-1.5 text-sm font-medium transition-colors hover:border-[var(--lc-accent)] disabled:opacity-60">
      {children}
    </button>
  )
}

export function LookDecision({ rec, chat, file, onConfirmationNeeded }: { rec: SetupRecommendation; chat: Answers; file: File | null | undefined; onConfirmationNeeded?: (needed: boolean) => void }) {
  const { i18n, t } = useLingui()
  const name = useName()
  const { sides, body, comparison } = useSides(rec, chat)
  const [a, b] = sides
  const ta = TRAITS[a.strategy]
  const tb = TRAITS[b.strategy]
  const [answers, setAnswers] = useState<Answer[]>([])
  const [choosing, setChoosing] = useState(false)
  const [typing, setTyping] = useState(false)

  useEffect(() => {
    if (!typing) return
    const timer = window.setTimeout(() => setTyping(false), WIZARD_TYPING_MS)
    return () => window.clearTimeout(timer)
  }, [typing])

  // Only questions that split these two, at most three.
  const splits = (k: "print" | "phone" | "ai" | "words") => !!ta && !!tb && ta[k] !== tb[k]
  const pool: QuestionId[] = [!comparison && splits("words") && "page", splits("phone") && "phone", splits("print") && "design", splits("ai") && "cost"].filter((q): q is QuestionId => !!q).slice(0, 3)

  // A side scores for each answer that asks for what it has; the book's own lean is half a point.
  const scoreOf = (list: Answer[]) => list.reduce((sum, x) => (x.pull ? sum + (x.pull.test(a.strategy) ? x.pull.weight : 0) - (x.pull.test(b.strategy) ? x.pull.weight : 0) : sum), a.count > b.count ? 0.5 : 0)
  const score = scoreOf(answers)
  // Two answers that agree are enough.
  const decided = answers.length >= pool.length || (answers.length >= 2 && Math.abs(score) >= 3)
  const next = decided || (typing && !choosing) ? null : pool[answers.length]
  const winner = score >= 0 ? a : b
  const alternative = winner === a ? b : a
  const shown = decided && !typing ? winner : null
  const locked = rec.lockedSettings.includes("renderStrategy")
  const selected = chat.confirmedRenderStrategy
  const needsConfirmation = !locked && !selected

  useLayoutEffect(() => {
    onConfirmationNeeded?.(needsConfirmation)
    return () => onConfirmationNeeded?.(false)
  }, [needsConfirmation, onConfirmationNeeded])

  function confirmLayout(id: string) {
    if (locked || selected === id) return
    chat.override("renderStrategy", id)
    chat.confirmRenderStrategy(id)
  }

  const thread = useRef<HTMLDivElement>(null)
  const followLatest = useRef(true)
  const choicesHeading = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    const panel = thread.current
    const scroller = panel?.closest<HTMLElement>("[data-gd-scroller]")
    const footer = panel?.closest("section")?.querySelector<HTMLElement>(".gd-bar")
    if (!panel || !scroller || !footer) return

    const fit = () => {
      const panelBounds = panel.getBoundingClientRect()
      const zoom = panelBounds.width / panel.offsetWidth || 1
      const footerTop = footer.getBoundingClientRect().top
      const height = (footerTop - panelBounds.top) / zoom - scroller.scrollTop
      panel.style.minHeight = `${Math.max(0, height)}px`
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(scroller)
    observer.observe(footer)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const scroller = thread.current?.closest<HTMLElement>("[data-gd-scroller]")
    if (!scroller) return
    const rememberPosition = () => {
      followLatest.current = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 64
    }
    scroller.addEventListener("scroll", rememberPosition, { passive: true })
    return () => scroller.removeEventListener("scroll", rememberPosition)
  }, [])

  useEffect(() => {
    if (choosing && !typing) choicesHeading.current?.focus({ preventScroll: true })
  }, [choosing, typing])

  const answer = (q: QuestionId, value: string, pull: Pull) => {
    followLatest.current = true
    setTyping(true)
    chat.clearRenderConfirmation()
    setAnswers((list) => [...list, { q, value, pull }])
  }
  const editFrom = (i: number) => {
    setChoosing(false)
    chat.clearRenderConfirmation()
    setAnswers((list) => list.slice(0, i))
    live.clearAfter(i)
  }

  const has = (k: "print" | "phone" | "ai") => (s: string) => !!TRAITS[s]?.[k]
  const not = (k: "print" | "phone" | "ai") => (s: string) => !!TRAITS[s] && !TRAITS[s]![k]
  const words = (w: "in-art" | "beside" | "text") => (s: string) => TRAITS[s]?.words === w
  // The page to look at: one of the kind the second reading saw (the one in doubt).
  const askPage = b.page

  const question = (q: QuestionId): { says: ReactNode; options: { value: string; label: ReactNode; pull: Pull }[]; picture?: ReactNode } => {
    if (q === "page")
      return {
        says: <Trans>First, look at page {askPage} of your book. Are its words part of the picture?</Trans>,
        picture: <Thumb file={file} page={askPage} className="mt-3 h-[150px] w-[112px]" />,
        options: [
          { value: "in-art", label: <Trans>Yes, drawn into it</Trans>, pull: { test: words("in-art"), weight: 2 } },
          { value: "beside", label: <Trans>No, they sit beside it</Trans>, pull: { test: words("beside"), weight: 2 } },
          { value: "text", label: <Trans>It&apos;s mostly words</Trans>, pull: { test: words("text"), weight: 2 } },
          { value: "unsure", label: <Trans>Not sure</Trans>, pull: null },
        ],
      }
    if (q === "phone")
      return {
        says: <Trans>Will most people read it on a phone?</Trans>,
        options: [
          { value: "phone", label: <Trans>Yes, mostly phones</Trans>, pull: { test: has("phone"), weight: 1 } },
          { value: "big", label: <Trans>No, bigger screens</Trans>, pull: { test: not("phone"), weight: 1 } },
          { value: "both", label: <Trans>Both</Trans>, pull: null },
        ],
      }
    if (q === "design")
      return {
        says: <Trans>How much does the printed design matter?</Trans>,
        options: [
          { value: "same", label: <Trans>It must look the same</Trans>, pull: { test: has("print"), weight: 1 } },
          { value: "reading", label: <Trans>Easy reading matters more</Trans>, pull: { test: not("print"), weight: 1 } },
        ],
      }
    return {
      says: <Trans>Is it fine if the AI takes longer and the AI service may charge for it?</Trans>,
      options: [
        { value: "ok", label: <Trans>Yes, that&apos;s fine</Trans>, pull: { test: has("ai"), weight: 1 } },
        { value: "free", label: <Trans>I&apos;d rather keep it quick and free</Trans>, pull: { test: not("ai"), weight: 1 } },
      ],
    }
  }

  // Why the result: the answers that pointed to it, in the user's own words.
  const because = shown
    ? answers
        .filter((x) => x.pull?.test(shown.strategy))
        .map((x) => question(x.q).options.find((o) => o.value === x.value)?.label)
        .filter(Boolean)
    : []
  const best = (s: Side) => (LAYOUT_AT_A_GLANCE[s.strategy] ? i18n._(LAYOUT_AT_A_GLANCE[s.strategy]!.best) : "")
  const supported = Object.keys(TRAITS)
  const allowed = strategiesFor(chat.derived?.effective.preset?.value).filter((id) => supported.includes(id))
  const candidates = sides.filter((side, index) => allowed.includes(side.strategy) &&
    sides.findIndex((candidate) => candidate.strategy === side.strategy) === index)
  const at = shown ? LAYOUT_AT_A_GLANCE[shown.strategy] : null
  const live = useLookChat({
    rec,
    allowed,
    layoutNames: Object.fromEntries(supported.map((id) => [id, name(id)])),
    candidates: candidates.map((side) => ({ id: side.strategy, pages: comparison || !rec.readings?.labels ? null : side.count })),
    answers: answers.map(({ q, value }) => ({ question: q, answer: value })),
  }, answers.length + Number(choosing), typing)
  const turnsAfter = (index: number) => (
    <LookChatTurns index={index} chat={live} name={name}
      selected={selected ?? ""}
      onSelect={confirmLayout}
      allowed={allowed} locked={locked}
      assistant={(content) => <Says>{content}</Says>} />
  )

  useLayoutEffect(() => {
    if (!followLatest.current || (!answers.length && !choosing && !live.turns.length)) return
    const scroller = thread.current?.closest<HTMLElement>("[data-gd-scroller]")
    if (scroller) scroller.scrollTop = scroller.scrollHeight
  }, [answers.length, choosing, live.turns, typing])

  return (
    <div ref={thread} data-chat-style="bubbles" className="mx-auto flex w-full max-w-[760px] flex-col gap-3">
      <h2 id="gd-layout" className="sr-only">
        <Trans>How should the pages look on screen?</Trans>
      </h2>
      <div role="log" aria-label={t`How should the pages look on screen?`} className="flex flex-col gap-3">
        <Says>
          <p>
            {comparison ? (
              <Trans>I read your PDF and found two ways to show the pages. Here’s how they compare.</Trans>
            ) : (
              <Trans>I read your PDF. The words and pictures are arranged differently across the book, so I’m weighing these two layouts.</Trans>
            )}
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {sides.map((s) => (
              <div key={`${s.comp}-${s.strategy}`} className="flex min-w-0 flex-col items-start gap-3 rounded-[14px] bg-[var(--lc-stage,var(--muted))] p-4">
                <span className="block h-[76px] w-[112px] max-w-full shrink-0">{layoutArt(s.strategy)}</span>
                <span className="flex min-w-0 flex-col">
                  <span className="text-base font-semibold leading-tight">{name(s.strategy)}</span>
                  <span className="text-sm leading-snug text-[var(--lc-muted)]">
                    <Trans>Best for: {best(s)}</Trans>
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
              <Reply disabled={live.busy} onEdit={() => editFrom(i)}>{qd.options.find((o) => o.value === x.value)?.label}</Reply>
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
                  {!choosing && (
                    <div role="group" aria-label={t`Your answer`} className="mt-3 flex flex-wrap gap-2">
                      {qd.options.map((o) => (
                        <Chip key={o.value} disabled={live.busy} onClick={() => answer(next, o.value, o.pull)}>
                          {o.label}
                        </Chip>
                      ))}
                      {!locked && (
                        <Chip disabled={live.busy} onClick={() => {
                          followLatest.current = true
                          setChoosing(true)
                          setTyping(true)
                        }}>
                          <Trans>I know which one I want</Trans>
                        </Chip>
                      )}
                    </div>
                  )}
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
              <strong className="font-semibold">
                <Trans>I&apos;d go with {name(shown.strategy)}</Trans>
              </strong>
              {because.length > 0 ? (
                <>
                  {" "}
                  <Trans>because you said:</Trans> {because.map((l, i) => <span key={i}>{i > 0 && ", "}“{l}”</span>)}.
                </>
              ) : comparison ? "." : (
                <>
                  {" "}
                  <Trans>since it fits more of your pages ({shown.count} of {body}).</Trans>
                </>
              )}{" "}
              {at && i18n._(at.phone)}
            </p>
            <div className="mt-3 flex min-w-0 flex-col items-start gap-3 rounded-[14px] bg-[var(--lc-stage,var(--muted))] p-4">
              <span className="block h-[52px] w-[72px] shrink-0">{layoutArt(shown.strategy)}</span>
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-[15.5px] font-semibold leading-tight">{name(shown.strategy)}</span>
                <span className="flex flex-wrap items-center gap-2 text-[12.5px] text-[var(--lc-muted)]">
                  <MethodTag strategy={shown.strategy} />
                  <Trans>You can change it later</Trans>
                </span>
              </span>
            </div>
            {!locked && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button type="button" aria-pressed={selected === shown.strategy} onClick={() => confirmLayout(shown.strategy)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--lc-accent)] px-3 py-2 text-sm font-semibold text-[var(--lc-accent-ink)] aria-pressed:opacity-75">
                  <Check aria-hidden className={cn("size-4 shrink-0", selected !== shown.strategy && "invisible")} />
                  <span><Trans>Use {name(shown.strategy)}</Trans></span>
                </button>
                <button type="button" aria-pressed={selected === alternative.strategy} onClick={() => confirmLayout(alternative.strategy)}
                  className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-medium hover:bg-muted aria-pressed:border-[var(--lc-accent)]">
                  {selected === alternative.strategy ? <Check aria-hidden className="size-4 shrink-0" /> : <ArrowLeftRight aria-hidden className="size-4 shrink-0" />}
                  <span><Trans>Use {name(alternative.strategy)} instead</Trans></span>
                </button>
              </div>
            )}
          </Says>
        )}
        {shown && turnsAfter(answers.length)}
        {choosing && (
          <>
            <p className="ml-auto max-w-[85%] rounded-[18px] rounded-br-[6px] bg-[var(--lc-accent)] px-4 py-2 text-[15px] text-[var(--lc-accent-ink)]">
              <Trans>I know which one I want</Trans>
            </p>
            {!typing && <Says>
              <p ref={choicesHeading} tabIndex={-1}><Trans>Which layout would you like to use?</Trans></p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {candidates.map((side) => (
                  <button key={side.strategy} type="button" aria-pressed={selected === side.strategy}
                    onClick={() => confirmLayout(side.strategy)}
                    className="flex min-w-0 flex-col items-start gap-3 rounded-xl border bg-background p-4 text-left hover:border-[var(--lc-accent)] aria-pressed:border-[var(--lc-accent)]">
                    <span aria-hidden className="block h-[76px] w-[112px] max-w-full shrink-0">{layoutArt(side.strategy)}</span>
                    <span className="min-w-0">
                      <span className="block text-base font-semibold leading-tight">{name(side.strategy)}</span>
                      <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{best(side)}</span>
                    </span>
                  </button>
                ))}
              </div>
            </Says>}
            {turnsAfter(answers.length + 1)}
          </>
        )}
        {typing && <Says><WizardTyping /></Says>}
      </div>
      <LookChatComposer chat={live} onSend={() => { followLatest.current = true }} />
    </div>
  )
}
