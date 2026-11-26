import { createFileRoute, Outlet } from "@tanstack/react-router"
import { validateSettingsFromSearch } from "@/components/app/screens/pipeline/book-settings/settingsFrom"

export const Route = createFileRoute("/_app/pipeline/$label/$step/settings")({
  // `?from=<stage>` remembers the stage that opened settings, for the way back.
  validateSearch: validateSettingsFromSearch,
  component: Outlet,
})
