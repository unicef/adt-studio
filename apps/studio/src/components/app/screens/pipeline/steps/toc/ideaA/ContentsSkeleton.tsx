import { bookOfPath, placeholderRows, rememberedEntryCount } from "./entryMemory"

/** The outline while the entries load: bars by level, with leaders, in the same rows as the real outline. */
const LEVELS = [1, 2, 2, 2, 1, 2, 3, 3, 2, 1, 2, 2]

/** As many rows as the contents had last time in this browser (`entryMemory`), so it does not collapse when it loads. */
export function OutlineSkeleton({ label }: { label?: string }) {
  const book = label ?? (typeof window === "undefined" ? "" : bookOfPath(window.location.pathname))
  const rows = placeholderRows(rememberedEntryCount(book))
  return (
    <ul data-skeleton="contents-outline" aria-hidden>
      {LEVELS.slice(0, rows).map((level, index) => (
        <li key={index} className={level === 1 && index > 0 ? "mt-4" : undefined}>
          <span className="flex h-[38px] items-center gap-3 pr-[44px]" style={{ paddingLeft: 12 + (level - 1) * 28 }}>
            <span className="h-3 rounded bg-muted-foreground/20" style={{ width: level === 1 ? 200 : 150 + ((index * 37) % 90) }} />
            <span className="h-2.5 flex-1 self-center border-b border-dotted border-muted-foreground/30" />
            <span className="h-3 w-5 rounded bg-muted-foreground/20" />
          </span>
        </li>
      ))}
    </ul>
  )
}

/** Contents A while it loads (the screen's own loading state and the boot skeleton). */
export function ContentsSkeleton() {
  return (
    <div data-skeleton="contents" className="h-full min-h-0 overflow-hidden">
      <div className="mx-auto max-w-[920px] px-8 pt-6">
        <OutlineSkeleton />
      </div>
    </div>
  )
}
