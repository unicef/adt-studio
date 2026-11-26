import type { ReactNode } from "react"
import { DoneCheck } from "../live"
import type { NrLive } from "../model"

/** Whether a tile shows its check: its own data says done, or the whole run finished. */
export function isItemDone<T>(live: NrLive<T> | undefined, item: T, failedKeys?: ReadonlySet<string>): boolean {
  if (!live) return false
  const pageId = (item as { pageId?: unknown }).pageId
  if (failedKeys && typeof pageId === "string" && failedKeys.has(pageId)) return false
  return live.phase === "finished" || (live.itemDone?.(item) ?? false)
}

/** A tile with the run's check in its top-left corner when done. */
export function DoneTile({ done, children }: { done: boolean; children: ReactNode }) {
  return (
    <div className="relative size-full">
      {children}
      {done && (
        <span aria-hidden className="absolute top-[0.4em] left-[0.4em] z-10">
          <DoneCheck />
        </span>
      )}
    </div>
  )
}
