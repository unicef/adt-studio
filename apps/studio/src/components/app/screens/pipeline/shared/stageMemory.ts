import { STAGE_ORDER } from "@adt/types"

/**
 * The last run state seen for each stage of a book, so a loader drawn before the status arrives (boot,
 * slow API) can pick the right frame: the not-run settings + canvas frame for a stage that never ran,
 * the results skeleton for one that did. Never shows a results skeleton for a stage known to be idle.
 */
const KEY = "adt.stage-state."

/** Dock slugs whose run state lives under another pipeline stage name. */
const STAGE_OF: Partial<Record<string, string>> = { validation: "package" }

export function rememberStageStates(label: string, stages: Record<string, string>): void {
  try {
    localStorage.setItem(KEY + label, JSON.stringify(stages))
  } catch {
    return
  }
}

/** From the book list (known before a book opens): completed stages are "done", the rest "idle", unless the full status is already remembered. */
export function rememberCompletedStages(label: string, completed: readonly string[]): void {
  try {
    const current = localStorage.getItem(KEY + label)
    const stages: Record<string, string> = current ? (JSON.parse(current) as Record<string, string>) : {}
    for (const stage of STAGE_ORDER) {
      if (completed.includes(stage)) stages[stage] = "done"
      else if (stages[stage] === undefined || stages[stage] === "done") stages[stage] = "idle"
    }
    localStorage.setItem(KEY + label, JSON.stringify(stages))
  } catch {
    return
  }
}

export function rememberedStageState(label: string, slug: string): string | null {
  try {
    const raw = localStorage.getItem(KEY + label)
    if (!raw) return null
    const stages = JSON.parse(raw) as Record<string, unknown>
    const value = stages[STAGE_OF[slug] ?? slug]
    return typeof value === "string" ? value : null
  } catch {
    return null
  }
}

/**
 * Whether a stage in this state shows its not-run screen (settings + canvas) rather than results.
 * Unknown (never seen this book) counts as "has results": that is the common case for a loader.
 */
export function isNotRunState(state: string | null | undefined): boolean {
  return state === "idle" || state === "queued"
}

/** Stages whose screen is their landing until they have output (Sign language: an upload screen; `stageShape`). */
export function alwaysLanding(slug: string): boolean {
  return slug === "sign-language"
}

export function stageStateKey(slug: string): string {
  return STAGE_OF[slug] ?? slug
}

/** Stages with a not-run screen (settings + canvas); Storyboard's lives in the workspace. */
export const LANDING_SLUGS = new Set(["extract", "sectioning", "captions", "quizzes", "glossary", "toc", "easy-read", "translate", "speech", "sign-language", "validation"])

/** Boot (no data yet): whether this stage should load with the not-run frame. */
export function bootNotRun(label: string, slug: string): boolean {
  if (alwaysLanding(slug)) return true
  if (slug !== "storyboard" && !LANDING_SLUGS.has(slug)) return false
  return isNotRunState(rememberedStageState(label, slug))
}

const OUTPUT_KEY = "adt.stage-output."

/**
 * What a stage showed the last time it was open in this profile: results, or nothing (not run, found nothing).
 * `stageShape` uses it while the output is not fetched yet, so a re-run of a stage with results, or a stage that
 * found nothing, opens on the right frame instead of a guess.
 */
export function rememberStageOutput(label: string, slug: string, output: "results" | "empty"): void {
  try {
    const raw = localStorage.getItem(OUTPUT_KEY + label)
    const seen: Record<string, string> = raw ? (JSON.parse(raw) as Record<string, string>) : {}
    if (seen[slug] === output) return
    seen[slug] = output
    localStorage.setItem(OUTPUT_KEY + label, JSON.stringify(seen))
  } catch {
    return
  }
}

export function rememberedStageOutput(label: string, slug: string): "results" | "empty" | null {
  try {
    const raw = localStorage.getItem(OUTPUT_KEY + label)
    const value = raw ? (JSON.parse(raw) as Record<string, unknown>)[slug] : null
    return value === "results" || value === "empty" ? value : null
  } catch {
    return null
  }
}

const RUN_STATES = new Set(["idle", "queued", "running", "done", "error"])

/**
 * The stage states to draw while the live status is still loading: the ones remembered for this book (the dock's
 * badges, its highlight and the Storyboard entry are then right from the first frame of a reload, instead of every
 * stage reading "not run" first); the live ones as soon as they are known.
 */
export function withRememberedStates<S extends string>(label: string, live: (stage: string) => S, loading: boolean): (stage: string) => S {
  if (!loading) return live
  return (stage) => {
    const remembered = rememberedStageState(label, stage)
    return remembered !== null && RUN_STATES.has(remembered) ? (remembered as S) : live(stage)
  }
}

const NOTICE_KEY = "adt.stage-notice."

/**
 * Whether a page-by-page step showed its notice row ("needs AI access", a failed run, an old version) the last time it
 * was open, so its placeholder keeps that row's place instead of the row pushing the screen down when it loads.
 */
export function rememberStageNotice(label: string, slug: string, shown: boolean): void {
  try {
    const raw = localStorage.getItem(NOTICE_KEY + label)
    const seen: Record<string, boolean> = raw ? (JSON.parse(raw) as Record<string, boolean>) : {}
    if (seen[slug] === shown) return
    seen[slug] = shown
    localStorage.setItem(NOTICE_KEY + label, JSON.stringify(seen))
  } catch {
    return
  }
}

export function rememberedStageNotice(label: string, slug: string): boolean {
  try {
    const raw = localStorage.getItem(NOTICE_KEY + label)
    return raw ? (JSON.parse(raw) as Record<string, unknown>)[slug] === true : false
  } catch {
    return false
  }
}

/** The book of the screen being opened, from the path (`/pipeline/<label>/…`), for placeholders drawn before any data. */
export function bookOfPath(pathname: string): string {
  const segment = pathname.split("/")[2] ?? ""
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}
