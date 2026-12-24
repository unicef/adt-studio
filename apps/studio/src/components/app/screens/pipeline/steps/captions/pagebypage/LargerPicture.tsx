import { useCallback, useEffect, useRef } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { KeptImage } from "@/components/app/ui/KeptImage"
import { cn } from "@/lib/utils"
import { pictureUrl } from "./pictureUrl"

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  return !!element && (element.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName))
}

/* eslint-disable lingui/no-unlocalized-strings -- Tailwind classes, not UI text */
const ARROW =
  "absolute top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-white text-zinc-900 shadow-md ring-1 ring-black/10 transition-opacity hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-0 motion-reduce:transition-none"
/* eslint-enable lingui/no-unlocalized-strings */

/**
 * One picture large, where the page was; the page list and the descriptions stay beside it. The arrows (the keys too,
 * when not typing) go through every picture the filters show, also on other pages. Esc goes back to the page.
 */
export function LargerPicture({
  label,
  imageId,
  position,
  total,
  hasPrevious,
  hasNext,
  onUnpicked,
  onStep,
  onClose,
}: {
  label: string
  imageId: string | null
  position: number
  total: number
  hasPrevious: boolean
  hasNext: boolean
  /** Set when another page was opened from the list: its first picture shows, and becomes the picked one. */
  onUnpicked: (() => void) | null
  onStep: (dir: 1 | -1) => void
  onClose: () => void
}) {
  const { t } = useLingui()
  const latest = useRef({ onStep, onClose })
  latest.current = { onStep, onClose }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
      // A menu or a dialog over the screen has its own keys.
      if ((event.target as HTMLElement | null)?.closest?.('[role="dialog"], [role="menu"], [role="listbox"]')) return
      if (event.key === "Escape") {
        event.preventDefault()
        latest.current.onClose()
      } else if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && !isTyping(event.target)) {
        event.preventDefault()
        latest.current.onStep(event.key === "ArrowRight" ? 1 : -1)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  useEffect(() => onUnpicked?.())
  const back = useCallback((button: HTMLButtonElement | null) => button?.focus({ preventScroll: true }), [])

  return (
    <section aria-label={t`The picture, larger`} data-larger-picture="" className="flex min-h-0 flex-1 flex-col px-2">
      <div className="flex h-10 shrink-0 items-center justify-between gap-3">
        <button
          ref={back}
          type="button"
          onClick={onClose}
          className="-ml-1 inline-flex h-8 items-center gap-1.5 rounded-lg px-1.5 text-[14px] font-semibold text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ChevronLeft aria-hidden className="size-4" />
          <Trans>Back to the page</Trans>
          {/* eslint-disable-next-line lingui/no-unlocalized-strings -- key cap */}
          <kbd className="ml-2 rounded-md bg-muted px-1.5 py-0.5 font-sans text-[12px] font-normal text-muted-foreground">Esc</kbd>
        </button>
        <span aria-live="polite" className="shrink-0 text-[14px] text-muted-foreground tabular-nums">
          {t`Picture ${position} of ${total}`}
        </span>
      </div>
      <div className="relative max-h-[560px] min-h-0 flex-1 overflow-hidden rounded-xl bg-muted">
        {imageId && <KeptImage key={imageId} alt="" src={pictureUrl(label, imageId)} className="size-full object-contain p-[6%]" />}
        <button type="button" onClick={() => onStep(-1)} disabled={!hasPrevious} aria-label={t`Previous picture`} className={cn(ARROW, "left-2.5")}>
          <ChevronLeft aria-hidden className="size-5" />
        </button>
        <button type="button" onClick={() => onStep(1)} disabled={!hasNext} aria-label={t`Next picture`} className={cn(ARROW, "right-2.5")}>
          <ChevronRight aria-hidden className="size-5" />
        </button>
      </div>
      <p className="shrink-0 py-2.5 text-[13.5px] text-muted-foreground">
        <Trans>← and → show the next picture, also on other pages</Trans>
      </p>
    </section>
  )
}
