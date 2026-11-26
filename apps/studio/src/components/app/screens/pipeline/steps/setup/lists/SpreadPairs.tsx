import { Trans, useLingui } from "@lingui/react/macro"
import { Link2 } from "lucide-react"
import { getSourcePdfThumbnailUrl } from "@/api/client"
import { cn } from "@/lib/utils"
import { SELECTED_ITEM } from "../../shared/results/ResultsFrame"
import type { SpreadItem } from "../useSetupChecks"

/**
 * The Spreads lens list (extract-sectioning design §3.2): facing pages in pairs, the possible spreads first (dashed
 * amber, `Possible spread`), then the ones kept as two pages and the joined ones. With nothing found the lens still
 * answers "did it look for spreads?" and offers to mark one yourself.
 */
export function SpreadPairs({
  label,
  items,
  selectedKey,
  onSelect,
  onMark,
}: {
  label: string
  items: readonly SpreadItem[]
  selectedKey: string | null
  onSelect: (key: string) => void
  onMark: () => void
}) {
  const { t } = useLingui()
  if (items.length === 0)
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 pb-24 text-center">
        <p className="text-[0.95em] font-semibold text-foreground">
          <Trans>No pictures run across two pages.</Trans>
        </p>
        <button type="button" onClick={onMark} className="h-8 rounded-lg border bg-card px-3 text-[0.85em] font-semibold hover:bg-muted">
          <Trans>Mark a spread yourself</Trans>
        </button>
      </div>
    )
  return (
    <div className="absolute inset-0 overflow-y-auto overscroll-contain pr-1 pb-24 [scrollbar-width:thin]">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
        {items.map((item) => {
          const key = `spread:${item.lead}`
          const selected = selectedKey === key
          return (
            <button
              key={key}
              type="button"
              data-setup-key={key}
              aria-pressed={selected}
              onClick={() => onSelect(key)}
              className={cn(
                "flex flex-col gap-2 rounded-xl border bg-card p-2.5 text-left transition-[border-color] hover:border-foreground/25 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                item.state === "suggested" && "border-2 border-dashed border-[#f59e0b] dark:border-[#fbbf24]",
                selected && SELECTED_ITEM,
              )}
            >
              <span className="flex items-stretch gap-0.5">
                <img src={getSourcePdfThumbnailUrl(label, item.lead, 300)} alt={t`Page ${item.lead}`} loading="lazy" className="aspect-[3/4] min-w-0 flex-1 rounded-sm bg-white object-contain" />
                <span aria-hidden className={cn("w-0.5 self-stretch", item.state === "suggested" ? "bg-[#f59e0b]" : "bg-border")} />
                <img src={getSourcePdfThumbnailUrl(label, item.lead + 1, 300)} alt={t`Page ${item.lead + 1}`} loading="lazy" className="aspect-[3/4] min-w-0 flex-1 rounded-sm bg-white object-contain" />
              </span>
              <span className="flex items-center gap-1.5 text-[0.85em]">
                <Link2 aria-hidden className="size-3.5 text-muted-foreground" />
                <span className="font-semibold text-foreground">
                  <Trans>
                    Pages {item.lead} and {item.lead + 1}
                  </Trans>
                </span>
                <span className="flex-1" />
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[0.85em] font-semibold",
                    item.state === "suggested" ? "bg-[#fef3c7] text-[#b45309] dark:bg-[#f59e0b]/25 dark:text-[#fbbf24]" : "bg-muted text-muted-foreground",
                  )}
                >
                  {item.state === "suggested" ? <Trans>Possible spread</Trans> : item.state === "joined" ? <Trans>Joined</Trans> : <Trans>Kept as two pages</Trans>}
                </span>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
