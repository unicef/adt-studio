import type { SetupFact, SetupRecommendation } from "@adt/types"
import { settingsFor, type FactAnswers } from "../../engine/answers"

/**
 * Exercises asked as Yes or No. The engine answers none / some / many, and "some" turns activities
 * on only when the book's text shows places to answer; that only weighs the engine's own guess. A
 * person's Yes always turns activities on: Yes is the engine's answer when that already does, else
 * "many". The pick shown, and the engine's recommendation, follow whether activities are on.
 */
export function exercisesYesNo(rec: SetupRecommendation, fact: SetupFact, current: FactAnswers): { order: string[]; chosen: string; guess: string } {
  const on = (value: string) => settingsFor(rec, { ...current, exercises: value }).activitiesGenerator?.value === true
  const now = current.exercises ?? fact.value
  // A kind of book that makes no activities (a story book): Yes and No just say whether there are exercises.
  if (!on("many")) {
    const yes = now !== "none" ? now : fact.value !== "none" ? fact.value : "many"
    return { order: [yes, "none"], chosen: now === "none" ? "none" : yes, guess: fact.value === "none" ? "none" : yes }
  }
  const yes = now !== "none" && on(now) ? now : fact.value !== "none" && on(fact.value) ? fact.value : "many"
  return { order: [yes, "none"], chosen: on(now) ? yes : "none", guess: on(fact.value) ? yes : "none" }
}
