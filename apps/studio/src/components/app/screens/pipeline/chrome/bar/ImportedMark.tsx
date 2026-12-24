import { useId, useState } from "react"
import { Trans } from "@lingui/react/macro"
import { DownloadCloud } from "lucide-react"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { NO_DRAG_REGION } from "@/constants"
import { cn } from "@/lib/utils"
import { TITLE_MARK, TITLE_MARK_POPOVER } from "./titleMark"

/** Beside the title of a book made from an exported ADT, on every step: where it came from and what that changes. */
export function ImportedMark({ pageCount }: { pageCount: number }) {
  const [open, setOpen] = useState(false)
  const titleId = useId()
  const extract = getStageLabelI18n("extract")
  const sectioning = getStageLabelI18n("sectioning")
  const storyboard = getStageLabelI18n("storyboard")
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" data-imported-mark="" style={NO_DRAG_REGION} className={cn(TITLE_MARK, open && "bg-brand-100")}>
          <DownloadCloud aria-hidden className="size-3.5" />
          <Trans>Imported</Trans>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={8} aria-labelledby={titleId} className={cn(TITLE_MARK_POPOVER, "w-[372px]")}>
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="flex items-center gap-2 text-[14px] font-semibold">
            <DownloadCloud aria-hidden className="size-4 text-muted-foreground" />
            <Trans>Imported ADT project</Trans>
          </h2>
          <span className="shrink-0 text-[12px] text-muted-foreground tabular-nums">
            {pageCount > 0 ? <Trans>HTML source · {pageCount} pages</Trans> : <Trans>HTML source</Trans>}
          </span>
        </div>
        <p className="text-[12px] leading-[18px] text-muted-foreground">
          <Trans>
            The imported HTML is the source of truth, so {extract} and {sectioning} are not needed. Open {storyboard} to
            review or edit the book, then run any enhancement, localization, validation, or export feature normally.
          </Trans>
        </p>
      </PopoverContent>
    </Popover>
  )
}
