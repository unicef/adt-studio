/**
 * The check model of Extract and Sectioning (extract-sectioning design §2.2). A check is one thing that needs a
 * yes or no from a person; everything else is a fact. One fixed order, because each step changes what the next one
 * sees: spreads → pictures → text → parts. A check is never a gate.
 */
export type CheckLens = "spreads" | "pictures" | "text" | "parts"
export type CheckStage = "extract" | "sectioning"

export interface SetupCheck {
  /** `lens:itemKey`. */
  id: string
  lens: CheckLens
  stage: CheckStage
  /** The item it is about: spread lead, picture key, page id. */
  itemKey: string
  pageId: string
  pageNumber: number
  done: boolean
}

export interface SetupChecksInput {
  spreads: ReadonlyArray<{ lead: number; pageId: string; pageNumber: number; done: boolean }>
  /** `null` while the left-out pictures are still being looked at (the count appears once, when complete). */
  pictures: ReadonlyArray<{ key: string; pageId: string; pageNumber: number; number: number; tier: "needed" | "look" | "right" | null; done: boolean }> | null
  textPages: ReadonlyArray<{ pageId: string; pageNumber: number; done: boolean }>
  /** `null` before Sectioning ran. */
  parts: ReadonlyArray<{ pageId: string; pageNumber: number; done: boolean }> | null
}

export interface LensChecks {
  open: number
  total: number
}

export interface SetupChecks {
  checks: SetupCheck[]
  /** Pictures are still being looked at: their checks are not in the list yet. */
  picturesPending: boolean
  byLens: Record<CheckLens, LensChecks>
  /** Open / total for one stage (or both). */
  count: (stage?: CheckStage) => LensChecks
  /** The first open check, from the start or after `afterId` (wrapping), in one stage or both. */
  nextOpen: (afterId?: string | null, stage?: CheckStage) => SetupCheck | null
}

const STAGE_OF: Record<CheckLens, CheckStage> = { spreads: "extract", pictures: "extract", text: "extract", parts: "sectioning" }
const TIER_RANK = { needed: 0, look: 1, right: 2 } as const

export function buildSetupChecks(input: SetupChecksInput): SetupChecks {
  const checks: SetupCheck[] = []
  const push = (lens: CheckLens, itemKey: string, pageId: string, pageNumber: number, done: boolean) =>
    checks.push({ id: `${lens}:${itemKey}`, lens, stage: STAGE_OF[lens], itemKey, pageId, pageNumber, done })

  for (const spread of [...input.spreads].sort((a, b) => a.lead - b.lead)) push("spreads", String(spread.lead), spread.pageId, spread.pageNumber, spread.done)
  const pictures = (input.pictures ?? [])
    .filter((picture) => picture.tier === "needed" || picture.tier === "look")
    .sort((a, b) => TIER_RANK[a.tier ?? "right"] - TIER_RANK[b.tier ?? "right"] || a.pageNumber - b.pageNumber || a.number - b.number)
  for (const picture of pictures) push("pictures", picture.key, picture.pageId, picture.pageNumber, picture.done)
  for (const page of [...input.textPages].sort((a, b) => a.pageNumber - b.pageNumber)) push("text", page.pageId, page.pageId, page.pageNumber, page.done)
  for (const page of [...(input.parts ?? [])].sort((a, b) => a.pageNumber - b.pageNumber)) push("parts", page.pageId, page.pageId, page.pageNumber, page.done)

  const byLens: Record<CheckLens, LensChecks> = { spreads: { open: 0, total: 0 }, pictures: { open: 0, total: 0 }, text: { open: 0, total: 0 }, parts: { open: 0, total: 0 } }
  for (const check of checks) {
    byLens[check.lens].total += 1
    if (!check.done) byLens[check.lens].open += 1
  }
  const count = (stage?: CheckStage) => {
    const list = stage ? checks.filter((check) => check.stage === stage) : checks
    return { open: list.filter((check) => !check.done).length, total: list.length }
  }
  const nextOpen = (afterId?: string | null, stage?: CheckStage) => {
    const list = stage ? checks.filter((check) => check.stage === stage) : checks
    const start = afterId ? list.findIndex((check) => check.id === afterId) + 1 : 0
    for (let step = 0; step < list.length; step++) {
      const check = list[(start + step) % list.length]
      if (!check.done) return check
    }
    return null
  }
  return { checks, picturesPending: input.pictures === null, byLens, count, nextOpen }
}
