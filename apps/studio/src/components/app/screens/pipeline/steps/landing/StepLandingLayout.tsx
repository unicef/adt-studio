import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import { useVariant } from "@/components/app/lab/variants"
import { watchLayoutShift } from "@/components/app/lab/verify/measureLog"
import { LANDING_CARD } from "../shared/stepCard"
import { SettingGuides } from "./guides/SettingGuides"

export interface StepLandingLayoutProps {
  /** Icon tile, title and the one-line description. */
  heading: ReactNode
  /** The Advanced settings gear, top-right of the header. */
  advanced?: ReactNode
  notices?: ReactNode
  settings: ReactNode
  canvas: ReactNode
  /**
   * The fixed footer: the 88 px run slot, the same box for not run (button + status line), running
   * (progress) and done (result); `lock` is the 34 px line reserved above the settings (empty until a run).
   */
  runSlot: ReactNode
  lock?: ReactNode
  settingsLocked?: boolean
}

/**
 * The settings column width, shared by the aside and every canvas's left offset:
 * 400 px at 1280, 499 at 1920, 600 from 2560; never more than 42% (1024 px windows).
 */
// eslint-disable-next-line lingui/no-unlocalized-strings -- CSS value, not UI text
export const LANDING_ASIDE = "min(clamp(400px, 26vw, 600px), 42%)"

/**
 * The settings column's bottom padding. The dock is centred on the window; below 1560 px its left end reaches
 * into the column, so the run footer is lifted above it there (both the screen and its skeleton use this).
 */
export const LANDING_ASIDE_BOTTOM = "pb-2 max-[1560px]:pb-[84px]"

/** The one white card of a not-run screen (layout 6.C); defined with the step card it shares its numbers with. */
export { LANDING_CARD }

const FLAT_SETTINGS = cn(
  "gap-0! [&_[data-settings-card]]:rounded-none [&_[data-settings-card]]:border-0 [&_[data-settings-card]]:border-b [&_[data-settings-card]]:bg-transparent [&_[data-settings-card]]:px-0 [&_[data-settings-card]]:py-5 [&_[data-settings-card]]:shadow-none [&_[data-settings-card]:hover]:bg-transparent [&_[data-settings-card]:last-child]:border-b-0 [&_[data-settings-card]:first-child]:pt-0",
)

/** True when the settings overflow and more of them is below: a 40 px fade at the bottom says so. */
function useMoreBelow<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [more, setMore] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setMore(el.scrollHeight - el.clientHeight - el.scrollTop > 1)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    for (const child of el.children) observer.observe(child)
    el.addEventListener("scroll", update, { passive: true })
    return () => {
      observer.disconnect()
      el.removeEventListener("scroll", update)
    }
  }, [])
  return { ref, more }
}

export function StepLandingLayout(props: StepLandingLayoutProps) {
  const { heading, advanced, notices, settings, canvas, runSlot, lock, settingsLocked = false } = props
  // Lab `nrmotion`: "calm" keeps the frame still (the stage switch's cross-fade is the only fade: the panel no longer
  // fades in on its own, which drew a blank column over the loader's bars after a reload and a second fade after a
  // stage switch); "today" fades the whole screen in; "none" has no motion. Tile motion follows data-landing-motion.
  const motion = useVariant("nrmotion")
  // Lab: log layout shift above 0.05 in the 5 s after a not-run screen opens (design §7, F27).
  useEffect(() => watchLayoutShift(window.location.pathname), [])
  const scroll = useMoreBelow<HTMLDivElement>()

  return (
    <div
      data-landing-motion={motion}
      data-landing-root=""
      style={{ "--landing-aside": LANDING_ASIDE } as CSSProperties}
      className={cn(
        "relative h-full w-full overflow-hidden bg-muted",
        motion === "today" && "animate-in fade-in duration-300 motion-reduce:animate-none",
      )}
    >
      <div className={LANDING_CARD}>
        <SettingGuides off={settingsLocked}>
          {/* The settings come first so keyboard and screen-reader order starts there; the picture is decorative. */}
          <aside className={cn("absolute inset-y-0 left-0 z-10 flex w-(--landing-aside) flex-col px-7 pt-7 min-[2400px]:px-9", LANDING_ASIDE_BOTTOM)}>
            <header className="relative flex shrink-0 flex-col gap-4">
              {heading}
              {advanced && <div className="absolute top-1.5 right-0">{advanced}</div>}
              {notices}
            </header>
            <div
              ref={scroll.ref}
              className={cn(
                "-mx-2.5 flex min-h-0 flex-1 flex-col overflow-y-auto px-2.5 pt-6 pb-4 [scrollbar-width:thin]",
                scroll.more && "[mask-image:linear-gradient(to_bottom,black_calc(100%-40px),transparent)]",
              )}
            >
              {lock ? <p className="flex min-h-[34px] shrink-0 items-start text-[12px] text-muted-foreground min-[2400px]:text-[14px]">{lock}</p> : null}
              <div
                inert={settingsLocked}
                className={cn("flex flex-col transition-opacity duration-200 motion-reduce:transition-none", FLAT_SETTINGS, settingsLocked && "opacity-50")}
              >
                {settings}
              </div>
            </div>
            <footer className="shrink-0 border-t pt-4">
              <div className="h-[88px]">{runSlot}</div>
            </footer>
          </aside>
          <div aria-hidden className="absolute top-6 bottom-6 left-(--landing-aside) z-10 w-px bg-border" />
          {canvas}
        </SettingGuides>
      </div>
    </div>
  )
}
