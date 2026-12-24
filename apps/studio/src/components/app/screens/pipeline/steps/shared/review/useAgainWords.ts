import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import type { StageName } from "@adt/types"

export type AgainStage = Extract<StageName, "captions" | "easy-read" | "translate" | "speech">

export interface AgainWords {
  /** "Describing 3 pictures", for the meter. */
  making: (count: number) => string
  /** "All 11 descriptions were made from the pictures as they are now. …" */
  upToDate: (count: number) => string
  /** "To redo one item, use Describe again on it." */
  one: string
}

/** What "… again" says about the work of the four steps whose items the server checks one by one. */
export function useAgainWords(stage: AgainStage): AgainWords {
  const { t } = useLingui()
  // The macro does not see a `t` inside another one: a name goes in a constant first.
  switch (stage) {
    case "captions": {
      const again = t`Describe again`
      return {
        making: (count) => t`${plural(count, { one: "Describing # picture", other: "Describing # pictures" })}`,
        upToDate: (count) =>
          t`${plural(count, { one: "The description was made from the picture as it is now.", other: "All # descriptions were made from the pictures as they are now." })} Running again would give the same result.`,
        one: t`To redo one item, use ${again} on it.`,
      }
    }
    case "easy-read": {
      const again = t`Write again`
      return {
        making: (count) => t`${plural(count, { one: "Writing # text", other: "Writing # texts" })}`,
        upToDate: (count) =>
          t`${plural(count, { one: "The text was written from the book as it is now.", other: "All # texts were written from the book as it is now." })} Running again would give the same result.`,
        one: t`To redo one item, use ${again} on it.`,
      }
    }
    case "translate": {
      const again = t`Translate again`
      return {
        making: (count) => t`${plural(count, { one: "Translating # text", other: "Translating # texts" })}`,
        upToDate: (count) =>
          t`${plural(count, { one: "The translation was made from the text as it is now.", other: "All # translations were made from the texts as they are now." })} Running again would give the same result.`,
        one: t`To redo one item, use ${again} on it.`,
      }
    }
    case "speech": {
      const again = t`Make audio again`
      return {
        making: (count) => t`${plural(count, { one: "Making # clip", other: "Making # clips" })}`,
        upToDate: (count) => t`${plural(count, { one: "The clip matches its text.", other: "All # clips match their texts." })} Running again would give the same result.`,
        one: t`To redo one item, use ${again} on it.`,
      }
    }
  }
}
