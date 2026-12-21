import { createFileRoute, redirect } from "@tanstack/react-router"
import { BOOK_SETTINGS_PARAM } from "@/components/app/screens/pipeline/book-settings/bookSettingsSurface"
import { resolveBookSettingsSection, storyboardDialogTab } from "@/components/app/screens/pipeline/book-settings/sections"

/**
 * Book settings is a window over the open step, held by the `book-settings` search key. This address is kept for
 * old links and for links made outside the pipeline: it opens the window over the stage named by `from`.
 */
export const Route = createFileRoute("/_app/pipeline/$label/settings/$section")({
  beforeLoad: ({ params, search, location }) => {
    const { label } = params
    const { from } = search
    // The storyboard's settings moved to its settings dialog: old links open the matching level.
    const dialogTab = storyboardDialogTab(params.section)
    if (dialogTab) {
      throw redirect({
        to: "/pipeline/$label/$step/settings/$tab",
        params: { label, step: "storyboard", tab: dialogTab },
        search: from ? { from } : {},
        replace: true,
      })
    }
    const open = { [BOOK_SETTINGS_PARAM]: resolveBookSettingsSection(params.section) } as never
    if (from && from !== "storyboard") {
      throw redirect({ to: "/pipeline/$label/$step", params: { label, step: from }, search: open, hash: location.hash, replace: true })
    }
    throw redirect({ to: "/pipeline/$label", params: { label }, search: open, hash: location.hash, replace: true })
  },
})
