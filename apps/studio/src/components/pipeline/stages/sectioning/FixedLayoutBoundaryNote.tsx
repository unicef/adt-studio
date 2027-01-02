import { Trans } from "@lingui/react/macro"
import { Info } from "lucide-react"

/**
 * Persistent note on a Sectioning page whose published page is drawn from a
 * positioned fixed layout (#1206). Semantic edits are saved, but the fixed
 * renderer uses the positioned PDF layout, so they don't change that page;
 * re-running Storyboard doesn't apply them either (SPEC-0003).
 */
export function FixedLayoutBoundaryNote() {
  return (
    <div role="note" className="flex gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[12px] leading-relaxed text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100">
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>
        <Trans>
          This page is published with a fixed layout drawn from the PDF. Changes saved here are kept with
          these sections, but they don’t change the fixed page in Storyboard, Preview or export, and
          re-running Storyboard won’t apply them.
        </Trans>
      </span>
    </div>
  )
}
