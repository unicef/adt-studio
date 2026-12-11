import { api } from "@/api/client"

/**
 * The output query of the stages whose results screen has a rail (R01, round 2): their stage can read
 * "idle" while results exist (an imported book, an interrupted run, a task-run check), so the loader can't
 * tell results from not-run by the status alone. The step route prefetches this query and the boot
 * frame reads it, so the first frame drawn is the one that stays (no rail popping in ~1 s later).
 */
export interface StageOutputQuery {
  queryKey: readonly unknown[]
  queryFn: () => Promise<unknown>
  hasOutput: (data: unknown) => boolean
}

/** The stages that have an output query (`stageOutputQuery`). */
export const STAGE_OUTPUT_SLUGS = ["easy-read", "validation", "translate", "speech", "quizzes"] as const

export function stageOutputQuery(label: string, slug: string): StageOutputQuery | null {
  switch (slug) {
    case "easy-read":
      return {
        queryKey: ["books", label, "easy-read"],
        queryFn: () => api.getEasyRead(label),
        hasOutput: (data) => ((data as { blocks?: unknown[] } | null)?.blocks?.length ?? 0) > 0,
      }
    case "validation":
      return {
        queryKey: ["debug", "accessibility", label],
        queryFn: () => api.getAccessibilityAssessment(label),
        hasOutput: (data) => !!(data as { assessment?: unknown } | null)?.assessment,
      }
    case "translate":
      return {
        queryKey: ["books", label, "text-catalog"],
        queryFn: () => api.getTextCatalog(label),
        hasOutput: (data) => ((data as { entries?: unknown[] } | null)?.entries?.length ?? 0) > 0,
      }
    case "speech":
      return {
        queryKey: ["books", label, "tts"],
        queryFn: () => api.getTTS(label),
        hasOutput: (data) => Object.values((data as { languages?: Record<string, { entries?: unknown[] }> } | null)?.languages ?? {}).some((language) => (language.entries?.length ?? 0) > 0),
      }
    // Quizzes read "idle" when questions are kept from an earlier run (the status has no output flag), so a first visit
    // would load on the not-run landing and swap to the questions; the boot frame waits for this query instead.
    case "quizzes":
      return {
        queryKey: ["books", label, "quizzes"],
        queryFn: () => api.getQuizzes(label),
        hasOutput: (data) => ((data as { quizzes?: { quizzes?: unknown[] } | null } | null)?.quizzes?.quizzes?.length ?? 0) > 0,
      }
    default:
      return null
  }
}
