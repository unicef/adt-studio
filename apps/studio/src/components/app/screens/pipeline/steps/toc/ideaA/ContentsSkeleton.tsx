import type { CSSProperties } from "react"
import { BookPageSkeleton } from "../../shared/bookpage/BookPageScreen"
import { bookOfPath, placeholderRows, rememberedEntryCount } from "./entryMemory"

/** The contents, as the main part, and the page the selected entry opens on. */
export const CONTENTS_COLUMNS = "grid h-full min-h-0 grid-cols-[minmax(0,1.04fr)_minmax(0,1fr)]"

/** The outline while the entries load: bars by level, with dots, in the same rows as the real outline. */
const LEVELS = [1, 2, 2, 2, 1, 2, 3, 3, 2, 1, 2, 2]

/** As many rows as the contents had last time in this browser (`entryMemory`), so it does not collapse when it loads. */
export function OutlineSkeleton({ label }: { label?: string }) {
  const book = label ?? (typeof window === "undefined" ? "" : bookOfPath(window.location.pathname))
  const rows = placeholderRows(rememberedEntryCount(book))
  return (
    <ul data-skeleton="contents-outline" aria-hidden>
      {LEVELS.slice(0, rows).map((level, index) => (
        <li key={index} className={level === 1 && index > 0 ? "mt-2.5" : undefined}>
          <span className="flex h-[37px] items-center gap-2.5 pr-2.5" style={{ paddingLeft: 10 + (level - 1) * 26 }}>
            <span className="h-3 rounded bg-muted-foreground/20" style={{ width: level === 1 ? 200 : 150 + ((index * 37) % 90) }} />
            <span className="h-2.5 flex-1 self-center border-b border-dotted border-muted-foreground/30" />
            <span className="h-3 w-5 rounded bg-muted-foreground/20" />
          </span>
        </li>
      ))}
    </ul>
  )
}

export function EntryPageSkeleton() {
  return (
    <>
      <div aria-hidden className="flex h-10 shrink-0 items-center px-2">
        <span className="h-3.5 w-40 rounded bg-muted-foreground/15" />
      </div>
      <BookPageSkeleton />
    </>
  )
}

/** Contents while it loads (the boot skeleton). */
export function ContentsSkeleton() {
  return (
    <div data-skeleton="contents" style={{ "--dock-room": "0px" } as CSSProperties} className={CONTENTS_COLUMNS}>
      <div className="min-w-0 overflow-hidden border-r pt-3 pr-4">
        <div className="flex h-10 items-center px-2.5">
          <span className="h-3.5 w-36 rounded bg-muted-foreground/15" />
        </div>
        <OutlineSkeleton />
      </div>
      <div className="min-w-0 pt-3 pl-4">
        <EntryPageSkeleton />
      </div>
    </div>
  )
}
