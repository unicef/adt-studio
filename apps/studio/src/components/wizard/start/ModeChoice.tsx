import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { Trans, useLingui } from "@lingui/react/macro"
import { ArrowRight, SlidersHorizontal, Sparkles } from "lucide-react"
import { FlowTopBar } from "@/components/FlowTopBar"
import { cn } from "@/lib/utils"
import { BetaTag } from "../core/BetaTag"
import { Illustration } from "../core/Illustration"
import { usePageScale } from "../core/usePageScale"
import { useWide } from "../auto/guided/layout/useWide"
import { Orb } from "../auto/guided/shared/Orb"
import { useAssistantId } from "../auto/guided/shared/useSerious"
import { StillBuddy } from "../auto/guided/shared/live/StillBuddy"
import "../core/look.css"


/** View-transition names for the morph out (timing in guided.css); only the chosen option is named, so the other leaves with the page. */
const NAMES = { auto: { card: "gd-bubble", art: "gd-orb" }, manual: { card: "st-grow", art: undefined } } as const

const ENTER = "animate-st-in motion-reduce:animate-none"
const enterDelay = (i: number) => `${i * 70 + 40}ms`

function Option({ artNode, way, picked, art, fallback, title, tag, text, suggested, index, onPick }: { /** Drawn instead of the `art` picture (the picked assistant). */ artNode?: ReactNode; way: "auto" | "manual"; picked: boolean; art?: string; fallback: ReactNode; title: ReactNode; tag?: ReactNode; text: ReactNode; suggested?: boolean; index: number; onPick: () => void }) {
  const id = useId()
  const names = picked ? NAMES[way] : null
  return (
    <button
      type="button"
      data-start-option={way}
      data-suggested={suggested || undefined}
      onClick={onPick}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      className={cn(
        "group relative flex min-w-0 rounded-[20px] bg-[var(--lc-bubble)] text-left focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[3px] focus-visible:outline-brand-500",
        "shadow-[var(--lc-shadow)] motion-safe:[transition:box-shadow_0.25s_var(--lc-out),translate_0.25s_var(--lc-out),scale_0.25s_var(--lc-out),background-color_0.2s_ease] motion-safe:active:duration-100",
        "hover:shadow-[0_1px_2px_rgb(15_23_42/0.05),0_14px_32px_-12px_rgb(15_23_42/0.16)] dark:hover:shadow-[0_1px_2px_rgb(0_0_0/0.45),0_16px_36px_-14px_rgb(0_0_0/0.6)]",
        "motion-safe:hover:-translate-y-0.5 motion-safe:active:translate-y-0 motion-safe:active:scale-[0.99]",
        ENTER,
        "flex-col items-stretch p-3 pb-6 lg:pb-7",
      )}
      data-st-in
      style={{ animationDelay: enterDelay(index), viewTransitionName: names?.card }}
    >
      <span
        className="grid h-[clamp(140px,22vh,210px)] shrink-0 place-items-center overflow-hidden px-6 pt-5"
      >
        <span className="block h-full w-full motion-safe:[transition:scale_0.45s_var(--lc-out),rotate_0.45s_var(--lc-out)] motion-safe:group-hover:-rotate-1 motion-safe:group-hover:scale-[1.04]" style={names?.art ? { viewTransitionName: names.art } : undefined}>
          {artNode ?? (art ? <Illustration name={art} fallback={fallback} /> : fallback)}
        </span>
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5 px-3 pr-16 pt-4 lg:px-4 lg:pr-[68px] lg:pt-5">
        <span id={`${id}-title`} className="flex h-7 items-center gap-2 text-[18px] font-semibold leading-tight tracking-[-0.01em] lg:text-[20px]">
          {title}
          {tag}
        </span>
        <span id={`${id}-text`} className="text-[14.5px] leading-snug text-[var(--lc-muted)] lg:text-[15px]">
          {text}
        </span>
      </span>
      <span
        aria-hidden
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-full",
          "motion-safe:[transition:opacity_0.2s_ease,translate_0.25s_var(--lc-out),background-color_0.2s_ease,color_0.2s_ease]",
          !suggested && "-translate-x-1.5 opacity-0",
          "group-hover:translate-x-0 group-hover:bg-[var(--lc-accent)] group-hover:text-[var(--lc-accent-ink)] group-hover:opacity-100",
          "group-focus-visible:translate-x-0 group-focus-visible:bg-[var(--lc-accent)] group-focus-visible:text-[var(--lc-accent-ink)] group-focus-visible:opacity-100",
          suggested ? "bg-[var(--lc-accent-soft)] text-[var(--lc-accent-text)]" : "bg-[var(--lc-stage)] text-[var(--lc-ink)]",
          "absolute bottom-6 right-6 lg:bottom-7 lg:right-7",
        )}
      >
        <ArrowRight className="size-[18px]" />
      </span>
    </button>
  )
}

