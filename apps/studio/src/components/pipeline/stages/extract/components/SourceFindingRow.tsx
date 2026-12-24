import { useState } from "react"
import { Plural, useLingui } from "@lingui/react/macro"
import type { ExtractRerunStatus, SourceSeverity } from "@adt/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { FindingPageLinks } from "@/components/validation/shared/FindingPageLinks"
import { SeverityLabel } from "@/components/validation/shared/SeverityLabel"
import { describeSourceFinding, describeSourceFindingGroup } from "@/lib/source-assessment-messages"
import type { SourceFindingGroup } from "@/lib/source-assessment-view"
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

/** How many pages of a group are listed before the rest is asked for. */
const VISIBLE_PAGES = 3

/**
 * One row of the Source quality panel: a problem, the pages it is on, and what
 * to do about it. A problem found on many pages is one row, like a problem type
 * in the import review: its name, how many pages, what it means, a few of the
 * pages with what was measured on each, and the rest on request. A single
 * finding keeps its own sentence and its page links.
 *
 * `confirmedBySectioning` is the number of pages for which Sectioning later
 * confirmed that the text had to be read from the page image.
 */
export function SourceFindingRow({
  bookLabel,
  group,
  confirmedBySectioning = 0,
  extractRerun,
  isPart,
  pageLabel,
  onOpenPage,
  onShowSpreads,
}: {
  bookLabel: string
  group: SourceFindingGroup
  confirmedBySectioning?: number
  extractRerun: ExtractRerunStatus | undefined
  isPart: boolean
  pageLabel: (pageId: string) => string
  onOpenPage: (pageId: string) => void
  onShowSpreads?: () => void
}) {
  const { t, i18n } = useLingui()
  const [showAll, setShowAll] = useState(false)
  const [first] = group.findings
  const single = group.findings.length === 1
  const heading = describeSourceFindingGroup(group.kind, i18n)
  const description = single ? describeSourceFinding(first, i18n).description : heading.summary
  const listed = showAll ? group.findings : group.findings.slice(0, VISIBLE_PAGES)
  const pageCount = group.pageIds.length

  return (
    // Focusable from code only: a severity card of the panel moves the focus here.
    <li
      data-source-finding={group.kind}
      data-source-finding-severity={group.severity}
      tabIndex={-1}
      className="scroll-mt-4 overflow-hidden rounded-lg border bg-card outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="border-b bg-muted/50 px-3 py-2.5">
        <div className="flex items-start gap-2">
          <SourceSeverityChip severity={group.severity} />
          <h4 className="min-w-0 flex-1 text-[13px] font-medium leading-snug">{heading.title}</h4>
          {pageCount > 1 ? (
            <span data-source-finding-pages className="shrink-0 rounded-full bg-background px-2 py-0.5 text-[11px] font-semibold tabular-nums text-muted-foreground ring-1 ring-inset ring-border">
              <Plural value={pageCount} one="# page" other="# pages" />
            </span>
          ) : null}
        </div>
        {description ? <p data-source-description className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p> : null}
        {group.kind === "text-layer-empty" && confirmedBySectioning > 0 ? (
          <p data-confirmed-by-sectioning className="mt-0.5 text-xs text-muted-foreground">
            <Plural value={confirmedBySectioning} one="Confirmed by Sectioning: # page." other="Confirmed by Sectioning: # pages." />
          </p>
        ) : null}
      </div>
      <div className="px-3 pb-2.5 empty:hidden">
        {single ? (
          pageCount > 0 ? (
            <FindingPageLinks
              pages={group.pageIds.map((pageId) => ({ key: pageId, label: pageLabel(pageId), href: pageId }))}
              onOpenPage={onOpenPage}
            />
          ) : null
        ) : (
          <>
            {/* The full list scrolls on its own, so a problem on a hundred pages does not push the rest of the panel away. */}
            <ul className={cn("mt-3 divide-y rounded-md border", showAll && "max-h-80 overflow-y-auto")}>
              {listed.map((finding) => (
                <li key={finding.id} data-source-finding-page={finding.pageIds[0] ?? ""} className="flex items-start gap-2.5 px-2.5 py-1.5">
                  <span className="flex shrink-0 flex-wrap gap-1">
                    {finding.pageIds.map((pageId) => (
                      <Button key={pageId} variant="outline" size="sm" className="h-6 px-2 text-[11px]" onClick={() => onOpenPage(pageId)}>
                        {pageLabel(pageId)}
                      </Button>
                    ))}
                  </span>
                  <p className="min-w-0 flex-1 pt-0.5 text-xs leading-relaxed text-muted-foreground">{describeSourceFinding(finding, i18n).description}</p>
                </li>
              ))}
            </ul>
            {group.findings.length > VISIBLE_PAGES ? (
              <Button variant="ghost" size="sm" className="mt-1 h-7 px-2.5 text-[11px]" aria-expanded={showAll} onClick={() => setShowAll((open) => !open)}>
                {showAll ? t`Show fewer` : t`Show all ${group.findings.length}`}
              </Button>
            ) : null}
          </>
        )}
        <SourceRecommendation
          bookLabel={bookLabel}
          finding={{ recommendation: group.recommendation, evidence: first.evidence, pageIds: group.pageIds }}
          extractRerun={extractRerun}
          isPart={isPart}
          pageLabel={pageLabel}
          onOpenPage={onOpenPage}
          onShowSpreads={onShowSpreads}
        />
      </div>
    </li>
  )
}
