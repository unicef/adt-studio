import { hasNothingState } from "../outcome/nothingState"
import { hasStepLanding } from "../steps/shared/StepLanding"
import { stepLoadingShape } from "../steps/shared/StepLoadingSkeleton"
import { hasPageByPage } from "../steps/shared/pagebypage/PageByPageSkeleton"
import { hasResultsSkeleton } from "../steps/shared/results/ResultsSkeleton"
import { hasPickedChrome } from "../steps/shared/stepCard"
import { alwaysLanding } from "./stageMemory"
import { stageOutputQuery } from "./stageOutput"
import type { StageTraits } from "./stageShape"

/** A stage's screen traits, from the stage tables (the input `stageShape` needs besides state and cache). */
export function stageTraits(slug: string): StageTraits {
  return {
    alwaysLanding: alwaysLanding(slug),
    landing: hasStepLanding(slug),
    nothingState: hasNothingState(slug),
    resultsSkeleton: hasResultsSkeleton(slug),
    pageByPage: hasPageByPage(slug),
    pickedChrome: hasPickedChrome(slug),
    oldGrid: stepLoadingShape(slug) === "oldgrid",
    // The stages whose output the step route prefetches are the ones that can be idle with results.
    idleResults: stageOutputQuery("", slug) !== null,
  }
}
