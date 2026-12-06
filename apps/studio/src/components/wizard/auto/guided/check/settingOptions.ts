import type { SetupSettingId } from "@adt/types"
import type { LookOption } from "../shared/PreviewChoices"
import { lookOf } from "../shared/screens/look"
import type { Answers } from "../shared/useAnswers"

/**
 * The cards for one setting, in the order given (the screens put the engine's guess first, or keep
 * a fixed order): each drawn as the book would come out with that value, the guess marked, and
 * picking one a hand change to the setting (`chat.override`). `card` adds each card's words and pictures.
 */
export function settingOptions<V extends string>(chat: Answers, id: SetupSettingId, values: readonly V[], guess: string, card: (value: V) => Omit<LookOption, "value" | "look" | "guess">): { options: LookOption[]; onPick: (value: string) => void } {
  const effective = chat.derived!.effective
  return {
    options: values.map((value) => ({
      value,
      ...card(value),
      look: lookOf({ ...effective, [id]: { value, rule: "user" } }),
      guess: value === guess,
    })),
    onPick: (value) => chat.override(id, value),
  }
}
