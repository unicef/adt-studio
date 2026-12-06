import { useMemo, useState } from "react"
import type { SetupBookFactId, SetupChatAnswer, SetupFact, SetupRecommendation, SetupSettingId } from "@adt/types"
import type { ChatAnswer } from "../check/screens/LookDecision/decide"
import { askedFacts, fitPreset, genreFor, proposedAnswers, settingsChangedBy, settingsFor, type FactAnswers } from "../../engine/answers"

export type Source = "ai" | "asked" | "changed"
/** Where the Look chat is: its answers (question and answer ids) and whether the person chose a layout themselves. */
export type LookChatState = { answers: ChatAnswer[]; choosing: boolean }
const EMPTY_LOOK_CHAT: LookChatState = { answers: [], choosing: false }
const NO_TURNS: LookTurn[] = []
/** One free question to the assistant in the Look chat, asked after `position` answers, and its reply once it came. */
export type LookTurn = { question: string; position: number; response?: SetupChatAnswer }
export type SettingValue = string | boolean
/**
 * The Look chat for one reading: the layout the person confirmed, where the chat was (its answers,
 * and whether they chose a layout themselves), and its free questions. `asked` only grows: questions
 * cleared off screen (an answer edited) still count toward the limit.
 */
type LookState = { recommendationId: string; confirmed: string | null; chat: LookChatState; turns: LookTurn[]; asked: number }

/**
 * What the user has said about one engine answer: answers to the questions it
 * asked, "skip to settings", and settings changed by hand. Everything shown is derived from these
 * and the engine's rulebook (`settingsByFacts`), so changing an earlier answer just re-derives.
 */
export function useAnswers(rec: SetupRecommendation | null) {
  const [answers, setAnswers] = useState<Partial<FactAnswers>>({})
  // The Look chat, kept so going back to Look picks it up again; it belongs to one reading.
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
    const effective = fitPreset({ ...fromAnswers, ...Object.fromEntries(Object.entries(overrides).map(([id, value]) => [id, { value, rule: "user" }])) })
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
    /** The layout confirmed in the Look chat, while it is still the one the book gets. */
    confirmedRenderStrategy: forRec?.confirmed != null && forRec.confirmed === derived?.effective.renderStrategy?.value ? forRec.confirmed : null,
    confirmRenderStrategy: (strategy: string) => updateLook((current) => ({ ...current, confirmed: strategy })),
    lookChat: forRec?.chat ?? EMPTY_LOOK_CHAT,
    setLookChat: (chat: LookChatState) => updateLook((current) => ({ ...current, chat })),
    /** The free questions asked in the Look chat (they count toward its limit, so they outlive leaving Look). */
    lookTurns: forRec?.turns ?? NO_TURNS,
    /** How many free questions were asked about this reading, including any cleared off screen since. */
    lookQuestionsAsked: forRec?.asked ?? 0,
    /** `asked`: +1 for a question sent, minus the questions that got no answer (failed, or cut short by leaving Look): they don't count. */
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
