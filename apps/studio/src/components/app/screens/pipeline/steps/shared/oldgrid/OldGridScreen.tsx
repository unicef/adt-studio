import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { Trans } from "@lingui/react/macro"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { OLDGRID_BODY } from "./layout"
import { recallGrid, rememberGrid } from "./pageOpen"

/** "No pages match" in the grid's place: one centred line, the same height whatever the filter. */
export function NoPagesMatch({ onClear }: { onClear: () => void }) {
  return (
    <div className="flex h-40 items-center justify-center gap-3 rounded-xl border border-dashed text-[13px] text-muted-foreground motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200">
      <span>
        <Trans>No pages match</Trans>
      </span>
      <Button variant="quiet" size="compact" onClick={onClear}>
        <Trans>Clear filters</Trans>
      </Button>
    </div>
  )
}

/**
 * A page click opens the full page view: remembers the grid's scroll when a page opens in the full page view, and puts it back (with
 * the page you came from) when the grid mounts again.
 */
function useGridReturn(memoryKey: string, ready: boolean) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const top = useRef(0)
  const [cameFrom, setCameFrom] = useState<string | null>(() => recallGrid(memoryKey)?.pageId ?? null)
  const restored = useRef(false)

  useLayoutEffect(() => {
    if (!ready || restored.current) return
    restored.current = true
    const memory = recallGrid(memoryKey)
    const viewport = viewportRef.current
    if (!memory || !viewport) return
    viewport.scrollTop = memory.top
    if (!memory.walked) return
    // Walked to another page: bring that page's card into view instead (EP05).
    const card = viewport.querySelector<HTMLElement>(`[data-page-card="${CSS.escape(memory.pageId)}"]`)
    if (!card) return
    const box = card.getBoundingClientRect()
    const view = viewport.getBoundingClientRect()
    if (box.top < view.top || box.bottom > view.bottom) viewport.scrollTop += box.top - view.top - (view.height - box.height) / 2
  }, [ready, memoryKey])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const onScroll = () => {
      top.current = viewport.scrollTop
    }
    viewport.addEventListener("scroll", onScroll, { passive: true })
    return () => {
      viewport.removeEventListener("scroll", onScroll)
      // The grid unmounts because a page opened as its own screen: the URL already names it.
      const page = new URLSearchParams(window.location.search).get("page")
      if (page) rememberGrid(memoryKey, top.current, page)
    }
  }, [memoryKey])

  return { viewportRef, cameFrom, clearCameFrom: () => setCameFrom(null) }
}

/**
 * Old grid+ (Extract and Sectioning): header · run / outcome rows · the slim status line · the toolbar · the page
 * grid, in one scrolling column. A card opens the full page view; Back lands on the same spot with that card ringed.
 */
export function OldGridScreen({
  heading,
  top,
  status,
  toolbar,
  memoryKey,
  ready,
  children,
}: {
  heading: ReactNode
  /** Rows that come and go with a run (the outcome of a failed or stopped run). */
  top?: ReactNode
  status: ReactNode
  toolbar: ReactNode
  memoryKey: string
  /** The grid has its final geometry (the page shape is known), so a saved scroll can be put back. */
  ready: boolean
  /** The grid; gets the page you came back from to highlight it. */
  children: (cameFrom: string | null) => ReactNode
}) {
  const grid = useGridReturn(memoryKey, ready)
  return (
    <div data-oldgrid="" className="relative flex h-full min-h-0 w-full" onPointerDownCapture={grid.cameFrom ? grid.clearCameFrom : undefined}>
      <ScrollArea className="h-full min-w-0 flex-1" viewportRef={grid.viewportRef}>
        <div className={OLDGRID_BODY}>
          {heading}
          {top}
          {status}
          {toolbar}
          {children(grid.cameFrom)}
        </div>
      </ScrollArea>
    </div>
  )
}

/** The header line of the grid column (the same as `StepBody`'s). */
export function OldGridHeading({ title, meta, actions }: { title: ReactNode; meta?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex min-h-9 shrink-0 items-center gap-3">
      <div className="flex min-w-0 items-baseline gap-3">
        <h1 data-step-heading="" tabIndex={-1} className="text-[19px] font-bold tracking-[-0.01em] outline-none">
          {title}
        </h1>
        {meta && <span className="font-mono text-[11px] text-muted-foreground">{meta}</span>}
      </div>
      <div className="ml-auto flex items-center gap-2">{actions}</div>
    </div>
  )
}
