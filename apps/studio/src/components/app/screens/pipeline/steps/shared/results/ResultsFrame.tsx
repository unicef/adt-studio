import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import { resultsFontSize } from "./resultsFontSize"

/**
 * The results frame (results design §2.1): header 36 · status 52 · toolbar 40 · content, 12 px apart, fixed
 * from the first frame in every state (loading, running again, failed, results, page view), so nothing
 * below them ever moves. The page never scrolls; lists and panes scroll inside the content row. The
 * content row is a size container; `--results-fs` is the list and pane text size.
 */
export function ResultsFrame({
  hex,
  header,
  status,
  toolbar,
  children,
  oneRow = false,
}: {
  hex: string
  header: ReactNode
  status: ReactNode
  /** In the one-row look it sits under the notice, and only when given (Accessibility check's scope and Type). */
  toolbar?: ReactNode
  children: ReactNode
  /**
   * Page-by-page screens (results figma round 9): one 48 px header row, then a notice row that takes room only
   * while it shows something (running, failed, empty, old version), then the content.
   */
  oneRow?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const measure = () => setWidth(node.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const style = { "--chrome-hex": hex, "--results-fs": `${resultsFontSize(width || 1280)}px` } as CSSProperties
  return (
    <div
      ref={ref}
      data-results-frame=""
      style={style}
      className={cn(
        "grid h-full min-h-0 w-full overflow-hidden px-6",
        oneRow ? "grid-rows-[48px_auto_minmax(0,1fr)] pt-4" : "grid-rows-[36px_52px_40px_minmax(0,1fr)] gap-y-3 pt-[18px]",
      )}
    >
      <div className="min-w-0">{header}</div>
      {oneRow ? (
        <div data-results-notice="" className="flex min-w-0 flex-col gap-2 pt-2 empty:hidden">
          {status}
          {toolbar}
        </div>
      ) : (
        <>
          <div className="min-w-0">{status}</div>
          <div className="min-w-0">{toolbar}</div>
        </>
      )}
      {/* The last row even when the empty notice row is hidden (it would otherwise move into its auto row). */}
      <div className={cn("@container/results relative min-h-0 min-w-0 text-[length:var(--results-fs)]", oneRow && "row-start-3")}>{children}</div>
    </div>
  )
}

/** Stage ink for the selected item's outline (results design §2.3). */
export const SELECTED_ITEM =
  "outline-2 outline-offset-0 outline-[color-mix(in_oklab,var(--chrome-hex)_78%,black)] bg-[color-mix(in_oklab,var(--chrome-hex)_7%,var(--card))] dark:outline-[color-mix(in_oklab,var(--chrome-hex)_62%,white)]"
export const FOCUS_ITEM =
  "outline-none focus-visible:outline-2 focus-visible:outline-[color-mix(in_oklab,var(--chrome-hex)_78%,black)] focus-visible:ring-3 focus-visible:ring-[color-mix(in_oklab,var(--chrome-hex)_22%,transparent)] dark:focus-visible:outline-[color-mix(in_oklab,var(--chrome-hex)_62%,white)]"
