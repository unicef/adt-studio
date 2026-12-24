import { useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Download, Scissors } from "lucide-react"
import { useBookParts } from "@/components/parts/useBookParts"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { NO_DRAG_REGION } from "@/constants"
import { useExportWatcher } from "@/hooks/use-export-watcher"
import { cn } from "@/lib/utils"
import { PRIMARY_BUTTON } from "./partsLook"
import { openPartsWindow } from "./partsWindow"
import { partsMarkState } from "./usePartsMark"

const MARK =
  "flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 px-2.5 text-[12px] font-semibold whitespace-nowrap text-brand-800 tabular-nums outline-none transition-colors animate-in fade-in-0 duration-200 hover:bg-brand-100 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:animate-none"

export interface PartsMarkProps {
  label: string
  /** The book can be exported, as for the bar's Export. */
  exportReady: boolean
  /** Why it can't be yet. */
  waitText: string
}

/**
 * Beside the book's title on every step: how much of a split book is back, opening its Split & merge window; or, on a
 * book that is itself a part, which pages it holds and how to return it. Gone once every page is merged.
 */
export function PartsMark({ label, exportReady, waitText }: PartsMarkProps) {
  const { t } = useLingui()
  const parts = useBookParts(label)
  if (parts.loading) return null
  if (parts.partInfo) return <ImportedPartMark range={parts.partInfo.range} exportReady={exportReady} waitText={waitText} />

  const { hasWindow, complete, merged, total } = partsMarkState(parts)
  if (!hasWindow || complete) return null
  const text = total > 0 ? t`${merged} of ${total} merged` : t`Split & merge`
  return (
    <button
      type="button"
      data-parts-mark=""
      style={NO_DRAG_REGION}
      aria-haspopup="dialog"
      aria-label={total > 0 ? `${text}. ${t`Split & merge`}` : text}
      title={t`Split & merge`}
      onClick={() => openPartsWindow(label)}
      className={MARK}
    >
      <Scissors aria-hidden className="size-3.5" />
      {text}
    </button>
  )
}

function ImportedPartMark({ range, exportReady, waitText }: { range: { startPage: number; endPage: number }; exportReady: boolean; waitText: string }) {
  const [open, setOpen] = useState(false)
  const watcher = useExportWatcher()
  const canExport = exportReady && !watcher.isPreparing
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" style={NO_DRAG_REGION} className={cn(MARK, open && "bg-brand-100")}>
          <Scissors aria-hidden className="size-3.5" />
          <Trans>
            Part · pages {range.startPage}–{range.endPage}
          </Trans>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={8} aria-labelledby="imported-part-title" className="flex w-[340px] flex-col gap-1.5 rounded-xl p-[18px]">
        <h2 id="imported-part-title" className="flex items-center gap-2 text-[14px] font-semibold">
          <Scissors aria-hidden className="size-4 text-muted-foreground" />
          <Trans>
            Imported part · pages {range.startPage}–{range.endPage}
          </Trans>
        </h2>
        <p className="text-[12px] leading-[17px] text-muted-foreground">
          <Trans>
            Parts can't be split further. Process the assigned pages, then return
            the finished part from its Export step to merge it back into the
            source book.
          </Trans>
        </p>
        <Button
          type="button"
          aria-disabled={!canExport || undefined}
          aria-describedby={exportReady ? undefined : "imported-part-wait"}
          onClick={() => {
            if (!canExport) return
            watcher.startExport("project")
            setOpen(false)
          }}
          className={cn("mt-2 h-[34px] rounded-lg text-[13px]", PRIMARY_BUTTON, "aria-disabled:cursor-default aria-disabled:opacity-50")}
        >
          <Download aria-hidden />
          <Trans>Export completed part</Trans>
        </Button>
        {!exportReady && (
          <p id="imported-part-wait" className="text-[12px] text-muted-foreground">
            {waitText}
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
}
