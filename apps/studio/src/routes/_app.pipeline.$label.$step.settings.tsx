import { createFileRoute, Outlet } from "@tanstack/react-router"
import { validateStepSettingsSearch } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/settingsSearch"

export const Route = createFileRoute("/_app/pipeline/$label/$step/settings")({
  // `?from=<stage>` remembers the stage that opened settings, for the way back; the
  // step's own search (page, selection, filter) rides along so closing lands where it was.
  validateSearch: validateStepSettingsSearch,
  component: Outlet,
})
