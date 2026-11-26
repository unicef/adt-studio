import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from "react"
import { cn } from "@/lib/utils"
import { getVariant, useVariant } from "@/components/app/lab/variants"
import { watchLayoutShift } from "@/components/app/lab/verify/measureLog"

export interface StepLandingLayoutProps {
  heading: ReactNode
  notices?: ReactNode
  settings: ReactNode
  beforeRun?: ReactNode
  action: ReactNode
  reason?: ReactNode
  advanced?: ReactNode
  canvas: ReactNode
  /**
   * Lab `runview` a/b: the run slot (88 px, the same box for not run, running and done) replaces the
   * action row and reason; `lock` is the 34 px line reserved above the settings (empty until a run).
   */
  runSlot?: ReactNode
  lock?: ReactNode
  settingsLocked?: boolean
  /** The quiet "What happens next" footer that ends the settings column. */
  footer?: ReactNode
}

/**
 * The settings column width, shared by the aside, every canvas's left offset and the dock's centre:
 * 400 px at 1280, 499 at 1920, 600 from 2560; never more than 42% (1024 px windows).
 */
// eslint-disable-next-line lingui/no-unlocalized-strings -- CSS value, not UI text
export const LANDING_ASIDE = "min(clamp(400px, 26vw, 600px), 42%)"

function Lead({ heading, notices, action, advanced, reason, runSlot }: Pick<StepLandingLayoutProps, "heading" | "notices" | "action" | "advanced" | "reason" | "runSlot">) {
  return (
    <>
      {heading}
      {notices}
      {runSlot !== undefined ? (
        <div className="min-h-[88px]">{runSlot}</div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {action}
            {advanced}
          </div>
          {reason}
        </>
      )}
    </>
  )
}

const FLAT_SETTINGS = cn(
  "gap-0! [&_[data-settings-card]]:rounded-none [&_[data-settings-card]]:border-0 [&_[data-settings-card]]:border-b [&_[data-settings-card]]:bg-transparent [&_[data-settings-card]]:px-0 [&_[data-settings-card]]:py-5 [&_[data-settings-card]]:shadow-none [&_[data-settings-card]:hover]:bg-transparent [&_[data-settings-card]:last-child]:border-b-0",
)

const PANEL_FADE = "animate-in fade-in duration-150 ease-out motion-reduce:animate-none"

/**
 * Centres the floating dock on the canvas column while a landing is shown (it would otherwise sit on
 * the viewport centre and cover the settings at 1366 px and below). Writes `--dock-center` on <html>.
 */
export function useDockOnCanvas(root: RefObject<HTMLDivElement | null>, aside: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const node = root.current
    const panel = aside.current
    if (!node || !panel) return
    const html = document.documentElement
    const place = () => {
      const box = node.getBoundingClientRect()
      const asideWidth = panel.getBoundingClientRect().width
       
      html.style.setProperty("--dock-center", `${Math.round(box.left + asideWidth + (box.width - asideWidth) / 2)}px`)
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(node)
    observer.observe(panel)
    window.addEventListener("resize", place)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", place)
      // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS custom property name
      html.style.removeProperty("--dock-center")
    }
  }, [root, aside])
}

export function StepLandingLayout(props: StepLandingLayoutProps) {
  const { heading, notices, settings, beforeRun, action, reason, advanced, canvas, runSlot, lock, settingsLocked = false, footer } = props
  const lead = <Lead heading={heading} notices={notices} action={action} advanced={advanced} reason={reason} runSlot={runSlot} />
  // Lab `nrmotion`: "calm" keeps the frame still and only crossfades the panel content (150 ms);
  // "today" fades the whole screen in; "none" has no motion. Tile motion follows data-landing-motion.
  const motion = useVariant("nrmotion")
  const rootRef = useRef<HTMLDivElement>(null)
  const asideRef = useRef<HTMLElement>(null)
  useDockOnCanvas(rootRef, asideRef)
  // Lab: log layout shift above 0.05 in the 5 s after a not-run screen opens (design §7, F27).
  // eslint-disable-next-line lingui/no-unlocalized-strings -- lab measurement log (dev only), not UI text
  useEffect(() => watchLayoutShift(`${window.location.pathname} · nrcanvas=${getVariant("nrcanvas")}`), [])

  return (
    <div
      ref={rootRef}
      data-landing-motion={motion}
      data-landing-root=""
      style={{ "--landing-aside": LANDING_ASIDE } as CSSProperties}
      className={cn(
        "relative h-full w-full overflow-hidden",
        motion === "today" && "animate-in fade-in duration-300 motion-reduce:animate-none",
      )}
    >
      {/* The settings panel comes first so keyboard and screen-reader order starts there; the canvas is decorative. */}
      <aside ref={asideRef} className="absolute inset-y-0 left-0 z-10 flex w-(--landing-aside) flex-col overflow-hidden border-r bg-card">
        {/* The lead stays put; only the settings below it scroll. */}
        <div className={cn("flex shrink-0 flex-col gap-4 border-b px-7 pt-7 pb-5 min-[2400px]:px-9", motion === "calm" && PANEL_FADE)}>{lead}</div>
        <div className={cn("flex flex-1 flex-col overflow-y-auto px-7 pt-5 pb-6 min-[2400px]:px-9", FLAT_SETTINGS, motion === "calm" && PANEL_FADE)}>
          {runSlot === undefined ? (
            settings
          ) : (
            <>
              <p className="flex h-[34px] shrink-0 items-center text-[12px] text-muted-foreground min-[2400px]:text-[14px]">{lock}</p>
              <div
                inert={settingsLocked}
                className={cn("flex flex-col border-b transition-opacity duration-200 motion-reduce:transition-none", FLAT_SETTINGS, settingsLocked && "opacity-50")}
              >
                {settings}
              </div>
            </>
          )}
          {/* F18 (round 2): the checklist and "What happens next" follow the settings, not pinned to the bottom. */}
          <div className="flex flex-col gap-4 pt-5">
            {beforeRun}
            {footer}
          </div>
        </div>
      </aside>
      {canvas}
    </div>
  )
}
