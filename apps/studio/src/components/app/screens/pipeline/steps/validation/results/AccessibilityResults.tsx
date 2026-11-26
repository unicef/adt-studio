import { useMemo, useState } from "react"
import { ExternalLink, FileText } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import type { AccessibilityAssessmentOutput } from "@adt/types"
import { getPageThumbnailUrl } from "@/api/client"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { getAccessibilityCategoryLabel, type AccessibilityCategoryKey, type FrequentAccessibilityFindingSummary } from "@/lib/accessibility-summary"
import { useAxeRuleTranslator } from "@/lib/axe-rule-locale"
import { ReviewerValidationSummaryTab } from "@/components/validation/ReviewerValidationSummaryTab"
import type { RunStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { StepFilterTabs, type StepFilterOption } from "../../shared/StepFilterTabs"
import type { StepProps } from "../../shared/types"
import { NoMatches } from "../../shared/list/NoMatches"
import type { StepNote } from "../../shared/notes/NoteRow"
import { ResultsScreen } from "../../shared/results/ResultsScreen"
import { RowItem, ROW_EM } from "../../shared/results/ItemCard"
import { ScopeSwitch } from "../../shared/results/ResultsToolbar"
import type { StageResultsDef } from "../../shared/results/types"
import { OptionMenu } from "../../translate/results/OptionMenu"
import { FindingCard } from "../FindingCard"
import { FindingPages, type FindingPage } from "../FindingPages"
import { buildAccessibilityReport, matchesKind, NO_FILTERS, resolveFindingPages, sectionPageIds, type FindingKind, type PageRef } from "../report"
import { SeverityDot, SeverityLabel } from "../severity"

type Finding = FrequentAccessibilityFindingSummary
type Scope = "automatic" | "by-hand"
const ALL_TYPES = "all"

const keyOf = (finding: Finding) => `${finding.reviewOnly ? "review" : "violation"}:${finding.id}`

/** The pane (A): what the rule means, how to fix it, and the pages it happens on (thumbs open Preview). */
function FindingPane({ finding, pages, label, onOpenPage }: { finding: Finding; pages: FindingPage[]; label: string; onOpenPage: (href: string) => void }) {
  const { t, i18n } = useLingui()
  const axeRules = useAxeRuleTranslator()
  const heading = "text-[0.78em] font-semibold tracking-wide text-muted-foreground uppercase"
  const review = finding.reviewOnly
  const withThumbs = pages.filter((page) => page.pageId).slice(0, 12)
  return (
    <section className="flex size-full min-h-0 flex-col overflow-hidden rounded-xl border bg-card">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
        <SeverityDot severity={finding.impact} review={review} />
        <span className="shrink-0 text-[12.5px] font-semibold text-foreground">{review ? <Trans>To check</Trans> : <SeverityLabel severity={finding.impact} />}</span>
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-muted-foreground">{getAccessibilityCategoryLabel(i18n, finding.categoryKey)}</span>
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
          {t`${plural(finding.pagesAffected, { one: "# page", other: "# pages" })}`}
        </span>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4 [scrollbar-width:thin]">
        <h2 className="text-[1.05em] leading-snug font-semibold text-foreground">{axeRules.help(finding.id, finding.help)}</h2>
        <div className="flex flex-col gap-1.5">
          <h3 className={heading}>
            <Trans>What it means</Trans>
          </h3>
          <p className="text-[0.95em] leading-relaxed text-muted-foreground">{axeRules.description(finding.id, finding.description)}</p>
          {review && (
            <p className="text-[0.92em] leading-relaxed text-muted-foreground">
              <Trans>The checker couldn't decide on this one. Open the pages below and look for yourself.</Trans>
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <h3 className={heading}>
            <Trans>How to fix it</Trans>
          </h3>
          <p className="text-[0.92em] leading-relaxed text-muted-foreground">
            <Trans>Fix it in the stage it comes from (the picture's description, a heading in Storyboard…), then check again.</Trans>
          </p>
          {finding.helpUrl && (
            <a href={finding.helpUrl} target="_blank" rel="noopener noreferrer" className="inline-flex w-fit items-center gap-1 text-[0.9em] font-medium text-foreground underline-offset-2 hover:underline">
              <Trans>Read about this rule</Trans>
              <code className="text-[0.85em] text-muted-foreground">{finding.id}</code>
              <ExternalLink aria-hidden className="size-3" />
            </a>
          )}
        </div>
        <div className="flex flex-col gap-2">
          {withThumbs.length > 0 && (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2">
              {withThumbs.map((page) => (
                <button
                  key={page.sectionId}
                  type="button"
                  onClick={() => onOpenPage(page.href)}
                  title={t`Open in Preview`}
                  className="flex flex-col gap-1 rounded-lg border bg-background p-1.5 text-left hover:border-foreground/20"
                >
                  <span className="grid aspect-[3/4] place-items-center overflow-hidden rounded bg-muted">
                    {page.pageId && <img src={getPageThumbnailUrl(label, page.pageId, 200)} alt="" loading="lazy" className="max-h-full max-w-full object-contain" />}
                  </span>
                  <span className="flex items-center gap-1 text-[0.8em] font-medium text-foreground">
                    <FileText aria-hidden className="size-3 text-muted-foreground" />
                    {page.pageNumber != null ? t`Page ${page.pageNumber}` : t`Page`}
                    {page.count > 1 && <span className="font-mono text-muted-foreground">×{page.count}</span>}
                  </span>
                </button>
              ))}
            </div>
          )}
          <FindingPages pages={pages} onOpenPage={onOpenPage} />
        </div>
      </div>
    </section>
  )
}

export interface AccessibilityResultsProps {
  stepProps: StepProps
  assessment: AccessibilityAssessmentOutput | null
  loading: boolean
  activity: RunStageActivity | null
  error: string | null
  notes: StepNote[]
  canCheck: boolean
  onCheck: () => void
  reviewerEnabled: boolean
  sessionCount: number
}

/**
 * Accessibility check in lab `resultsview` a / b (results design §3.3, §4.1): finding rows (severity · rule
 * · pages), scope Automatic | By hand in the toolbar (instead of the rail tabs), filters by severity and a
 * Type menu. A: what the rule means, how to fix it and its pages in the pane; B: the finding cards. Read-only.
 */
export function AccessibilityResults({ stepProps, assessment, loading, activity, error, notes, canCheck, onCheck, reviewerEnabled, sessionCount }: AccessibilityResultsProps) {
  const { label, plugin, pages, frame } = stepProps
  const { t, i18n } = useLingui()
  const [scope, setScope] = useState<Scope>("automatic")
  const [kind, setKind] = useState<FindingKind>("all")
  const [type, setType] = useState<AccessibilityCategoryKey | typeof ALL_TYPES>(ALL_TYPES)
  const [search, setSearch] = useState("")
  const report = useMemo(() => (assessment ? buildAccessibilityReport(assessment, NO_FILTERS) : null), [assessment])
  const pageOfSection = useMemo(() => (assessment ? sectionPageIds(assessment) : new Map<string, string>()), [assessment])
  const bookPages: PageRef[] = pages
  const axeRules = useAxeRuleTranslator()
  const findings = report?.findings ?? []
  const needle = search.trim().toLowerCase()
  const inType = findings.filter((finding) => type === ALL_TYPES || finding.categoryKey === type)
  const searched = inType.filter((finding) => !needle || `${axeRules.help(finding.id, finding.help)} ${finding.id}`.toLowerCase().includes(needle))
  const shown = searched.filter((finding) => matchesKind(finding, kind))
  const countOf = (value: FindingKind) => searched.filter((finding) => matchesKind(finding, value)).length
  const byHand = scope === "by-hand" && reviewerEnabled

  const kindTabs: StepFilterOption<FindingKind>[] = [
    { value: "all", label: t`All`, count: searched.length },
    { value: "review", label: t`To check`, count: countOf("review") },
    ...(countOf("critical") > 0 ? [{ value: "critical" as const, label: t`Critical`, count: countOf("critical") }] : []),
    { value: "serious", label: t`Serious`, count: countOf("serious") },
    { value: "moderate", label: t`Moderate`, count: countOf("moderate") },
    { value: "minor", label: t`Minor`, count: countOf("minor") },
  ]
  const categories = [...new Set(findings.map((finding) => finding.categoryKey))]
  const typeOptions = [
    { value: ALL_TYPES as AccessibilityCategoryKey | typeof ALL_TYPES, label: t`Every kind`, count: findings.length },
    ...categories.map((key) => ({ value: key as AccessibilityCategoryKey | typeof ALL_TYPES, label: getAccessibilityCategoryLabel(i18n, key), count: findings.filter((finding) => finding.categoryKey === key).length })),
  ]
  const issueCount = report?.issueCount ?? 0
  const pagesOf = (finding: Finding) => resolveFindingPages(finding.pages, pageOfSection, bookPages)

  const def: StageResultsDef<Finding> = {
    slug: plugin.slug,
    hex: plugin.hex,
    layout: "rows",
    title: getStageLabelI18n("validation"),
    count: t`${plural(findings.length, { one: "# finding", other: "# findings" })}`,
    help: {
      title: t`How the accessibility check works`,
      body: t`We package the book and run automatic accessibility checks on every page. Problems are things to fix; items to check are ones the checker couldn't decide on, so look at those yourself. Fix problems in the stage they come from, then check again.`,
    },
    search: byHand ? undefined : { value: search, onChange: setSearch, placeholder: t`Search findings…`, matches: needle ? { shown: shown.length, total: findings.length } : undefined },
    status: {
      activity,
      finished: {
        fact: issueCount > 0 ? t`${plural(issueCount, { one: "# thing to fix", other: "# things to fix" })}` : t`Nothing to fix`,
        hint: t`Open a finding to see the pages.`,
        again: { label: <Trans>Check again</Trans>, run: onCheck, disabled: !canCheck },
      },
      notes,
      outcome: { pages, activity, error: error ?? undefined, failed: error ? true : undefined, retry: { run: onCheck, canRun: canCheck } },
    },
    toolbarLeft: (
      <>
        {reviewerEnabled && (
          <ScopeSwitch
            options={[
              { value: "automatic" as const, label: t`Automatic`, count: findings.length },
              { value: "by-hand" as const, label: t`By hand`, count: sessionCount },
            ]}
            value={scope}
            onChange={setScope}
            ariaLabel={t`Which checks`}
          />
        )}
        {!byHand && <StepFilterTabs options={kindTabs} value={kind} onChange={setKind} ariaLabel={t`Show by severity`} accent={plugin.hex} />}
      </>
    ),
    toolbarRight: !byHand && categories.length > 1 ? <OptionMenu label={<Trans>Type</Trans>} options={typeOptions} value={type} onChange={setType} ariaLabel={t`Kind of problem`} /> : undefined,
    toolbarCount: byHand ? undefined : t`${shown.length} of ${findings.length}`,
    items: loading || !report ? null : byHand ? [] : shown,
    skeletonCount: 8,
    keyOf,
    ariaLabel: t`Accessibility findings`,
    rowEm: ROW_EM,
    cardRowEm: 15,
    renderItem: (finding, { selected }) => (
      <RowItem
        selected={selected}
        lead={
          <span className="inline-flex items-center gap-[0.45em]">
            <SeverityDot severity={finding.impact} review={finding.reviewOnly} />
            {finding.reviewOnly ? <Trans>To check</Trans> : <SeverityLabel severity={finding.impact} />}
          </span>
        }
        text={axeRules.help(finding.id, finding.help)}
        meta={t`${plural(finding.pagesAffected, { one: "# page", other: "# pages" })}`}
      />
    ),
    renderSkeleton: () => <RowItem skeleton />,
    renderCard: (finding) => (
      <div className="size-full overflow-y-auto overscroll-contain">
        <FindingCard
          finding={finding}
          pageCount={report?.pageCount ?? 0}
          pages={pagesOf(finding)}
          hex={plugin.hex}
          onOpenPage={frame.onOpenPreviewHref}
          onKind={setKind}
          onCategory={setType}
        />
      </div>
    ),
    renderCardSkeleton: () => <RowItem skeleton />,
    renderPane: (finding) => <FindingPane finding={finding} pages={pagesOf(finding)} label={label} onOpenPage={frame.onOpenPreviewHref} />,
    noMatches: byHand ? (
      <div className="pb-24">
        <ReviewerValidationSummaryTab label={label} onOpenPreview={() => frame.onOpenPreview(null)} onOpenPreviewToPage={frame.onOpenPreviewHref} />
      </div>
    ) : findings.length === 0 ? (
      <NoMatches
        noun={t`findings`}
        total={0}
        reason={t`No problems found on ${plural(report?.pageCount ?? 0, { one: "# page", other: "# pages" })}. A quick read-through in Preview is still worth it.`}
        onClear={() => frame.onOpenPreview(null)}
        clearLabel={t`Open Preview`}
      />
    ) : (
      <NoMatches
        query={search}
        noun={t`findings`}
        total={findings.length}
        filtered={kind !== "all" || type !== ALL_TYPES}
        onClear={() => {
          setSearch("")
          setKind("all")
          setType(ALL_TYPES)
        }}
      />
    ),
  }
  return <ResultsScreen stepProps={stepProps} def={def} />
}
