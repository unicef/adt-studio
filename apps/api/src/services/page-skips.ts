import type { Storage } from "@adt/storage"
import { activeSectioningPages } from "@adt/pipeline"
import { PageSkips, PIPELINE, STAGE_ORDER, STEP_TO_STAGE, type AppConfig, type StageName, type StepName } from "@adt/types"

const PAGE_SKIPS_NODE = "page-skips"
const BOOK_ITEM = "book"

export function readSkippedPageIds(storage: Storage): string[] {
  const parsed = PageSkips.safeParse(storage.getLatestNodeData(PAGE_SKIPS_NODE, BOOK_ITEM)?.data)
  return parsed.success ? parsed.data.pageIds : []
}

export function writeSkippedPageIds(storage: Storage, pageIds: Iterable<string>): void {
  const next = [...new Set(pageIds)].sort()
  const current = readSkippedPageIds(storage)
  if (next.length === current.length && next.every((pageId, index) => pageId === current[index])) return
  storage.putNodeData(PAGE_SKIPS_NODE, BOOK_ITEM, { pageIds: next } satisfies PageSkips)
}

export function includedStoryboardPageIds(storage: Storage, config: AppConfig, bookDir: string): string[] {
  const skipped = new Set(readSkippedPageIds(storage))
  return activeSectioningPages(storage, config, bookDir).map((page) => page.pageId).filter((pageId) => !skipped.has(pageId))
}

export function restoreRunPlan(storage: Storage, pageIds: string[]): { fromStage: StageName; toStage: StageName; stages: StageName[] } {
  const fromStage: StageName = pageIds.some((pageId) => storage.getSelectedNodeVersion("page-sectioning", pageId) === null)
    ? "sectioning"
    : "storyboard"
  const storyboardIndex = STAGE_ORDER.indexOf("storyboard")
  const ran = new Set(storage.getStepRuns().filter((run) => run.status === "done").map((run) => STEP_TO_STAGE[run.step as StepName]))
  const invalidated = STAGE_ORDER.slice(storyboardIndex + 1).filter((stage) => ran.has(stage))
  storage.clearStepRuns(PIPELINE.filter((stage) => invalidated.includes(stage.name)).flatMap((stage) => stage.steps.map((step) => step.name)))
  const stages = [
    ...STAGE_ORDER.slice(STAGE_ORDER.indexOf(fromStage), storyboardIndex + 1),
    ...invalidated.filter((stage) => stage !== "package"),
  ]
  return { fromStage, toStage: stages[stages.length - 1], stages }
}
