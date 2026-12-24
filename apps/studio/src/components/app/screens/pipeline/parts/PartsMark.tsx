import { useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Download, Scissors } from "lucide-react"
import { useBookParts } from "@/components/parts/useBookParts"
import { TITLE_MARK, TITLE_MARK_POPOVER } from "@/components/app/screens/pipeline/chrome/bar/titleMark"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { NO_DRAG_REGION } from "@/constants"
import { useExportWatcher } from "@/hooks/use-export-watcher"
import { cn } from "@/lib/utils"
import { useExportRule } from "../export/useExportRule"
import { PRIMARY_BUTTON } from "./partsLook"
import { openPartsWindow } from "./partsWindow"
import { partsMarkState } from "./usePartsMark"

/**
 * Beside the book's title on every step: how much of a split book is back, opening its Split & merge window; or, on a
 * book that is itself a part, which pages it holds and how to return it. Gone once every page is merged.
 */
export function PartsMark({ label }: { label: string }) {
  const { t } = useLingui()
  const parts = useBookParts(label)
  if (parts.loading) return null
  if (parts.partInfo) return <ImportedPartMark label={label} range={parts.partInfo.range} />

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
      className={TITLE_MARK}
    >
      <Scissors aria-hidden className="size-3.5" />
      {text}
    </button>
  )
}

function ImportedPartMark({ label, range }: { label: string; range: { startPage: number; endPage: number } }) {
  const { t } = useLingui()
  const rule = useExportRule(label)
  // Sending a part back is only useful with something built in it, so the window's archive-only case waits here.
  const exportReady = !rule.block && !rule.isPending && !rule.isError
  const [open, setOpen] = useState(false)
  const watcher = useExportWatcher()
  const canExport = exportReady && !watcher.isPreparing
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" data-parts-mark="" style={NO_DRAG_REGION} className={cn(TITLE_MARK, open && "bg-brand-100")}>
          <Scissors aria-hidden className="size-3.5" />
          <Trans>
            Part · pages {range.startPage}–{range.endPage}
          </Trans>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={8} aria-labelledby="imported-part-title" className={cn(TITLE_MARK_POPOVER, "w-[340px]")}>
        <h2 id="imported-part-title" className="flex items-center gap-2 text-[14px] font-semibold">
          <Scissors aria-hidden className="size-4 text-muted-foreground" />
          <Trans>
            Imported part · pages {range.startPage}–{range.endPage}
          </Trans>
        </h2>
        <p className="text-[12px] leading-[17px] text-muted-foreground">
          <Trans>
            Parts can't be split further. Process the assigned pages, then export
            the completed part and send it back to merge it into the source book.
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
            {rule.block === "all-pruned" ? t`Every page is pruned. Restore at least one section first.` : t`Available once a page is built`}
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
}
