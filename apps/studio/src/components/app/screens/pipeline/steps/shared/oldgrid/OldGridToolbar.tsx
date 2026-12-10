import { useEffect, useRef, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { StepSearch } from "../StepSearch"
import { PageJumpInput } from "../list/PageJumpInput"
import { FilterChips, type FilterChip } from "./FilterChips"
import { SizeSwitch } from "./SizeSwitch"

export const TOOLBAR_HEIGHT = "h-9"

/** True while the element's content is wider than its box (the chips scroll sideways). */
function useOverflowing<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [overflowing, setOverflowing] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const update = () => setOverflowing(element.scrollWidth > element.clientWidth + 1)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    if (element.firstElementChild) observer.observe(element.firstElementChild)
    return () => observer.disconnect()
  }, [])
  return [ref, overflowing] as const
}

/**
 * Old grid+ toolbar: one 36 px line on both stages. Search, the filter chips with counts (they scroll sideways in
 * a narrow split view instead of wrapping), Go to page and the S / M / L card size.
 */
export function OldGridToolbar<F extends string>({
  search,
  onSearch,
  matches,
  filters,
  filter,
  onFilter,
  pages,
  onJump,
  hex,
}: {
  search: string
  onSearch: (value: string) => void
  matches?: { shown: number; total: number }
  filters: readonly FilterChip<F>[]
  filter: F
  onFilter: (value: F) => void
  pages: readonly { pageId: string; pageNumber: number }[]
  onJump: (pageId: string) => void
  hex: string
}) {
  const { t } = useLingui()
  const [chipsRef, chipsOverflow] = useOverflowing<HTMLDivElement>()
  return (
    <div className={cn("@container/oldbar flex shrink-0 items-center gap-2", TOOLBAR_HEIGHT)}>
      {/* The search gives way first (down to 140 px), so the chips keep their room; they only scroll sideways (with a fade) when even that is not enough. */}
      <StepSearch value={search} onChange={onSearch} placeholder={t`Find a page or text`} ariaLabel={t`Find a page or text`} matches={matches} className="w-auto min-w-[140px] flex-1 shrink-[20] basis-[200px] max-w-[280px]" />
      <div ref={chipsRef} data-overflow={chipsOverflow || undefined} className="min-w-0 flex-[0_1_auto] overflow-x-auto [scrollbar-width:none] data-[overflow]:[mask-image:linear-gradient(to_right,black_calc(100%-20px),transparent)] [&::-webkit-scrollbar]:hidden">
        <FilterChips options={filters} value={filter} onChange={onFilter} ariaLabel={t`Show pages`} accent={hex} className="w-max" />
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        <PageJumpInput pages={pages} onJump={(page) => onJump(page.pageId)} notFound={(value) => t`There is no page ${value}.`} className="shrink-0 @max-[680px]/oldbar:hidden" />
        <SizeSwitch />
      </div>
    </div>
  )
}
