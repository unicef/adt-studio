import { useMemo, useState } from "react"
import type { SetupBookFactId, SetupChatAnswer, SetupFact, SetupRecommendation, SetupSettingId } from "@adt/types"
import type { ChatAnswer } from "../check/screens/LookDecision/decide"
import { askedFacts, fitPreset, genreFor, proposedAnswers, settingsChangedBy, settingsFor, type FactAnswers } from "../../engine/answers"

export type Source = "ai" | "asked" | "changed"
type LookChatState = { answers: ChatAnswer[]; choosing: boolean }
const EMPTY_LOOK_CHAT: LookChatState = { answers: [], choosing: false }
const NO_TURNS: LookTurn[] = []
export type LookTurn = { question: string; position: number; response?: SetupChatAnswer }
type SettingValue = string | boolean
/** `asked` only grows: questions cleared off screen (an answer edited) still count toward the limit. */
type LookState = { recommendationId: string; confirmed: string | null; chat: LookChatState; turns: LookTurn[]; asked: number }

/**
 * What the user has said about one engine answer: answers to the questions it
 * asked, "skip to settings", and settings changed by hand. Everything shown is derived from these
 * and the engine's rulebook (`settingsByFacts`), so changing an earlier answer just re-derives.
 */
export function useAnswers(rec: SetupRecommendation | null) {
  const [answers, setAnswers] = useState<Partial<FactAnswers>>({})
  const [look, setLook] = useState<LookState | null>(null)
  const [skipped, setSkipped] = useState<SetupBookFactId[]>([])
  const [overrides, setOverrides] = useState<Partial<Record<SetupSettingId, SettingValue>>>({})

  const derived = useMemo(() => {
    if (!rec) return null
    const asked = askedFacts(rec)
    const proposed = proposedAnswers(rec)
    const current: FactAnswers = { ...proposed, ...answers }
    const pending = asked.find((f) => !(f.id in answers)) ?? null
    const fromAnswers = settingsFor(rec, current)
    // The split is asked only for a School book, so a pick made there doesn't follow the book into another kind.
    const { sectioningMode: _, ...rest } = overrides
    const kept = (overrides.preset ?? fromAnswers.preset?.value) === "textbook" ? overrides : rest
    const effective = fitPreset({ ...fromAnswers, ...Object.fromEntries(Object.entries(kept).map(([id, value]) => [id, { value, rule: "user" }])) })
    const source = (id: SetupSettingId): Source => {
      if (effective[id]?.value !== fromAnswers[id]?.value) return "changed"
      if (fromAnswers[id]?.value !== rec.settings[id]?.value) return "asked"
      return "ai"
    }
    return { asked, proposed, current, pending, fromAnswers, effective, source }
  }, [rec, answers, overrides])

  // The one staleness rule: what was kept for another reading reads as empty, and a change to it starts afresh.
  const forRec = look && look.recommendationId === rec?.id ? look : null
  const updateLook = (change: (current: LookState) => LookState) => {
    if (!rec) return
    const id = rec.id
    setLook((previous) => change(previous && previous.recommendationId === id ? previous : { recommendationId: id, confirmed: null, chat: EMPTY_LOOK_CHAT, turns: NO_TURNS, asked: 0 }))
  }

  /** A newer answer wins over a hand change to the settings it moves. */
  const answer = (fact: SetupBookFactId, value: string) => {
    if (rec && derived) {
      const moved = settingsChangedBy(rec, derived.current, fact, value)
      if (moved.length) setOverrides((o) => Object.fromEntries(Object.entries(o).filter(([id]) => !moved.includes(id as SetupSettingId))))
    }
    setAnswers((a) => ({ ...a, [fact]: value }))
  }

  return {
    derived,
    confirmedRenderStrategy: forRec?.confirmed != null && forRec.confirmed === derived?.effective.renderStrategy?.value ? forRec.confirmed : null,
    confirmRenderStrategy: (strategy: string) => updateLook((current) => ({ ...current, confirmed: strategy })),
    lookChat: forRec?.chat ?? EMPTY_LOOK_CHAT,
    setLookChat: (chat: LookChatState) => updateLook((current) => ({ ...current, chat })),
    lookTurns: forRec?.turns ?? NO_TURNS,
    lookQuestionsAsked: forRec?.asked ?? 0,
    /** `asked`: +1 per question sent, minus those that got no answer; they don't count toward the limit. */
    updateLookTurns: (update: (turns: LookTurn[]) => LookTurn[], { asked = 0 }: { asked?: number } = {}) =>
      updateLook((current) => ({ ...current, turns: update(current.turns), asked: Math.max(0, current.asked + asked) })),
    answers,
    skipped,
    overrides,
    answer,
    /** Takes the engine's own guess for every question not answered yet. */
    skipRest: (facts: SetupFact[]) => {
      setSkipped(facts.map((f) => f.id))
      setAnswers((a) => ({ ...Object.fromEntries(facts.map((f) => [f.id, f.value])), ...a }))
    },
    /**
     * A hand change to one setting. The preset is the rulebook's answer to the genre fact (one to
     * one), so changing it answers that fact instead and the rulebook works out the rest.
     */
    override: (id: SetupSettingId, value: SettingValue) => {
      const genre = id === "preset" ? genreFor(value) : null
      if (genre) {
        setOverrides((o) => {
          const { preset: _, ...rest } = o
          return rest
        })
        return answer("genre", genre)
      }
      setOverrides((o) => {
        const next = { ...o, [id]: value }
        // Picking the rulebook's own value again is not a change.
        if (derived && derived.fromAnswers[id]?.value === value) delete next[id]
        return next
      })
    },
    reset: () => {
      setLook(null)
      setAnswers({})
      setSkipped([])
      setOverrides({})
    },
  }
}

export type Answers = ReturnType<typeof useAnswers>
export type Derived = NonNullable<Answers["derived"]>
