import { useNavigate } from "@tanstack/react-router"
import type { StageName } from "@adt/types"
import { useFloatingSave } from "@/components/pipeline/components/floating-save"
import { useSettingsRemount } from "./use-settings-remount"
import { useSettingsReturn } from "./use-settings-return"
import { useRegisterDirtyTabs } from "./use-settings-dirty-tabs"
import { useBookRun } from "./use-book-run"
import { useApiKey, useBookStructuredTextAvailability } from "./use-api-key"
import { useLingui } from "@lingui/react/macro"
import { useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"

export function useStageSettingsBar({
  stage,
  bookLabel,
  dirty,
  dirtyTabs,
  saving,
  save,
  showSaveOnly = false,
  disabledReason,
}: {
  stage: StageName
  bookLabel: string
  dirty: boolean
  dirtyTabs: string[]
  saving: boolean
  save: () => Promise<void>
  showSaveOnly?: boolean
  disabledReason?: string
}) {
  const { t } = useLingui()
  const remount = useSettingsRemount()
  const returnToStage = useSettingsReturn()
  const { queueRun } = useBookRun()
  const { apiKey } = useApiKey()
  const hasStructuredTextProvider = useBookStructuredTextAvailability(bookLabel)
  const navigate = useNavigate()

  const inDialog = useSettingsDialog() != null

  useRegisterDirtyTabs(`settings:${stage}`, stage, dirtyTabs)

  // The step settings dialog saves in place from its own footer: its subtitle tells the
  // user to run the step again, so neither Save nor the leave guard queues a re-run.
  const dialogEntry = {
    id: `settings:${stage}`,
    dirty,
    saving,
    onSave: save,
    onSaveStay: save,
    onDiscard: remount,
    saveDisabledReason: disabledReason,
    bar: false,
  }

  useFloatingSave(inDialog ? dialogEntry : {
    id: `settings:${stage}`,
    dirty,
    saving,
    onSave: showSaveOnly ? save : undefined,
    onSaveAndRerun: async () => {
      await save()
      queueRun({ fromStage: stage, toStage: stage, apiKey })
      if (returnToStage) {
        returnToStage()
        return
      }
      navigate({
        to: "/books/$label/$step",
        params: { label: bookLabel, step: stage },
        ignoreBlocker: true,
      })
    },
    onSaveStay: async () => {
      await save()
      queueRun({ fromStage: stage, toStage: stage, apiKey })
    },
    onDiscard: remount,
    saveDisabledReason: disabledReason,
    rerunDisabledReason:
      disabledReason ?? (hasStructuredTextProvider ? undefined : t`Add an API key to re-run`),
  })
}
