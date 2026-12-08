import type { SetupChatLayoutId, SetupRecommendation, SetupTextPlacement } from "@adt/types"
import { factsThatMatter, settingsFor, strategiesFor, type FactAnswers } from "../../../../engine/answers"
import { usesAI } from "../../../shared/usesAI"

const PLACEMENT: Record<string, SetupTextPlacement> = { "text-in-art": "on-art", "text-beside-art": "beside-art", "text-mostly": "text-only" }

type Words = "in-art" | "beside" | "text"
/** Keyed by the chat's layout ids: a layout added to the chat's contract must be described here too. */
const TRAITS: Record<SetupChatLayoutId, { print: boolean; phone: boolean; words: Words }> = {
  fixed_layout: { print: true, phone: false, words: "in-art" },
  "llm-overlay": { print: true, phone: false, words: "in-art" },
  two_column_story: { print: false, phone: true, words: "beside" },
  single_column: { print: false, phone: true, words: "text" },
  llm: { print: false, phone: true, words: "text" },
}

export function isChatLayout(id: string): id is SetupChatLayoutId {
  return Object.hasOwn(TRAITS, id)
}

const traitsOf = (id: string) => (isChatLayout(id) ? TRAITS[id] : undefined)

export function chatLayouts(preset: unknown): SetupChatLayoutId[] {
  return strategiesFor(preset).filter(isChatLayout)
}

export function layoutAsked(rec: SetupRecommendation, current: FactAnswers): boolean {
  const fact = rec.facts.find((f) => f.id === "composition")
  return !!fact?.ask && !rec.lockedSettings.includes("renderStrategy") && factsThatMatter(rec, current).includes("composition")
}

export type Side = { comp: string; strategy: string; page: number; count: number }

/** When both readings lead to one layout (`comparison`), the other side is the closest layout across the printed-page divide. */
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
type Wants = { has: "print" | "phone" | "ai" } | { lacks: "print" | "phone" | "ai" } | { words: Words }
type Option = { value: string; wants: Wants | null; weight: number }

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

export function fits(strategy: string, q: QuestionId, value: string): boolean {
  const wants = QUESTIONS[q].find((o) => o.value === value)?.wants
  if (!wants) return false
  if ("words" in wants) return traitsOf(strategy)?.words === wants.words
  if ("has" in wants) return trait(strategy, wants.has) === true
  return trait(strategy, wants.lacks) === false
}

/** The page question needs two real readings, so a comparison skips it. */
export function questionsFor(a: string, b: string, comparison: boolean): QuestionId[] {
  const differ = (k: "print" | "phone" | "ai") => trait(a, k) !== null && trait(b, k) !== null && trait(a, k) !== trait(b, k)
  const ta = traitsOf(a)
  const tb = traitsOf(b)
  const words = ta && tb && ta.words !== tb.words
  return [!comparison && words && "page", differ("phone") && "phone", differ("print") && "design", differ("ai") && "cost"].filter(Boolean) as QuestionId[]
}

export type ChatAnswer = { q: QuestionId; value: string }

/** Above 0 leans toward `a`; the book's lean (half a point to the side with more pages) only breaks ties. */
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

export function decided(answers: ChatAnswer[], pool: QuestionId[], a: Side, b: Side): boolean {
  return answers.length >= pool.length || (answers.length >= 2 && Math.abs(scoreOf(answers, a, b).answered) >= 3)
}

export function winnerOf(answers: ChatAnswer[], a: Side, b: Side): Side {
  return scoreOf(answers, a, b).total >= 0 ? a : b
}
