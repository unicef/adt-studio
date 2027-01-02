import { Link } from "@tanstack/react-router"
import { Trans } from "@lingui/react/macro"
import { Info } from "lucide-react"

/**
 * Shown in Storyboard instead of semantic section editing on a fixed-layout
 * page (#1206 P1). The page is drawn from the PDF's positioned layout; its
 * semantic sections are edited in Sectioning.
 */
export function FixedLayoutSectioningNote({ bookLabel, pageId }: { bookLabel: string; pageId: string }) {
  return (
    <div role="note" className="flex gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100">
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <div className="space-y-1.5">
        <p>
          <Trans>
            This page uses a fixed layout drawn from the PDF. Storyboard shows the whole page as it is
            published, so its sections, text roles and exclusions aren’t edited here.
          </Trans>
        </p>
        <Link
          className="font-medium underline underline-offset-2"
          to="/books/$label/$step/$pageId"
          params={{ label: bookLabel, step: "sectioning", pageId }}
        >
          <Trans>Edit this page’s sections in Sectioning</Trans>
        </Link>
      </div>
    </div>
  )
}
