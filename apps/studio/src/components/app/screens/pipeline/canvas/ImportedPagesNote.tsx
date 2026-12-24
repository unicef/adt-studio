import { Info } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"

/**
 * Under the canvas toolbar of an imported ADT's Storyboard: without it, the missing re-run reads as broken.
 * Its box is part of the canvas's height, so the page starts below it (`--canvas-top`).
 */
export function ImportedPagesNote() {
  const storyboard = getStageLabelI18n("storyboard")
  return (
    <div className="shrink-0 self-stretch px-4 pt-[59px]">
      <div className="flex min-h-9 items-center gap-2.5 rounded-[10px] border border-brand-200 bg-brand-50 px-3.5 py-1.5 text-[12.5px] leading-[18px] text-brand-900">
        <Info className="size-4 shrink-0 text-brand-700" aria-hidden />
        <p className="min-w-0">
          <Trans>
            These pages come from an imported ADT export. Edit them here; regenerating {storyboard} is off so it
            can’t overwrite them.
          </Trans>
        </p>
      </div>
    </div>
  )
}
