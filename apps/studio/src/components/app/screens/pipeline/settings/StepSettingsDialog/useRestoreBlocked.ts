import { useLingui } from "@lingui/react/macro"
import { STAGE_ORDER } from "@adt/types"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { useBookRun } from "@/hooks/use-book-run"
import { useBookTasks } from "@/hooks/use-book-tasks"

/** Why the defaults can't be restored now: the server takes no settings while any step or background task writes the book. */
export function useRestoreBlocked(label: string): string | null {
  const { t } = useLingui()
  const { stageState, isRunning } = useBookRun()
  const { runningCount } = useBookTasks(label)
  const stage = STAGE_ORDER.find((slug) => stageState(slug) === "running")
  if (stage) {
    const name = getStageLabelI18n(stage)
    return t`Wait for ${name} to finish.`
  }
  return isRunning || runningCount > 0 ? t`Wait for the current operation to finish.` : null
}
