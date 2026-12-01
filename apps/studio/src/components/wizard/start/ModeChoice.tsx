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
import { useLab } from "../auto/guided/lab/LabContext"
import { Orb } from "../auto/guided/shared/Orb"
import { useSerious } from "../auto/guided/shared/useSerious"
import "../core/look.css"
import "./start.css"

/** How the two options are laid out: side by side with their pictures (shipped), or as two rows (lab only). */
type Layout = "cards" | "rows"

/**
 * Where the chosen option goes in the morph out of the start screen (start.css): the assistant's
 * becomes its bubble and its picture the avatar; the wizard's grows into the wizard. Only the
 * chosen one is named, so the other leaves with the rest of the page.
 */
const NAMES = { auto: { card: "gd-bubble", art: "gd-orb" }, manual: { card: "st-grow", art: undefined } } as const

/**
 * One way to set the book up: a single soft card (a button) with its picture, its name and one
 * line. `suggested` keeps its arrow in view, a quiet nudge; the other's arrow comes in on hover.
 */
function Option({ artNode, way, picked, layout, art, fallback, title, tag, text, suggested, index, onPick }: { /** Drawn instead of the `art` picture (serious mode: the orb). */ artNode?: ReactNode; way: "auto" | "manual"; picked: boolean; layout: Layout; art: string; fallback: ReactNode; title: ReactNode; tag?: ReactNode; text: ReactNode; suggested?: boolean; index: number; onPick: () => void }) {
  const id = useId()
  const names = picked ? NAMES[way] : null
  const rows = layout === "rows"
  return (
    <button
      type="button"
      data-start-option={way}
      data-suggested={suggested || undefined}
      onClick={onPick}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      className={cn(
        "st-option st-in group relative flex min-w-0 rounded-[20px] bg-[var(--lc-bubble)] text-left focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[3px] focus-visible:outline-brand-500",
        rows ? "items-center gap-5 p-4 pr-5" : "flex-col items-stretch p-3 pb-6 lg:pb-7",
      )}
      style={{ "--st-i": index, viewTransitionName: names?.card } as CSSProperties}
    >
      <span
        className={cn("grid shrink-0 place-items-center overflow-hidden", rows ? "size-[72px] rounded-[14px] bg-[var(--lc-stage)] p-1.5" : "h-[clamp(140px,22vh,210px)] px-6 pt-5")}
      >
        <span className="st-art block h-full w-full" style={names?.art ? { viewTransitionName: names.art } : undefined}>
          {artNode ?? <Illustration name={art} fallback={fallback} />}
        </span>
      </span>
      <span className={cn("flex min-w-0 flex-1 flex-col", rows ? "gap-1" : "gap-1.5 px-3 pr-16 pt-4 lg:px-4 lg:pr-[68px] lg:pt-5")}>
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
          "st-go grid size-9 shrink-0 place-items-center rounded-full",
          suggested ? "bg-[var(--lc-accent-soft)] text-[var(--lc-accent-text)]" : "bg-[var(--lc-stage)] text-[var(--lc-ink)]",
          !rows && "absolute bottom-6 right-6 lg:bottom-7 lg:right-7",
        )}
      >
        <ArrowRight className="size-[18px]" />
      </span>
    </button>
  )
}

/**
 * Before the first step: how to set up the book. With the assistant (Beta), gently suggested: it
 * reads the PDF and suggests every setting. Or step by step, in the classic wizard. The two
 * options are buttons (Tab or the arrow keys move between them, Enter picks); leaving morphs the
 * chosen one into the next screen (AddBookFlow, start.css). `entrance`: the page comes in
 * staggered (off when coming back to it).
 */
export function ModeChoice({ onAuto, onManual, entrance = true }: { onAuto: () => void; onManual: () => void; entrance?: boolean }) {
  const { t } = useLingui()
  const layout: Layout = useLab()?.values.start === "rows" ? "rows" : "cards"
  const serious = useSerious()
  // Like the assistant's pages: centred in the window, scaled up on big windows, and the same
  // column as the assistant's, so the top bar doesn't move on the way in.
  const scroller = useRef<HTMLDivElement>(null)
  const { scale } = usePageScale(scroller)
  const wide = useWide()
  const headingId = useId()
  // The chosen option is named for the morph before it starts (its snapshot is taken right after).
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
    <div className={cn("lc-root flex h-full min-h-0 flex-1 flex-col", !entrance && "[&_.st-in]:animate-none")}>
      <FlowTopBar title={t`Add Book`} contentWidth={(wide ? 880 : 760) * scale} />
      <div ref={scroller} className="flex flex-1 flex-col overflow-y-auto">
        <div className={cn("m-auto flex w-full flex-col px-4 py-10 sm:px-6", layout === "rows" ? "max-w-[640px]" : "max-w-[760px] lg:max-w-[880px]")} style={{ zoom: scale } as CSSProperties}>
          <div className="st-in flex flex-col gap-2" style={{ "--st-i": 0 } as CSSProperties}>
            <h1 id={headingId} className="text-[26px] font-semibold leading-tight tracking-[-0.02em] lg:text-[30px]">
              <Trans>How do you want to set up this book?</Trans>
            </h1>
            <p className="text-[15px] text-[var(--lc-muted)] lg:text-[16px]">
              <Trans>Either way, you choose the PDF next.</Trans>
            </p>
          </div>
          <div role="group" aria-labelledby={headingId} onKeyDown={onKeyDown} className={cn("mt-8 grid gap-4 lg:mt-10", layout === "rows" ? "grid-cols-1" : "sm:grid-cols-2 lg:gap-5")}>
            <Option
              way="auto"
              picked={picked === "auto"}
              layout={layout}
              index={1}
              suggested
              art="wizard-hello"
              artNode={serious ? <span className="grid h-full w-full place-items-center"><Orb size={layout === "rows" ? 48 : 104} /></span> : undefined}
              fallback={<Sparkles className="size-10 text-brand-500" />}
              title={<Trans>With the assistant</Trans>}
              tag={<BetaTag quiet />}
              text={<Trans>It reads your PDF and suggests each setting for you to check.</Trans>}
              onPick={pick("auto", onAuto)}
            />
            <Option
              way="manual"
              picked={picked === "manual"}
              layout={layout}
              index={2}
              art="mode-manual"
              fallback={<SlidersHorizontal className="size-10 text-brand-500" />}
              title={<Trans>Step by step</Trans>}
              text={<Trans>Pick a preset and choose every setting yourself.</Trans>}
              onPick={pick("manual", onManual)}
            />
          </div>
          <p className="st-in mt-6 text-[13px] leading-relaxed text-[var(--lc-muted)]" style={{ "--st-i": 3 } as CSSProperties}>
            <Trans>The assistant is new and can get a suggestion wrong, so look over each one.</Trans>
          </p>
        </div>
      </div>
    </div>
  )
}