/** Before the first step: set the book up with the assistant (Beta) or step by step in the classic wizard. */
export function ModeChoice({ onAuto, onManual, entrance = true }: { onAuto: () => void; onManual: () => void; entrance?: boolean }) {
  const { t } = useLingui()
  const assistant = useAssistantId()
  // Same column and scale as the assistant's pages, so the top bar doesn't move on the way in.
  const scroller = useRef<HTMLDivElement>(null)
  const { scale } = usePageScale(scroller)
  const wide = useWide()
  const headingId = useId()
  // flushSync: the chosen option must be named before the morph snapshots the page.
  const [picked, setPicked] = useState<"auto" | "manual" | null>(null)
  const pick = (way: "auto" | "manual", go: () => void) => () => {
    flushSync(() => setPicked(way))
    go()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0
    if (!step) return
    const options = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-start-option]")]
    const at = options.indexOf(document.activeElement as HTMLButtonElement)
    if (at < 0) return
    e.preventDefault()
    options[(at + step + options.length) % options.length]?.focus()
  }

  return (
    // st-topbar keeps the top bar still when step by step is picked (guided.css).
    <div className={cn("lc-root flex h-full min-h-0 flex-1 flex-col", !entrance && "[&_[data-st-in]]:animate-none", picked === "manual" && "[&>header]:[view-transition-name:st-topbar]")}>
      <FlowTopBar title={t`Add Book`} contentWidth={(wide ? 880 : 760) * scale} />
      <div ref={scroller} className="flex flex-1 flex-col overflow-y-auto">
        <div className="m-auto flex w-full max-w-[760px] flex-col px-4 py-10 sm:px-6 lg:max-w-[880px]" style={{ zoom: scale } as CSSProperties}>
          <div data-st-in className={cn("flex flex-col gap-2", ENTER)} style={{ animationDelay: enterDelay(0) }}>
            <h1 id={headingId} className="text-[26px] font-semibold leading-tight tracking-[-0.02em] lg:text-[30px]">
              <Trans>How do you want to set up this book?</Trans>
            </h1>
            <p className="text-[15px] text-[var(--lc-muted)] lg:text-[16px]">
              <Trans>Either way, you choose the PDF next.</Trans>
            </p>
          </div>
          <div role="group" aria-labelledby={headingId} onKeyDown={onKeyDown} className="mt-8 grid gap-4 sm:grid-cols-2 lg:mt-10 lg:gap-5">
            <Option
              way="auto"
              picked={picked === "auto"}
              index={1}
              suggested
              artNode={assistant === "orb" ? <span className="grid h-full w-full place-items-center"><Orb size={104} /></span> : <StillBuddy id={assistant} className="h-full w-full" />}
              fallback={<Sparkles className="size-10 text-brand-500" />}
              title={<Trans>With the assistant</Trans>}
              tag={<BetaTag quiet />}
              text={<Trans>It reads your PDF and suggests each setting for you to check.</Trans>}
              onPick={pick("auto", onAuto)}
            />
            <Option
              way="manual"
              picked={picked === "manual"}
              index={2}
              art="mode-manual"
              fallback={<SlidersHorizontal className="size-10 text-brand-500" />}
              title={<Trans>Step by step</Trans>}
              text={<Trans>Pick a preset and choose every setting yourself.</Trans>}
              onPick={pick("manual", onManual)}
            />
          </div>
          <p data-st-in className={cn("mt-6 text-[13px] leading-relaxed text-[var(--lc-muted)]", ENTER)} style={{ animationDelay: enterDelay(3) }}>
            <Trans>The assistant is new and can get a suggestion wrong, so look over each one.</Trans>
          </p>
        </div>
      </div>
    </div>
  )
}
