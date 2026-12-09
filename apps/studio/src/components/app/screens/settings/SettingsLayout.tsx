import { useEffect, useState } from "react"
import { useLocation } from "@tanstack/react-router"
import { Menu } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { useLingui } from "@lingui/react"
import { TopBar } from "@/components/title-bar/TopBar"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { NO_DRAG_REGION } from "@/constants"
import { SettingsSidebar } from "./SettingsSidebar"
import { activeSettingsTab } from "./nav"
import { useSettingsAnchor } from "./useSettingsAnchor"
import { SettingsContent } from "./SettingsContent"

export function SettingsLayout() {
  const { pathname } = useLocation()
  const { i18n } = useLingui()
  const tab = activeSettingsTab(pathname)
  const fullWidth = tab.fullWidth === true
  const [menuOpen, setMenuOpen] = useState(false)
  useSettingsAnchor()

  // Picking a section in the phone menu navigates; the menu closes with it.
  useEffect(() => setMenuOpen(false), [pathname])

  return (
    <div className="flex h-full w-full overflow-hidden bg-background text-foreground">
      <SettingsSidebar className="max-md:hidden" />
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <TopBar className="shrink-0 drag-region" />
        <div style={NO_DRAG_REGION} className="flex shrink-0 items-center gap-2 px-4 pb-1 md:hidden">
          <Button variant="outline" size="sm" onClick={() => setMenuOpen(true)} aria-haspopup="dialog">
            <Menu className="h-4 w-4" />
            <Trans>Settings menu</Trans>
          </Button>
          <span className="truncate text-sm text-muted-foreground">{i18n._(tab.label)}</span>
        </div>
        <SettingsContent fullWidth={fullWidth} wide={tab.wide === true} />
      </div>
      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent side="left" className="flex w-[min(18rem,85vw)] flex-col p-0 md:hidden">
          <SheetTitle className="sr-only">
            <Trans>Settings menu</Trans>
          </SheetTitle>
          <SettingsSidebar className="h-full w-full border-r-0" />
        </SheetContent>
      </Sheet>
    </div>
  )
}
