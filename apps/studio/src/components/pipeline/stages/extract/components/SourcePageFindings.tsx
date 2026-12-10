import { Trans, useLingui } from "@lingui/react/macro"
import { FileSearch } from "lucide-react"
import type { SourceFinding } from "@adt/types"
import { describeSourceFinding } from "@/lib/source-assessment-messages"
import { bySeverity } from "@/lib/source-assessment-view"
import { SourceSeverityChip } from "./SourceFindingRow"

/**
 * What the source assessment found on one page (SPEC-0021, §Studio), beside the
 * page's images: each finding with the images of this page it names, so that an
 * image can be matched with the reason it is listed. Adding or cropping an image
 * here does not change the findings: they describe the source.
 */
export function SourcePageFindings({ pageId, findings }: { pageId: string; findings: SourceFinding[] | undefined }) {
  const { i18n } = useLingui()
  if (!findings || findings.length === 0) return null
  return (
    <section data-source-page-findings>
      <h3 className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
        <FileSearch className="h-3 w-3" aria-hidden="true" />
        <Trans>Source findings ({String(findings.length)})</Trans>
      </h3>
      <ul className="flex flex-col gap-1.5">
        {bySeverity(findings).map((finding) => {
          const { title, description } = describeSourceFinding(finding, i18n)
          const imageIds = [...new Set(finding.evidence.filter((ref) => ref.pageId === pageId && ref.imageId).map((ref) => ref.imageId as string))]
          return (
            <li key={finding.id} data-source-finding={finding.kind} className="rounded border bg-card px-2 py-1.5">
              <div className="flex items-start gap-1.5">
                <SourceSeverityChip severity={finding.severity} />
                <span className="text-xs font-medium leading-snug">{title}</span>
              </div>
              {description ? <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{description}</p> : null}
              {imageIds.length > 0 ? (
                <p className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                  <Trans>Images:</Trans>
                  {imageIds.map((imageId) => (
                    <code key={imageId} className="rounded bg-muted px-1 py-0.5 text-[10px]">{imageId}</code>
                  ))}
                </p>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
