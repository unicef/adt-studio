import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { Trans } from "@lingui/react/macro"
import { Check } from "lucide-react"
import type { SetupRecommendation } from "@adt/types"
import { cn } from "@/lib/utils"
import { Screen } from "../shared/PreviewChoices"
import { CompactOptionsContext } from "../shared/optionsLayout"
import { swapName } from "../shared/motion"
import { screenPages, useDescribe, useScreenImages } from "../shared/screens/pages"
import { SCREEN } from "../shared/screens/layouts"
import { useBox } from "../shared/screens/useBox"
import type { Look } from "../shared/screens/look"
import { TermLabel } from "../shared/TermTag"
import { Fold, OthersToggle, RESCALE, RESCALE_MS } from "./OtherOptions"
import { UNDER_REPLY, useCheckSays, WizardReply } from "./WizardReply"
import { PAGE, REFIT, RESCALING, SQUEEZE, TIGHT } from "../layout/useSqueeze"
import { WIDE } from "../layout/useWide"

/** The book as it would come out with the current picks, on one of the user's pages. */
export function Picture({ rec, look, page, file, className }: { rec: SetupRecommendation; look: Look; page: number; file: File | null | undefined; className?: string }) {
  const pages = screenPages(rec, look.pageGrouping, page)
  const srcs = useScreenImages(file, pages)
  const describe = useDescribe()
  const { ref, box } = useBox<HTMLSpanElement>()
  return (
    <span ref={ref} role="img" aria-label={describe(look, "desktop", pages)} className={cn("relative grid shrink-0 place-items-center overflow-hidden rounded-[12px] bg-[var(--lc-stage,var(--muted))]", className)}>
      {box.w > 0 && <Screen shown={look} srcs={srcs} width={fitWidth(box)} />}
    </span>
  )
}

/** The widest book screen (16:10) that fits a box with room around it. */
function fitWidth(box: { w: number; h: number }): number {
  return Math.max(80, Math.min(box.w - 28, ((box.h - 28) * SCREEN.desktop.w) / SCREEN.desktop.h))
}

/** How long after a pick in Other options a lost focus is still put back on its row. */
const PICK_FOCUS_MS = 1500

function PickTag({ changed }: { changed: boolean }) {
  return (
    <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-full bg-brand-700 px-2.5 py-0.5 text-[12px] font-semibold text-primary-foreground">
      <Check className="size-3 stroke-[3]" />
      {changed ? <Trans>Your pick</Trans> : <Trans>Recommended</Trans>}
    </span>
  )
}

// eslint-disable-next-line lingui/no-unlocalized-strings -- a CSS length, never shown
const vh = (n: number, min: number, max: number) => `clamp(${min}px, calc(var(--gd-vh, 1vh) * ${n} - var(--gd-squeeze, 0px)), ${max}px)`

type SurePickProps = { picture: ReactNode; pictureKey?: string; label?: ReactNode; after?: ReactNode; title: ReactNode; term?: string; hint?: ReactNode; result?: ReactNode; changed: boolean; badge?: boolean; labelId: string; others: boolean; children?: ReactNode }

/**
 * A pick the engine is sure of, shown as the assistant's reply under the question. "Other options"
 * opens the other answers; the card shrinks to make room instead of the page growing. `pictureKey`
 * keeps the picture mounted while the pick changes.
 */
