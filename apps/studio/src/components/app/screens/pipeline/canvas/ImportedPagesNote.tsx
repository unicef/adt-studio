import { DownloadCloud } from "lucide-react"
import { Trans } from "@lingui/react/macro"

/** Develop's note over an imported ADT's Storyboard: without it, the missing re-run reads as broken. */
export function ImportedPagesNote() {
  return (
    <div className="flex shrink-0 items-center gap-2 border-b bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">
      <DownloadCloud className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0">
        <Trans>
          These pages come from an imported ADT export. Edit them here; regenerating Storyboard is off so it
          can’t overwrite them.
        </Trans>
      </span>
    </div>
  )
}
