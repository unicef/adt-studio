import type { OutcomeKind } from "@/components/app/screens/pipeline/outcome/outcome"
import { useStageOutcome } from "@/components/app/screens/pipeline/outcome/useStageOutcome"
import type { StepProps } from "../types"

const UNFINISHED: ReadonlySet<OutcomeKind> = new Set<OutcomeKind>(["failed", "busy", "partial", "stopped"])

/** The step's last run failed or stopped: the line under the page can't say that nothing is left. */
export function useUnfinished({ label, plugin, pages }: StepProps): boolean {
  const { outcome } = useStageOutcome({ label, slug: plugin.slug, pages, hasOutput: true, silent: true })
  return !!outcome && UNFINISHED.has(outcome.kind)
}
