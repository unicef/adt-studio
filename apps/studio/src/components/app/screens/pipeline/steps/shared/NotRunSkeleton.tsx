import { useRef, type CSSProperties } from "react"
import { useLingui } from "@lingui/react/macro"
import { getVariant } from "@/components/app/lab/variants"
import { LANDING_ASIDE, useDockOnCanvas } from "../landing/StepLandingLayout"
import { SKELETON_BAR, SKELETON_LINE } from "./StepLoadingSkeleton"

/**
 * The loader of a stage that never ran: the not-run frame itself (settings column + canvas) with
 * bars, built on the same column width token and run-slot heights as `StepLandingLayout`, so the
 * real screen replaces it without anything moving. Also centres the dock on the canvas column.
 */
export function NotRunSkeleton({ hex, announce = true }: { hex?: string; announce?: boolean }) {
  const { t } = useLingui()
  const rootRef = useRef<HTMLDivElement>(null)
  const asideRef = useRef<HTMLElement>(null)
  useDockOnCanvas(rootRef, asideRef)
  const runSlot = getVariant("runview") !== "current"
  return (
    <div
      ref={rootRef}
      role={announce ? "status" : undefined}
      aria-busy
      style={{ "--landing-aside": LANDING_ASIDE } as CSSProperties}
      className="relative h-full w-full overflow-hidden"
    >
      {announce && <span className="sr-only">{t`Loading…`}</span>}
      <aside ref={asideRef} aria-hidden className="absolute inset-y-0 left-0 z-10 flex w-(--landing-aside) flex-col overflow-hidden border-r bg-card motion-safe:animate-pulse">
        <div className="flex shrink-0 flex-col gap-4 border-b px-7 pt-7 pb-5 min-[2400px]:px-9">
          <div className="flex items-center gap-3.5">
            <div className="size-11 rounded-xl opacity-60" style={{ background: hex ?? "var(--muted)" }} />
            <div className={`h-6 w-44 ${SKELETON_BAR}`} />
          </div>
          <div className="flex flex-col gap-2">
            <div className={`h-3 w-full ${SKELETON_LINE}`} />
            <div className={`h-3 w-4/5 ${SKELETON_LINE}`} />
          </div>
          <div className="flex min-h-[88px] flex-col gap-2">
            <div className="h-10 w-44 rounded-md bg-muted min-[2400px]:h-11" />
            <div className={`h-2.5 w-3/4 ${SKELETON_LINE}`} />
          </div>
        </div>
        <div className="flex flex-1 flex-col px-7 pt-5 min-[2400px]:px-9">
          {runSlot && <div className="h-[34px] shrink-0" />}
          {[0, 1, 2].map((field) => (
            <div key={field} className="flex flex-col gap-2 border-b py-5">
              <div className={`h-3 w-28 ${SKELETON_BAR}`} />
              <div className="h-10 rounded-lg border bg-card" />
              <div className={`h-2.5 w-2/3 ${SKELETON_LINE}`} />
            </div>
          ))}
        </div>
      </aside>
      <div aria-hidden className="absolute inset-y-0 right-0 left-(--landing-aside) overflow-hidden bg-muted/40 motion-safe:animate-pulse">
        <div className="flex h-full flex-col gap-[clamp(14px,2.4vh,40px)] px-[clamp(24px,3vw,80px)] pt-[clamp(24px,3vh,64px)] pb-[104px]">
          <div className="flex flex-col gap-2">
            <div className={`h-6 w-3/5 ${SKELETON_BAR}`} />
            <div className={`h-3 w-2/5 ${SKELETON_LINE}`} />
          </div>
          <div className="grid min-h-0 flex-1 grid-cols-[1fr_clamp(36px,5vw,96px)_1fr]">
            <div className="rounded-2xl border bg-card" />
            <div />
            <div className="rounded-2xl border-2 border-dashed bg-card/60" />
          </div>
          <div className="flex h-[clamp(64px,11vh,112px)] gap-2.5">
            {Array.from({ length: 8 }, (_, index) => (
              <div key={index} className="aspect-square h-full rounded-lg border bg-card" />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

/** A stand-in for the floating dock while the app boots (the real dock arrives with the book data). */
export function DockPlaceholder() {
  return (
    <div
      aria-hidden
      className="fixed bottom-5 left-[var(--dock-center,50%)] z-30 h-14 w-[400px] -translate-x-1/2 rounded-2xl border bg-card/92 shadow-[0_16px_40px_-18px_rgba(0,0,0,0.35)] max-[1099px]:w-[300px]"
    />
  )
}
