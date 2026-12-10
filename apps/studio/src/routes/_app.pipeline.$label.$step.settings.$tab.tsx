import { useCallback } from "react"
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router"
import { isStepSettingsSlug } from "@/components/app/screens/pipeline/settings/slugs"
import { StepSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/StepSettingsDialog"
import { stepSearchOf } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/settingsSearch"
import { defaultDialogTab, isDialogTab } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/stepLevels"
import { WorkspaceScreen } from "@/components/app/screens/pipeline/WorkspaceScreen"
import { lastPage } from "@/components/app/screens/pipeline/shared/workspacePrefs"
import { isDockSlug } from "@/components/app/screens/pipeline/shared/plugins"
import { usePipelineNavigation } from "@/components/app/screens/pipeline/shared/usePipelineNavigation"

export const Route = createFileRoute("/_app/pipeline/$label/$step/settings/$tab")({
  beforeLoad: ({ params, search }) => {
    if (!isStepSettingsSlug(params.step)) {
      throw redirect({
        to: "/pipeline/$label/$step",
        params: { label: params.label, step: params.step },
        replace: true,
      })
    }
    // Old links name tabs that are now rows of the options level: open the dialog there.
    if (!isDialogTab(params.step, params.tab)) {
      throw redirect({
        to: "/pipeline/$label/$step/settings/$tab",
        params: { label: params.label, step: params.step, tab: defaultDialogTab(params.step) },
        search,
        replace: true,
      })
    }
  },
  component: StepSettingsRoute,
})

function StepSettingsRoute() {
  const { label, step, tab } = Route.useParams()
  const search = Route.useSearch()
  const nav = usePipelineNavigation(label)
  const navigate = useNavigate()

  // Close goes back to the stage that opened these settings, else to this step's own screen.
  const back = search.from ?? (isDockSlug(step) ? step : "storyboard")
  const onClose = useCallback(
    (options?: { force?: boolean }) => {
      if (back === "storyboard") {
        if (options?.force) {
          void navigate({ to: "/pipeline/$label", params: { label }, ignoreBlocker: true })
          return
        }
        nav.openWorkspace()
        return
      }
      void navigate({
        to: "/pipeline/$label/$step",
        params: { label, step: back },
        search: back === step ? stepSearchOf(search) : {},
        ignoreBlocker: options?.force,
      })
    },
    [back, label, nav, navigate, search, step],
  )
  // Levels replace each other in history: Back in the dialog, not the browser, walks them.
  const onSelectTab = useCallback(
    (next: string) =>
      void navigate({
        to: "/pipeline/$label/$step/settings/$tab",
        params: { label, step, tab: next },
        search,
        replace: true,
      }),
    [label, navigate, search, step],
  )

  if (!isStepSettingsSlug(step)) return null

  return (
    <>
      {/* Storyboard is the workspace itself, so the dialog opens over the last page shown. */}
      {step === "storyboard" && <WorkspaceScreen label={label} pageId={lastPage(label) ?? null} />}
      <StepSettingsDialog
        key={step}
        label={label}
        slug={step}
        tab={tab}
        onClose={onClose}
        onSelectTab={onSelectTab}
      />
    </>
  )
}
