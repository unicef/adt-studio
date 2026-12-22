import { useLayoutEffect, useRef } from "react"
import { DockContext, useDockContext } from "@/features/dock/context/dock-context"
import { PageNav } from "@/features/navigation/components/PageNav"
import { useTranslation } from "@/features/language/hooks/useTranslation"
import { cn } from "@/shared/lib/utils"

const FLOATING_NAV_SPACE = "--adt-floating-nav-space"
const FLOATING_NAV_BOTTOM_PX = 12

export function FloatingPageNav() {
  const dock = useDockContext()
  const { t } = useTranslation()
  const pillRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const pill = pillRef.current
    if (!pill) return
    const root = document.documentElement.style
    const update = () => root.setProperty(FLOATING_NAV_SPACE, `${pill.offsetHeight + FLOATING_NAV_BOTTOM_PX}px`)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(pill)
    return () => {
      ro.disconnect()
      root.removeProperty(FLOATING_NAV_SPACE)
    }
  }, [])

  return (
    <div
      className="pointer-events-none fixed bottom-3 z-[55] flex justify-center"
      style={{ left: "var(--adt-inset-left, 0px)", right: "var(--adt-inset-right, 0px)" }}
    >
      <div
        ref={pillRef}
        role="group"
        aria-label={t("dock-label") || "Reader controls"}
        aria-hidden={dock.shouldHide || undefined}
        className={cn(
          "pointer-events-auto rounded-2xl bg-popover/95 p-1.5 text-popover-foreground shadow-lg ring-1 ring-border backdrop-blur-md transition-all duration-200 ease-out",
          dock.shouldHide && "pointer-events-none translate-y-[150%] opacity-0",
        )}
      >
        <DockContext.Provider value={{ ...dock, isVertical: false, isTop: false, edge: "bottom", popoverSide: "top", buttonStyle: "icon" }}>
          <PageNav />
        </DockContext.Provider>
      </div>
    </div>
  )
}
