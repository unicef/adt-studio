import { STAGE_BY_NAME, type StageName } from "@adt/types"
import type { PageSummaryItem } from "@/api/client"
import { STEP_PREREQ } from "@/components/app/screens/pipeline/shared/stepPrereq"
import { isDockSlug } from "@/components/app/screens/pipeline/shared/dockSlugs"
import type { FaultScenario, FaultStatus } from "./simulate"
import type { VariantState } from "./variants"

export type FailSim = VariantState["failsim"]

/* eslint-disable lingui/no-unlocalized-strings -- simulated raw API errors (English, technical), shown only behind Details */
const FAILED_TEXT = "Simulated: the model returned a response that could not be parsed (invalid JSON at position 412)."
const BUSY_TEXT = "Simulated: 429 Too Many Requests (rate_limit_exceeded). Please retry after 20s."
const partialText = (ids: string[]) => ids.map((id) => `${id}: Simulated: 429 Too Many Requests (rate_limit_exceeded)`).join("\n")
/* eslint-enable lingui/no-unlocalized-strings */

/** The pipeline stage behind a lab step slug (Accessibility check runs as `package`). */
function stageOf(slug: string): StageName | null {
  if (slug === "validation") return "package"
  if (slug === "sign-language") return null
  return STAGE_BY_NAME[slug as StageName] ? (slug as StageName) : null
}

function stepsOf(stage: StageName): string[] {
  return STAGE_BY_NAME[stage].steps.map((step) => step.name)
}

/** Three real pages the stage works on, spread through the book (partial failures name real page ids). */
function pickPages(slug: string, pages: readonly PageSummaryItem[]): string[] {
  const pool = slug === "captions" ? pages.filter((page) => (page.keptImageCount ?? page.imageCount) > 0) : pages
  if (pool.length === 0) return []
  const picks = [Math.floor(pool.length * 0.3), Math.floor(pool.length * 0.6), pool.length - 1]
  return [...new Set(picks.map((index) => pool[Math.min(pool.length - 1, index)].pageId))]
}

/** The FaultScenario for one `failsim` kind on the open stage (failed-empty design §8.1). */
export function failScenario(book: string, slug: string, kind: Exclude<FailSim, "real">, pages: readonly PageSummaryItem[]): FaultScenario | null {
  const stage = stageOf(slug)
  if (!stage) return null
  const steps = stepsOf(stage)
  const last = steps[steps.length - 1]
  const all = (state: string) => Object.fromEntries(steps.map((step) => [step, state]))
  const failedSteps = { ...all("done"), [last]: "error" }
  // eslint-disable-next-line lingui/no-unlocalized-strings -- scenario key, not UI text
  const failKey = `${book}|${slug}|${kind}${kind === "partial" && pages.length > 0 ? "+ids" : ""}`
  const base = { kind: "fault" as const, book, origin: "failsim" as const, failKey, startedAt: Date.now() }
  const fail = (text: string): FaultStatus => ({ stages: { [stage]: "error" }, steps: failedSteps, stepErrors: { [last]: text }, error: text, runStatus: "failed" })
  switch (kind) {
    case "failed":
      return { ...base, status: fail(FAILED_TEXT) }
    case "busy":
      return { ...base, status: fail(BUSY_TEXT) }
    case "partial": {
      const ids = pickPages(slug, pages)
      return { ...base, status: fail(ids.length > 0 ? partialText(ids) : FAILED_TEXT) }
    }
    case "stopped":
      return { ...base, status: { stages: { [stage]: "idle" }, steps: { ...all("idle"), [steps[0]]: steps.length > 1 ? "done" : "idle" }, runStatus: "cancelled" } }
    case "nothing":
      return { ...base, status: { stages: { [stage]: "done" }, steps: all("done"), runStatus: "completed" }, emptyOutput: slug }
    case "noai":
      return { ...base, status: { stages: { [stage]: "idle" }, steps: all("idle") }, noProviders: true, emptyOutput: slug }
    case "prereq": {
      const upstream = isDockSlug(slug) ? STEP_PREREQ[slug] : null
      const upstreamSteps = upstream ? Object.fromEntries(stepsOf(upstream).map((step) => [step, "idle"])) : {}
      return {
        ...base,
        status: { stages: { [stage]: "idle", ...(upstream ? { [upstream]: "idle" } : {}) }, steps: { ...all("idle"), ...upstreamSteps } },
        emptyOutput: slug,
        noRendering: upstream === "storyboard",
      }
    }
  }
}
