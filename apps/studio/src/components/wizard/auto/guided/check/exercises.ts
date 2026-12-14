import type { SetupFact, SetupRecommendation } from "@adt/types"
import { settingsFor, type FactAnswers } from "../../engine/answers"

/**
 * Exercises asked as Yes or No over the engine's none / some / many. "some" may leave activities
 * off, so a person's Yes maps to an answer that turns them on (else "many").
 */
export function exercisesYesNo(rec: SetupRecommendation, fact: SetupFact, current: FactAnswers): { order: string[]; chosen: string; guess: string } {
  const on = (value: string) => settingsFor(rec, { ...current, exercises: value }).activitiesGenerator?.value === true
  const now = current.exercises ?? fact.value
  if (!on("many")) {
    const yes = now !== "none" ? now : fact.value !== "none" ? fact.value : "many"
    return { order: [yes, "none"], chosen: now === "none" ? "none" : yes, guess: fact.value === "none" ? "none" : yes }
  }
  const yes = now !== "none" && on(now) ? now : fact.value !== "none" && on(fact.value) ? fact.value : "many"
  return { order: [yes, "none"], chosen: on(now) ? yes : "none", guess: on(fact.value) ? yes : "none" }
}
