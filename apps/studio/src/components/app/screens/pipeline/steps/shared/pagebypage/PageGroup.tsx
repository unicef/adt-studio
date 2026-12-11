import { useId, type ReactNode } from "react"

/** The version picker's trigger on page-by-page screens (page headers and the header). */
// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
export const PAGE_PICKER = "h-7 gap-1 rounded-md border bg-card px-1.5 text-[11.5px]! font-semibold! text-foreground hover:bg-muted"

/**
 * One page's group (page-by-page results): a slim pinned header (thumbnail, "Page 6 · 2 pictures", the
 * version picker or the step's action on the right) over the page's items. `data-page-anchor` is what the
 * page list scrolls to and the scroll spy reads.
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
  return (
    <section data-page-anchor={anchor} aria-labelledby={headingId} className="pb-6">
      <header className="sticky top-0 z-10 mb-3 flex h-12 items-center gap-2.5 border-b bg-[color:var(--pbp-surface)]">
        {thumb}
        <h3 id={headingId} className="flex min-w-0 items-baseline gap-1.5 truncate text-[14px] font-semibold text-foreground">
          {title}
          {sub && <span className="truncate text-[13px] font-normal text-muted-foreground">· {sub}</span>}
        </h3>
        <span className="flex-1" />
        {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
      </header>
      {children}
    </section>
  )
}
