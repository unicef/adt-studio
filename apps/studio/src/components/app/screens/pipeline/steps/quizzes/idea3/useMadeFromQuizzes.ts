import { useMemo } from "react"
import { useLingui } from "@lingui/react/macro"
import type { OutputStatus } from "@adt/types"
import { useOutputs } from "@/hooks/use-outputs"
import type { ListedQuiz } from "../useQuizList"

/** Which of translations and audio exist for the texts of these quizzes (`qz003_que`, `qz003_o1`…). */
export function madeFromQuizzes(outputs: readonly OutputStatus[], quizIds: readonly string[]) {
  const ids = new Set(quizIds)
  const has = (kind: OutputStatus["identity"]["kind"]) => outputs.some(({ identity, usable, excluded }) => identity.kind === kind && usable && !excluded && ids.has(identity.id.split("_")[0]))
  return { translations: has("translation"), audio: has("audio") }
}

/**
 * What writing the quizzes again costs in later steps, or null. The server gives every rewritten quiz a new id, also
 * when its words stay the same, so the translations and audio made for the old one no longer count.
 */
export function useMadeFromQuizzes(label: string, quizzes: readonly ListedQuiz[]): string | null {
  const { t } = useLingui()
  const { data } = useOutputs(label)
  const { translations, audio } = useMemo(
    () => madeFromQuizzes(data?.outputs ?? [], quizzes.filter(({ quiz }) => quiz.source === "ai").map(({ quiz }) => quiz.quizId)),
    [data, quizzes],
  )
  if (translations && audio) return t`The quizzes written again already have translations and audio. The new ones need theirs made again, in Languages and Read aloud.`
  if (translations) return t`The quizzes written again already have translations. The new ones need theirs made again, in Languages.`
  if (audio) return t`The quizzes written again already have audio. The new ones need theirs made again, in Read aloud.`
  return null
}
