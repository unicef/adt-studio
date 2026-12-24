import { useLingui } from "@lingui/react/macro"
import { useBookRun } from "@/hooks/use-book-run"
import { useOutputs } from "@/hooks/use-outputs"
import { describePackagingWarnings } from "@/lib/packaging-warnings"
import { ExportNotice } from "../ExportParts"
import { usePageNames } from "./usePageNames"

/**
 * What this file will be short of, said before it is made: pages the server's own coverage finds not built (the ones
 * the message after the export names), and rendered sections it can't place.
 */
export function ReviewNotices({ label }: { label: string }) {
  const { t, i18n } = useLingui()
  const names = usePageNames(label)
  const { storyboardCoverage } = useBookRun()
  const { data } = useOutputs(label)
  const missing = [...(storyboardCoverage?.missingPages ?? []), ...(storyboardCoverage?.missingSections ?? []).map((section) => section.pageId)]
  const incomplete = describePackagingWarnings(missing.map((pageId) => ({ kind: "missing-storyboard", pageId })), i18n, names.number)
  const ownershipPages = [...new Set(data?.ownershipWarnings?.map((warning) => warning.pageId) ?? [])].map(names.number).join(", ")
  return (
    <>
      {incomplete && <ExportNotice tone="warning">{incomplete}</ExportNotice>}
      {ownershipPages && (
        <ExportNotice tone="warning">{t`Some rendered sections on ${ownershipPages} have no verified section owner and are omitted from preview and export. Their content and history are retained. Review their section identities in Storyboard.`}</ExportNotice>
      )}
    </>
  )
}
