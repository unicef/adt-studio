import type { SetupChatLayoutId, SetupRecommendation, SetupTextPlacement } from "@adt/types"
import { factsThatMatter, settingsFor, strategiesFor, type FactAnswers } from "../../../../engine/answers"
import { usesAI } from "../../../shared/usesAI"

/**
 * The Look chat's rules, kept pure so they can be tested: which two layouts it is between, which
 * questions split them, how answers score, and when it has heard enough.
 */

/** Where the words sit, per composition answer, as the page-label reading says it. */
const PLACEMENT: Record<string, SetupTextPlacement> = { "text-in-art": "on-art", "text-beside-art": "beside-art", "text-mostly": "text-only" }

type Words = "in-art" | "beside" | "text"
/**
 * What each layout is like, for telling two apart (whether it uses the AI comes from `usesAI`). Keyed
 * by the chat's layout ids, so a layout added to the chat's contract must be described here too.
 */
const TRAITS: Record<SetupChatLayoutId, { print: boolean; phone: boolean; words: Words }> = {
  fixed_layout: { print: true, phone: false, words: "in-art" },
  "llm-overlay": { print: true, phone: false, words: "in-art" },
  two_column_story: { print: false, phone: true, words: "beside" },
  single_column: { print: false, phone: true, words: "text" },
  llm: { print: false, phone: true, words: "text" },
}

/** Whether the chat can talk about this layout. */
export function isChatLayout(id: string): id is SetupChatLayoutId {
  return Object.hasOwn(TRAITS, id)
}

const traitsOf = (id: string) => (isChatLayout(id) ? TRAITS[id] : undefined)

/** The layouts the chat can talk about for this preset. */
export function chatLayouts(preset: unknown): SetupChatLayoutId[] {
  return strategiesFor(preset).filter(isChatLayout)
}

/**
 * Whether the Look step is the chat: the engine is unsure where the words sit (it asked about
 * composition) and that still decides the layout for the current answers (it does for story books;
 * a school book or reference book has one layout whatever the composition).
 */
export function layoutAsked(rec: SetupRecommendation, current: FactAnswers): boolean {
  const fact = rec.facts.find((f) => f.id === "composition")
  return !!fact?.ask && !rec.lockedSettings.includes("renderStrategy") && factsThatMatter(rec, current).includes("composition")
}

/** One of the two layouts: the composition answer it comes from, a page that shows it, and how many pages read look like it. */
export type Side = { comp: string; strategy: string; page: number; count: number }

/**
 * The two layouts the chat is between: the ones the two readings lead to, the side with more pages
 * first. When both lead to the same layout (`comparison`), the other side is the closest layout
 * on the other side of the printed-page question.
 */
export function sidesOf(rec: SetupRecommendation, current: FactAnswers, preset: unknown): { sides: [Side, Side]; body: number; comparison: boolean } {
  const fact = rec.facts.find((f) => f.id === "composition")!
  const labels = rec.readings?.labels
  const body = labels ? Object.values(labels.counts.placement).reduce((a, b) => a + b, 0) : 0
  const side = (comp: string): Side => {
    const key = PLACEMENT[comp]
    const pages = labels?.pages.filter((p) => p.textPlacement === key && p.type !== "cover").map((p) => p.page) ?? []
    return {
      comp,
      strategy: String(settingsFor(rec, { ...current, composition: comp }).renderStrategy?.value),
      page: pages[0] ?? (comp === fact.value ? fact.evidencePages[0] : rec.readings?.questions?.answers.composition?.evidencePages[0]) ?? rec.previewPage,
      count: key && labels ? (labels.counts.placement[key] ?? 0) : 0,
    }
  }
  const a = side(fact.value)
  const b = side(String(fact.secondOpinion ?? fact.value))
  if (a.strategy !== b.strategy) return { sides: b.count > a.count ? [b, a] : [a, b], body, comparison: false }
  const allowed = chatLayouts(preset)
  const alternate = allowed.find((id) => id !== a.strategy && TRAITS[id].print !== traitsOf(a.strategy)?.print) ?? allowed.find((id) => id !== a.strategy)
  return { sides: [a, { ...b, strategy: alternate ?? b.strategy, count: 0 }], body, comparison: true }
}

