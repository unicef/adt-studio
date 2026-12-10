import { useLingui } from "@lingui/react/macro"
import { ChevronLeft, ChevronRight, Eye, LayoutGrid } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { cn } from "@/lib/utils"
import { HeaderButtonTile } from "../headerButton"
import { Count } from "../oldgrid/Count"
import type { CheckNav } from "./checkNav"

export type ScopeNavModel = Pick<CheckNav, "scope" | "position" | "total" | "lookCount" | "lookTotal" | "prevId" | "nextId" | "goTo" | "enterScope" | "leaveScope" | "onClose">

/**
 * What ‹ › walk: "Every page" or "To check" (not "All", which sat beside "All pages" and read as the same thing). A labelled two-way switch beside the arrows (not an icon
 * inside the page counter): the scope decides what the arrows and ← → do, so it sits next to them, in words, and the
 * header has room for it at every strip width. Shown only in a book that had pages to check.
 */
export function ScopeSwitch({ nav, compact = false }: { nav: ScopeNavModel; compact?: boolean }) {
  const { t } = useLingui()
  const inScope = nav.scope === "look"
  if (!inScope && nav.lookTotal === 0) return null
  return (
    <ToggleGroup
      type="single"
      variant="chip"
      size="xs"
      value={nav.scope}
      onValueChange={(next) => {
        if (next === "look" && !inScope) nav.enterScope()
        if (next === "all" && inScope) nav.leaveScope()
      }}
      aria-label={t`Pages the arrows walk through`}
      className="h-9 shrink-0 gap-0.5 rounded-[10px] border bg-muted/40 p-[3px]"
      data-scope-switch={nav.scope}
    >
      <ToggleGroupItem value="all" className="px-2.5 text-[12px] font-semibold" title={t`‹ › walk every page`}>
        {t`Every page`}
      </ToggleGroupItem>
      <ToggleGroupItem
        value="look"
        disabled={!inScope && nav.lookCount === 0}
        className="px-2.5 text-[12px] font-semibold data-[state=on]:text-[#92400e] dark:data-[state=on]:text-[#fcd34d]"
        title={t`‹ › walk only the pages to check`}
        aria-label={compact && inScope ? t`To check` : undefined}
      >
        <Eye aria-hidden className="size-3.5 text-[#b45309] dark:text-[#fbbf24]" strokeWidth={2.4} />
        {!compact && <span>{t`To check`}</span>}
        {/* The count is what is left to check; in scope the counter beside the arrows already says "n of N to check". */}
        {!inScope && (
          <Badge asChild variant="count">
            <span className="text-[#b45309] dark:text-[#fbbf24]" aria-label={compact ? t`${nav.lookCount} to check` : undefined}>
              <Count value={nav.lookCount} />
            </span>
          </Badge>
        )}
      </ToggleGroupItem>
    </ToggleGroup>
  )
}

/**
 * The page view's header, right side (Extract, later Sectioning): the scope switch · ‹ "Page n of N" › · All pages.
 * The counter is plain text with a fixed width and tabular figures, so switching scope never moves the arrows.
 */
export function PageScopeNav({ nav, compact = false }: { nav: ScopeNavModel; compact?: boolean }) {
  const { t } = useLingui()
  const inScope = nav.scope === "look"
  const where = inScope ? t`${nav.position} of ${nav.total} to check` : t`Page ${nav.position} of ${nav.total}`
  return (
    <>
      <ScopeSwitch nav={nav} compact={compact} />
      <div className="flex shrink-0 items-center gap-1" role="group" aria-label={t`Page navigation`}>
        <Button variant="raised" size="icon-header" onClick={() => nav.prevId && nav.goTo(nav.prevId)} disabled={!nav.prevId} title={inScope ? t`Previous page to check` : t`Previous page`} aria-label={inScope ? t`Previous page to check` : t`Previous page`} data-page-nav="prev">
          <ChevronLeft />
        </Button>
        <span className={cn("grid h-9 place-items-center px-1 text-[12.5px] font-semibold whitespace-nowrap tabular-nums", compact ? "min-w-[92px]" : "min-w-[112px]", inScope ? "text-[#92400e] dark:text-[#fcd34d]" : "text-muted-foreground")} aria-live="polite" data-page-where="">
          <span key={nav.scope} className="motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150">
            {where}
          </span>
        </span>
        <Button variant="raised" size="icon-header" onClick={() => nav.nextId && nav.goTo(nav.nextId)} disabled={!nav.nextId} title={inScope ? t`Next page to check` : t`Next page`} aria-label={inScope ? t`Next page to check` : t`Next page`} data-page-nav="next">
          <ChevronRight />
        </Button>
      </div>
      <Button variant="raised" size="header" onClick={nav.onClose} title={t`Back to the page grid`} data-page-nav="grid">
        <HeaderButtonTile icon={LayoutGrid} />
        {t`All pages`}
      </Button>
    </>
  )
}
