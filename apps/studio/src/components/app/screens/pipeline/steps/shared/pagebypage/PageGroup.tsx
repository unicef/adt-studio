import { useId, useLayoutEffect, useRef, type ReactNode } from "react"

/** The version picker's trigger on page-by-page screens (page headers and the header). */
// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
export const PAGE_PICKER = "h-7 gap-1 rounded-md border bg-card px-1.5 text-[11.5px]! font-semibold! text-foreground hover:bg-muted"

/**
 * One page's group (page-by-page results): a pinned page header (thumbnail, "Page 6 · 2 pictures", the
 * version picker or the step's action on the right) over the page's items. `data-page-anchor` is what the
 * page list scrolls to and the scroll spy reads.
 *
 * The header (results figma "Page header", picked A): 72 px at rest with a 52 px thumbnail and an 18 px
 * title; once the page's top reaches the top of the column, the next 24 px of scroll shrink it to its
 * stuck look (48 px, 30 px thumbnail, 14 px title) and fade a shadow in. Only position, scale and opacity
 * change, tied to the scroll (`pbp-head` in globals.css), so nothing below moves. The header sticks 24 px
 * above the column's top: its visible part is the bottom 48 px. The next page's header pushes it out.
 */
export function PageGroup({
  anchor,
  thumb,
  title,
  sub,
  right,
  children,
}: {
  anchor: string
  thumb: ReactNode
  title: ReactNode
  sub?: ReactNode
  right?: ReactNode
  children: ReactNode
}) {
  const headingId = useId()
  const headRef = useRef<HTMLElement>(null)
  const thumbRef = useRef<HTMLSpanElement>(null)
  // The title slides left by what the thumbnail loses when it shrinks (transforms leave the layout alone).
  useLayoutEffect(() => {
    const head = headRef.current
    const box = thumbRef.current
    if (!head || !box) return
    const set = () => head.style.setProperty("--pbp-tw", `${box.offsetWidth}px`)
    set()
    const observer = new ResizeObserver(set)
    observer.observe(box)
    return () => observer.disconnect()
  }, [])
  return (
    <section data-page-anchor={anchor} aria-labelledby={headingId} className="relative pb-6 [timeline-scope:--pbp-page]">
      <span aria-hidden className="pointer-events-none absolute top-0 left-0 h-6 w-px [view-timeline:--pbp-page_block]" />
      <header ref={headRef} data-pbp-head="" className="sticky -top-6 z-10 mb-1 h-[72px] bg-[color:var(--pbp-surface)]">
        <div data-pbp-row="" className="flex h-full items-center gap-3">
          <span ref={thumbRef} data-pbp-thumb="" className="flex shrink-0 origin-left [--pt-h:52px]">
            {thumb}
          </span>
          <h3
            id={headingId}
            data-pbp-title=""
            className="flex min-w-0 origin-left items-baseline gap-1.5 truncate text-[18px] leading-6 font-semibold tracking-tight text-foreground"
          >
            {title}
            {sub && <span className="truncate text-[14px] font-normal tracking-normal text-muted-foreground">· {sub}</span>}
          </h3>
          <span className="flex-1" />
          {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
        </div>
        {/* White band with a hairline at rest (board card 10, user 21 Dec: "white with a hairline", not a grey stripe). */}
        <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-border" />
        <span aria-hidden data-pbp-shadow="" className="pointer-events-none absolute inset-x-0 -bottom-px h-px opacity-0 shadow-[0_6px_12px_-6px_rgb(0_0_0/0.18)]" />
      </header>
      {children}
    </section>
  )
}