export function SurePick({ picture, pictureKey, label, title, term, hint, result, after, changed, badge = true, labelId, others, children }: SurePickProps) {
  const [open, setOpen] = useState(false)
  // The picture's height eases only while the options open or close: easing it while useSqueeze
  // fits the page to the window would make the two chase each other forever.
  const [rescaling, setRescaling] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const toggle = () => {
    const next = !open
    const page = root.current?.closest<HTMLElement>(PAGE)
    // Mid-animation, a click reverses it where it is; a narrow window scrolls and is never squeezed.
    if (!page || rescaling || !window.matchMedia(WIDE).matches) {
      setRescaling(true)
      setOpen(next)
      return
    }
    // The page fits the window by shrinking its pictures (useSqueeze), and the open and closed
    // layouts need different amounts. Fit the end layout first, unpainted, then animate to it, so
    // the pictures and the options reach their final places together instead of snapping after.
    const squeeze = () => [page.style.getPropertyValue(SQUEEZE), page.hasAttribute(TIGHT)] as const
    const restore = ([v, tight]: readonly [string, boolean]) => {
      page.style.setProperty(SQUEEZE, v)
      page.toggleAttribute(TIGHT, tight)
    }
    const scroller = page.closest<HTMLElement>("[data-gd-scroller]")
    const top = scroller?.scrollTop ?? 0
    const from = squeeze()
    let to = from
    page.setAttribute("data-gd-measuring", "")
    try {
      flushSync(() => setOpen(next))
      page.dispatchEvent(new Event(REFIT))
      to = squeeze()
      flushSync(() => setOpen(!next))
      restore(from)
      // The shorter end layout may have pulled the scroll position up.
      if (scroller) scroller.scrollTop = top
      void page.offsetHeight
    } finally {
      page.removeAttribute("data-gd-measuring")
    }
    void page.offsetHeight
    flushSync(() => {
      setRescaling(true)
      setOpen(next)
    })
    restore(to)
  }
  useEffect(() => {
    if (!rescaling) return
    const t = window.setTimeout(() => setRescaling(false), RESCALE_MS + 50)
    return () => window.clearTimeout(t)
  }, [rescaling, open])
  const optionsId = useId()
  const says = useCheckSays()
  // The picked card leaves the list (and focus with it), so focus goes to the Other options row, not the page's top.
  const toggleRef = useRef<HTMLButtonElement>(null)
  const picked = useRef(0)
  useEffect(() => {
    if (!picked.current) return
    const active = document.activeElement
    if (active && active !== document.body && active.isConnected) {
      if (performance.now() - picked.current > PICK_FOCUS_MS) picked.current = 0
      return
    }
    picked.current = 0
    toggleRef.current?.focus({ preventScroll: true })
  })
  const card = (
      <section className={cn("flex flex-col gap-5 lg:flex-row lg:items-center lg:gap-8", says != null ? "rounded-[16px] bg-[var(--lc-stage,var(--muted))] p-4 lg:p-5" : "lc-surface p-4 sm:p-5 lg:p-6")}>
        {picture && (
          <div
            className={cn("relative w-full shrink-0 lg:w-[50%] [&>*>*]:!h-full [&>*>*]:!w-full", rescaling && cn("transition-[height]", RESCALE), open ? "max-lg:!h-[96px]" : "max-lg:!h-[160px]")}
            style={{ height: open ? vh(16, 110, 180) : vh(says != null ? 32 : 38, 190, 420), viewTransitionName: `pick-${labelId}` }}
          >
            <div key={pictureKey ?? (typeof title === "string" ? title : undefined)} className="gd-pick-in contents">
              {picture}
            </div>
            {term && <TermLabel size={open ? "sm" : "md"}>{term}</TermLabel>}
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-2.5">
          <span className="flex flex-col items-start gap-2" style={{ viewTransitionName: swapName(`${labelId}-title`, typeof title === "string" ? title : ""), viewTransitionClass: "gd-swap gd-swap-start" } as CSSProperties}>
            {(badge || changed) && <PickTag changed={changed} />}
            <span className={cn("font-semibold leading-tight tracking-[-0.015em]", open ? "text-[20px] lg:text-[22px]" : "text-[24px] lg:text-[28px]")}>{title}</span>
          </span>
          {hint && <p className="text-[16px] leading-snug text-foreground/75 lg:text-[17px]">{hint}</p>}
          {result && (
            <Fold open={!open}>
              <div className="pt-1 text-[14px] leading-snug text-muted-foreground">{result}</div>
            </Fold>
          )}
        </div>
      </section>
  )
  return (
    <div ref={root} data-pick {...{ [RESCALING]: rescaling || undefined }} className="flex flex-col gap-5">
      {label && (
        <h2 id={labelId} className={QUESTION}>
          {label}
        </h2>
      )}
      {says != null ? <WizardReply says={says}>{card}</WizardReply> : card}
      {after && <div className={cn(says != null && UNDER_REPLY)}>{after}</div>}
      {others && (
        <div className={cn("flex flex-col gap-3", says != null && UNDER_REPLY)}>
          <OthersToggle ref={toggleRef} open={open} onToggle={toggle} controls={optionsId} />
          <Fold open={open} id={optionsId}>
            <div className="pb-1 pt-1" onClickCapture={() => (picked.current = performance.now())}>
              <CompactOptionsContext.Provider value="others">{children}</CompactOptionsContext.Provider>
            </div>
          </Fold>
        </div>
      )}
    </div>
  )
}

export const QUESTION = "text-[26px] font-semibold leading-tight tracking-[-0.02em] lg:text-[30px]"
export const QUESTION_STACKED = "text-[22px] font-semibold leading-tight tracking-[-0.015em]"

/** The pick's picture area, sized for a screen: full width on a phone, beside the words from sm up. */
// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, never shown
export const PICTURE = "h-[160px] w-full sm:h-[170px] sm:w-[270px] lg:h-[max(120px,calc(clamp(220px,calc(var(--gd-vh,1vh)*32),360px)-var(--gd-squeeze,0px)))] lg:w-[clamp(340px,calc(var(--gd-vh,1vh)*50),560px)]"
