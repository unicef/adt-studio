import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router"
import { BookSettingsScreen } from "@/components/app/screens/pipeline/book-settings/BookSettingsScreen"
import {
  DEFAULT_BOOK_SETTINGS_SECTION,
  isBookSettingsSection,
  storyboardDialogTab,
} from "@/components/app/screens/pipeline/book-settings/sections"
import { usePipelineNavigation } from "@/components/app/screens/pipeline/shared/usePipelineNavigation"

export const Route = createFileRoute("/_app/pipeline/$label/settings/$section")({
  beforeLoad: ({ params, search }) => {
    // The storyboard's settings moved to its settings dialog: old links open the matching level.
    const dialogTab = storyboardDialogTab(params.section)
    if (dialogTab) {
      throw redirect({
        to: "/pipeline/$label/$step/settings/$tab",
        params: { label: params.label, step: "storyboard", tab: dialogTab },
        search: search.from ? { from: search.from } : {},
        replace: true,
      })
    }
    if (!isBookSettingsSection(params.section)) {
      throw redirect({
        to: "/pipeline/$label/settings/$section",
        params: { label: params.label, section: DEFAULT_BOOK_SETTINGS_SECTION },
        search,
        replace: true,
      })
    }
  },
  component: BookSettingsRoute,
})

function BookSettingsRoute() {
  const { label, section } = Route.useParams()
  const { from } = Route.useSearch()
  const nav = usePipelineNavigation(label)
  const navigate = useNavigate()

  // Back returns to the stage that opened settings (`?from=`), else to the storyboard.
  const onBack = () => {
    if (!from || from === "storyboard") nav.openWorkspace()
    else void navigate({ to: "/pipeline/$label/$step", params: { label, step: from } })
  }
  // Switching sections keeps `from`, so the way back survives.
  const onSelectSection = (next: string, anchor?: string) =>
    void navigate({
      to: "/pipeline/$label/settings/$section",
      params: { label, section: next },
      search: from ? { from } : {},
      hash: anchor,
    })

  return (
    <BookSettingsScreen
      label={label}
      section={section}
      from={from}
      onSelectSection={onSelectSection}
      onBack={onBack}
    />
  )
}
