import { useCallback } from "react"
import { createPersistentStore } from "@/hooks/create-persistent-store"

/**
 * Sectioning's checks (design §1.3, gap 3): a check is one question about one page. "Keep it out" changes no data,
 * so the answers live per browser (localStorage, per book) until there is a per-book review record — as Extract's
 * left-out review does.
 */
export type PartCheckKind = "out" | "none" | "other" | "failed"

/**
 * `kept`: the user said it is right as it is. `fixed`: an edit on the page answered it (a part put back, a kind
 * picked). `v` is the page's sectioning version when answered: a re-run makes a `kept` answer stale.
 */
export interface PartCheckAnswer {
  a: "kept" | "fixed"
  v: number | null
}

type BookAnswers = Record<string, PartCheckAnswer>

function isRecord(value: unknown): value is Record<string, BookAnswers> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export const CHECK_STORE_KEY = "adt.sectioning.checks"
const store = createPersistentStore<Record<string, BookAnswers>>(CHECK_STORE_KEY, {}, isRecord)

export const answerKey = (pageId: string, kind: PartCheckKind) => `${pageId}|${kind}`

export function usePartCheckAnswers(label: string) {
  const [all, setAll] = store.use()
  const answers = all[label] ?? EMPTY
  const setAnswer = useCallback(
    (pageId: string, kind: PartCheckKind, answer: PartCheckAnswer | null) =>
      setAll((previous) => {
        const book = { ...(previous[label] ?? {}) }
        if (answer) book[answerKey(pageId, kind)] = answer
        else delete book[answerKey(pageId, kind)]
        return { ...previous, [label]: book }
      }),
    [label, setAll],
  )
  /** Re-stamp a page's answers after the user's own save (a new version), so they stay valid. */
  const restamp = useCallback(
    (pageId: string, from: number | null, to: number | null) =>
      setAll((previous) => {
        const book = previous[label]
        if (!book) return previous
        let changed = false
        const next: BookAnswers = {}
        for (const [key, answer] of Object.entries(book)) {
          if (key.startsWith(`${pageId}|`) && answer.v === from && from !== to) {
            next[key] = { ...answer, v: to }
            changed = true
          } else next[key] = answer
        }
        return changed ? { ...previous, [label]: next } : previous
      }),
    [label, setAll],
  )
  return { answers, setAnswer, restamp }
}

const EMPTY: BookAnswers = {}
