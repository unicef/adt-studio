import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { STAGES } from "@/components/pipeline/stage-config"
import { cn } from "@/lib/utils"
import { useLandingStage } from "../landingStage"
import { PictureDefs } from "./pictures/parts"
import { useGuideTiming, type GuideTiming } from "./useGuideTiming"

interface SettingGuidesValue {
  timing: GuideTiming
  /** Where the open setting draws its guide. */
  slot: HTMLElement | null
  /** The guide's content changed size: find its place again. */
  place: () => void
}

const SettingGuidesContext = createContext<SettingGuidesValue | null>(null)

/** Null outside a start page: settings then have no guide. */
export const useSettingGuides = () => useContext(SettingGuidesContext)

/** The picture's height; it is left out when the window is too short for it and the text. */
const PICTURE_H = 186
/** Room kept free at the card's top, and at its bottom for the dock. */
const TOP_ROOM = 12
const DOCK_ROOM = 72
/** From the guide's top to its arrow, when nothing pushes it up or down. */
const ARROW_DROP = 34
const ARROW_HALF = 7

/** The panel behind the picture and the light parts in it, per stage (the solid colour is the stage's own). */
const TINTS: Record<string, readonly [panel: string, light: string]> = {
  extract: ["#eff6ff", "#bfdbfe"],
  sectioning: ["#f0f9ff", "#bae6fd"],
  storyboard: ["#f5f3ff", "#ddd6fe"],
  captions: ["#f0fdfa", "#99f6e4"],
  toc: ["#fffbeb", "#fde68a"],
  "easy-read": ["#fdf4ff", "#f5d0fe"],
  "sign-language": ["#ecfeff", "#a5f3fc"],
  quizzes: ["#fff7ed", "#fed7aa"],
  glossary: ["#f7fee7", "#d9f99d"],
  translate: ["#fdf2f8", "#fbcfe8"],
  speech: ["#fff1f2", "#fecdd3"],
  validation: ["#ecfdf5", "#a7f3d0"],
}

const THEME =
  // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS classes, not UI text
  "[--on:var(--d)] [--panel:var(--s)] [--pill-ink:#fff] [--pill:var(--d)] dark:[--on:color-mix(in_srgb,var(--c)_35%,#fff)] dark:[--panel:color-mix(in_srgb,var(--c)_20%,var(--popover))] dark:[--pill-ink:#14141c] dark:[--pill:color-mix(in_srgb,var(--c)_30%,#fff)]"

/** The guide's place beside its setting, inside the start page's card. */
export function guidePlace({ label, height, frame }: { label: number; height: number; frame: number }) {
  const room = frame - DOCK_ROOM - TOP_ROOM
  const short = height > room
  const shown = short ? height - PICTURE_H : height
  const top = Math.max(TOP_ROOM, Math.min(label - ARROW_DROP, frame - DOCK_ROOM - shown))
  const arrow = Math.max(22, Math.min(shown - 30, label - top - ARROW_HALF))
  return { top, arrow, short }
}

/** The one guide of a start page, drawn over its card. The settings inside say when it opens and what it shows. */
export function SettingGuides({ off, children }: { off: boolean; children: ReactNode }) {
  const timing = useGuideTiming(off)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [at, setAt] = useState<ReturnType<typeof guidePlace> | null>(null)
  const guideRef = useRef<HTMLDivElement>(null)
  const { open } = timing
  const anchor = open?.anchor ?? null
  const short = at?.short ?? false

  const place = useCallback(() => {
    const guide = guideRef.current
    const frame = guide?.offsetParent
    if (!guide || !frame || !anchor?.isConnected) return
    const label = (anchor.querySelector("[data-guide-label], label") ?? anchor).getBoundingClientRect()
    const height = guide.offsetHeight + (short ? PICTURE_H : 0)
    const next = guidePlace({ label: label.top + label.height / 2 - frame.getBoundingClientRect().top, height, frame: frame.clientHeight })
    setAt((now) => (now && now.top === next.top && now.arrow === next.arrow && now.short === next.short ? now : next))
  }, [anchor, short])

  useLayoutEffect(() => {
    if (!anchor) {
      setAt(null)
      return
    }
    place()
    window.addEventListener("resize", place)
    window.addEventListener("scroll", place, true)
    return () => {
      window.removeEventListener("resize", place)
      window.removeEventListener("scroll", place, true)
    }
  }, [anchor, place])

  const value = useMemo(() => ({ timing, slot, place }), [timing, slot, place])
  const slug = useLandingStage() ?? ""
  const solid = STAGES.find((stage) => stage.slug === slug)?.hex ?? "#4b5563"
  const [panel, light] = TINTS[slug] ?? ["#f5f5f7", "#d9dce6"]

  const host = open && (
    // The same words are in each control's description, so the guide itself is only for the eyes.
    <div
      ref={guideRef}
      aria-hidden
      data-setting-guide={open.id}
      data-short={short || undefined}
      onPointerEnter={timing.enterGuide}
      onPointerLeave={timing.leave}
      style={
        {
          "--c": solid,
          "--s": panel,
          "--b": light,
          "--d": "color-mix(in srgb,var(--c) 66%,#14141c)",
          "--lit": "inset 1px 1.5px 1px #ffffff66,inset -1px -2px 1.5px #00000030",
          "--paper": "inset 1.5px 1.5px 1px #fff,inset -1.5px -2px 2px #c5c8da99",
          "--drop": "0 1px 1.5px #2a2f4f2e,0 8px 10px -5px #2a2f4f5c",
          left: "calc(var(--landing-aside) + 13px)",
          top: at?.top,
        } as CSSProperties
      }
      className={cn(
        "absolute z-30 w-[290px] rounded-[20px] bg-popover text-popover-foreground select-none",
        "shadow-[0_0_0_1px_#1f234017,0_2px_4px_#1f23400f,0_24px_44px_-18px_#1f234059] dark:shadow-[0_0_0_1px_#ffffff1f,0_24px_44px_-18px_#000]",
        "transition-[top] duration-[240ms] ease-[cubic-bezier(.3,.8,.3,1)] motion-reduce:transition-none",
        open.leaving
          ? "pointer-events-none animate-out fade-out slide-out-to-left-1.5 fill-mode-forwards duration-150 motion-reduce:slide-out-to-left-0"
          : "animate-in fade-in slide-in-from-left-1.5 duration-150 motion-reduce:slide-in-from-left-0",
        THEME,
      )}
    >
      <i
        style={{ top: at?.arrow }}
        className="absolute -left-1.5 size-3.5 rotate-45 rounded-[3px] bg-popover shadow-[-1px_1px_0_#1f234017] transition-[top] duration-[240ms] ease-[cubic-bezier(.3,.8,.3,1)] motion-reduce:transition-none dark:shadow-[-1px_1px_0_#ffffff1f]"
      />
      <PictureDefs />
      <div ref={setSlot} className="relative" />
    </div>
  )

  return (
    <SettingGuidesContext.Provider value={value}>
      {children}
      {host}
    </SettingGuidesContext.Provider>
  )
}
