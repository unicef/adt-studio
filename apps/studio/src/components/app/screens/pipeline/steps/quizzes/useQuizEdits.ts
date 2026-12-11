import { useCallback, useMemo } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { api, ApiError, type QuizOption, type QuizzesResponse } from "@/api/client"
import { useDocumentEdits } from "../shared/useDocumentEdits"
import { inDocOrder } from "./quizPages"
import { getQuizzes, quizKey, sameQuiz, setQuizzes, withOption, type QuizDoc, type QuizRow } from "./quizRows"

const setInDocOrder = (doc: QuizDoc, quizzes: QuizRow[]): QuizDoc => setQuizzes(doc, inDocOrder(doc.quizzes, quizzes))

/** After a save, edits still waiting are made against the version it wrote. */
const acknowledgeVersion = <G extends { baseVersion: number }>(guard: G, result: { version: number }): G => ({ ...guard, baseVersion: result.version })

export function useQuizEdits(label: string, data: QuizzesResponse | undefined, locked: boolean, accent: string, manualSave = false) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  // Edit guard: the quizzes' version when the first edit was made (useDocumentEdits captures it). The server rejects
  // a save made against an older one (409); the bar shows the error and Discard shows the newer one.
  const guard = useMemo(() => ({ baseVersion: data?.version ?? 0 }), [data?.version])
  const save = useCallback(
    async (next: QuizDoc, saveGuard: { baseVersion: number }) => {
      try {
        return await api.updateQuizzes(label, { ...next, ...saveGuard })
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) void queryClient.invalidateQueries({ queryKey: ["books", label, "quizzes"] })
        throw error
      }
    },
    [label, queryClient],
  )
  const afterSave = useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["books", label, "quizzes"] }),
        queryClient.invalidateQueries({ queryKey: ["books", label, "text-catalog"] }),
        queryClient.invalidateQueries({ queryKey: ["books", label, "step-status"] }),
      ]),
    [label, queryClient],
  )
  const noun = useMemo(() => ({ one: t`question`, other: t`questions` }), [t])

  const edits = useDocumentEdits<QuizDoc, QuizRow, { baseVersion: number }, { version: number }>({
    id: "quizzes",
    stage: "quizzes",
    doc: data?.quizzes,
    versionKey: `${data?.version ?? "none"}:${data?.historyVersion ?? "none"}`,
    getItems: getQuizzes,
    setItems: setInDocOrder,
    keyOf: quizKey,
    isEqual: sameQuiz,
    noun,
    guard,
    save,
    acknowledge: acknowledgeVersion,
    afterSave,
    locked,
    lockedReason: t`Wait for the quizzes to finish generating.`,
    accent,
    manualSave,
  })

  const { update } = edits
  const editQuiz = useCallback((key: string, patch: Partial<QuizRow>) => update(key, patch), [update])
  const editOption = useCallback(
    (key: string, optionIndex: number, patch: Partial<QuizOption>) => update(key, (quiz) => withOption(quiz, optionIndex, patch)),
    [update],
  )
  return { ...edits, editQuiz, editOption }
}

export type QuizEdits = ReturnType<typeof useQuizEdits>
