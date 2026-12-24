import { useLingui } from "@lingui/react/macro"
import { STAGE_BY_NAME, type StageName } from "@adt/types"
import { getStepLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { useBookRun } from "@/hooks/use-book-run"
import { legacyCompletionNote, mixedCompletionNote } from "@/lib/step-warnings"

/** What a finished step's last run left out: the parts it skipped and why, or that an older app version completed it. */
export function useStepRunNotes(slug: string): string[] {
  const { t, i18n } = useLingui()
  const { stageState, stepState, stepWarningSource, stepLegacyParts } = useBookRun()
  const steps = STAGE_BY_NAME[slug as StageName]?.steps ?? []
  if (steps.length === 0 || stageState(slug) !== "done") return []
  const skipped = steps.filter((step) => stepState(step.name) === "skipped").map((step) => getStepLabelI18n(step.name)).join(", ")
  const done = steps.filter((step) => stepState(step.name) === "done")
  const legacyParts = Math.max(0, ...done.map((step) => (stepWarningSource(step.name) === "mixed" ? (stepLegacyParts(step.name) ?? 0) : 0)))
  const notes: string[] = []
  if (skipped) notes.push(t`${skipped}: not run last time, likely because the inputs weren't ready or the settings turned it off.`)
  if (done.some((step) => stepWarningSource(step.name) === "legacy")) notes.push(legacyCompletionNote(i18n))
  if (legacyParts > 0) notes.push(mixedCompletionNote(i18n, legacyParts))
  return notes
}
