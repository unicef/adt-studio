import { useOptionalStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { useStageStatus } from "@/hooks/use-stage-status"
import { useStageError } from "../RunErrorNotice"
import { useDescribeProblem, type DescribedProblem, type ProblemItems, type ProblemPage, type ProblemStage } from "./useDescribeProblem"

export interface StageProblem {
  failed: boolean
  problem: DescribedProblem | null
  partial: boolean
}

export interface StageProblemOptions {
  stage: ProblemStage
  pages: readonly ProblemPage[]
  items?: ProblemItems
}

export function useStageProblem({ stage, pages, items }: StageProblemOptions): StageProblem {
  const activity = useOptionalStageActivity(stage)
  const hasError = useStageStatus(stage).hasError
  const error = useStageError(stage)
  const describe = useDescribeProblem()

  const failed = hasError && !(activity?.isActive ?? false)
  const problem = failed ? describe(stage, error, pages, items) : null
  const partial = problem?.level === "partial"
  return { failed, problem, partial }
}
