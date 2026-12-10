import { Plural, useLingui } from "@lingui/react/macro"
import type { ExtractRerunStatus, SourceFinding, SourceSeverity } from "@adt/types"
import { cn } from "@/lib/utils"
import { FindingPageLinks } from "@/components/validation/shared/FindingPageLinks"
import { SeverityLabel } from "@/components/validation/shared/SeverityLabel"
import { describeSourceFinding } from "@/lib/source-assessment-messages"
import { SourceRecommendation } from "./SourceRecommendation"

export const SOURCE_SEVERITY_CHIP: Record<SourceSeverity, string> = {
  critical: "border-red-200 bg-red-50 text-red-700",
  warning: "border-amber-200 bg-amber-50 text-amber-800",
  info: "border-slate-200 bg-slate-50 text-slate-600",
}

/** A severity as a small labelled chip. */
export function SourceSeverityChip({ severity }: { severity: SourceSeverity }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide", SOURCE_SEVERITY_CHIP[severity])}>
      <SeverityLabel severity={severity} />
    </span>
  )
}

/**
 * One finding of the source assessment: what it is, the pages it names, and what
 * to do about it. `confirmedBySectioning` is the number of pages for which
 * Sectioning later confirmed that the text had to be read from the page image.
 */
export function SourceFindingRow({
  bookLabel,
  finding,
  confirmedBySectioning = 0,
  extractRerun,
  isPart,
  pageLabel,
  onOpenPage,
  onShowSpreads,
}: {
  bookLabel: string
  finding: SourceFinding
  confirmedBySectioning?: number
  extractRerun: ExtractRerunStatus | undefined
  isPart: boolean
  pageLabel: (pageId: string) => string
  onOpenPage: (pageId: string) => void
  onShowSpreads?: () => void
}) {
  const { i18n } = useLingui()
  const { title, description } = describeSourceFinding(finding, i18n)
  return (
    <li data-source-finding={finding.kind} className="rounded-lg border bg-card px-3 py-2.5">
      <div className="flex items-start gap-2">
        <SourceSeverityChip severity={finding.severity} />
        <div className="min-w-0 flex-1">
          <h4 className="text-[13px] font-medium leading-snug">{title}</h4>
          {description ? <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{description}</p> : null}
          {finding.kind === "text-layer-empty" && confirmedBySectioning > 0 ? (
            <p data-confirmed-by-sectioning className="mt-0.5 text-xs text-muted-foreground">
              <Plural value={confirmedBySectioning} one="Confirmed by Sectioning: # page." other="Confirmed by Sectioning: # pages." />
            </p>
          ) : null}
          {finding.pageIds.length > 0 ? (
            <FindingPageLinks
              pages={finding.pageIds.map((pageId) => ({ key: pageId, label: pageLabel(pageId), href: pageId }))}
              onOpenPage={onOpenPage}
            />
          ) : null}
          <SourceRecommendation
            bookLabel={bookLabel}
            finding={finding}
            extractRerun={extractRerun}
            isPart={isPart}
            pageLabel={pageLabel}
            onOpenPage={onOpenPage}
            onShowSpreads={onShowSpreads}
          />
        </div>
      </div>
    </li>
  )
}