export type QuestionId = "page" | "phone" | "design" | "cost"
/** What an answer asks for: a layout that has (or lacks) a trait, or one where the words sit a certain way. */
type Wants = { has: "print" | "phone" | "ai" } | { lacks: "print" | "phone" | "ai" } | { words: Words }
type Option = { value: string; wants: Wants | null; weight: number }

/** Each question's answers and what they pull toward. The page itself counts double. */
export const QUESTIONS: Record<QuestionId, Option[]> = {
  page: [
    { value: "in-art", wants: { words: "in-art" }, weight: 2 },
    { value: "beside", wants: { words: "beside" }, weight: 2 },
    { value: "text", wants: { words: "text" }, weight: 2 },
    { value: "unsure", wants: null, weight: 0 },
  ],
  phone: [
    { value: "phone", wants: { has: "phone" }, weight: 1 },
    { value: "big", wants: { lacks: "phone" }, weight: 1 },
    { value: "both", wants: null, weight: 0 },
  ],
  design: [
    { value: "same", wants: { has: "print" }, weight: 1 },
    { value: "reading", wants: { lacks: "print" }, weight: 1 },
  ],
  cost: [
    { value: "ok", wants: { has: "ai" }, weight: 1 },
    { value: "free", wants: { lacks: "ai" }, weight: 1 },
  ],
}

function trait(strategy: string, k: "print" | "phone" | "ai"): boolean | null {
  const traits = traitsOf(strategy)
  if (!traits) return null
  return k === "ai" ? usesAI(strategy) : traits[k]
}

/** Whether a layout is what this answer asks for. */
export function fits(strategy: string, q: QuestionId, value: string): boolean {
  const wants = QUESTIONS[q].find((o) => o.value === value)?.wants
  if (!wants) return false
  if ("words" in wants) return traitsOf(strategy)?.words === wants.words
  if ("has" in wants) return trait(strategy, wants.has) === true
  return trait(strategy, wants.lacks) === false
}

/** The questions that split these two layouts (at most the four there are), in order. The page question needs two real readings. */
export function questionsFor(a: string, b: string, comparison: boolean): QuestionId[] {
  const differ = (k: "print" | "phone" | "ai") => trait(a, k) !== null && trait(b, k) !== null && trait(a, k) !== trait(b, k)
  const ta = traitsOf(a)
  const tb = traitsOf(b)
  const words = ta && tb && ta.words !== tb.words
  return [!comparison && words && "page", differ("phone") && "phone", differ("print") && "design", differ("ai") && "cost"].filter(Boolean) as QuestionId[]
}

export type ChatAnswer = { q: QuestionId; value: string }

/**
 * Where the answers point: above 0 toward `a`, below toward `b`. The answers' own weight is
 * `answered`; the book's lean (half a point for the side with more pages) only breaks ties.
 */
export function scoreOf(answers: ChatAnswer[], a: Side, b: Side): { answered: number; total: number } {
  let answered = 0
  for (const x of answers) {
    const weight = QUESTIONS[x.q].find((o) => o.value === x.value)?.weight ?? 0
    if (fits(a.strategy, x.q, x.value)) answered += weight
    if (fits(b.strategy, x.q, x.value)) answered -= weight
  }
  const lean = a.count > b.count ? 0.5 : a.count < b.count ? -0.5 : 0
  return { answered, total: answered + lean }
}

/** Every question asked, or two answers that agree (3 points either way). */
export function decided(answers: ChatAnswer[], pool: QuestionId[], a: Side, b: Side): boolean {
  return answers.length >= pool.length || (answers.length >= 2 && Math.abs(scoreOf(answers, a, b).answered) >= 3)
}

/** The layout the answers lead to; with nothing to tell them apart, the side with more pages (or `a`). */
export function winnerOf(answers: ChatAnswer[], a: Side, b: Side): Side {
  return scoreOf(answers, a, b).total >= 0 ? a : b
}
