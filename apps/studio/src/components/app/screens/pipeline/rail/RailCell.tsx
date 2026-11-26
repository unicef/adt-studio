import { cn } from "@/lib/utils"
import { RailThumb } from "./RailThumb"
import { AMBER_TEXT, CountPill, RAIL_INK, RAIL_SELECTED, type RailItemProps } from "./RailRow"

/** B: a thumbnail as wide as its column, a 24 px caption under it (number · state word · edited dot · count). */
export function RailCell({ entry, selected, focused, stateWord, name, shotWidth, onClick, columns }: RailItemProps & { columns: number }) {
  const amber = entry.state === "failed" || entry.state === "stale"
  return (
    <div
      role="gridcell"
      id={`rail-opt-${entry.key}`}
      data-rail-key={entry.key}
      aria-selected={selected}
      aria-label={name}
      tabIndex={focused ? 0 : -1}
      onClick={onClick}
      className={cn(
        "flex size-full cursor-default flex-col gap-0 rounded-[8px] p-0 select-none",
        "focus-visible:ring-2 focus-visible:ring-[color-mix(in_oklab,var(--rail-hex)_55%,transparent)]",
        // The thumbnail fills the cell, so the outline sits just outside it.
        selected ? cn(RAIL_SELECTED, "outline-offset-1") : "outline-none hover:bg-muted",
      )}
    >
      <RailThumb entry={entry} shotWidth={shotWidth} />
      <span aria-hidden className="flex h-6 min-w-0 items-center gap-1 px-0.5 text-[11px] leading-none">
        <span className={cn("shrink-0 font-mono font-bold tabular-nums text-foreground", selected && RAIL_INK, entry.leftOut && "text-muted-foreground line-through")}>
          {entry.pageNumber ?? entry.title}
        </span>
        {stateWord && columns < 3 && (
          <span className={cn("min-w-0 truncate font-semibold", amber ? AMBER_TEXT : "text-muted-foreground")}>{stateWord}</span>
        )}
        <span className="flex-1" />
        {entry.edited && <span className="size-[7px] shrink-0 rounded-full bg-[var(--rail-hex)]" />}
        <CountPill entry={entry} selected={selected} />
      </span>
    </div>
  )
}
