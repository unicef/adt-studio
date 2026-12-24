import { createFileRoute, redirect } from "@tanstack/react-router"
import { isStepSettingsSlug } from "@/components/app/screens/pipeline/settings/slugs"
import { firstSettingsTab } from "@/components/app/screens/pipeline/settings/choices/choiceKeys"
import { defaultDialogTab } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/stepLevels"

export const Route = createFileRoute("/_app/pipeline/$label/$step/settings/")({
  // The dialog always sits on a level: opening it bare resolves the options level
  // (or the only instruction, for steps that have nothing else); once the step has results, its main choices.
  beforeLoad: ({ params, search }) => {
    if (!isStepSettingsSlug(params.step)) {
      throw redirect({
        to: "/pipeline/$label/$step",
        params: { label: params.label, step: params.step },
        replace: true,
      })
    }
    throw redirect({
      to: "/pipeline/$label/$step/settings/$tab",
      params: { label: params.label, step: params.step, tab: firstSettingsTab(params.label, params.step, defaultDialogTab(params.step)) },
      search,
      replace: true,
    })
  },
})
