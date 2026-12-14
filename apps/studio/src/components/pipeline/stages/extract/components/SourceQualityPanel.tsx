import { useRef, useState } from "react"
import { ChevronDown, ChevronRight, Loader2, RefreshCw } from "lucide-react"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import type { SourceAssessment, SourceReadiness, SourceSeverity, TextProfile } from "@adt/types"
import { cn, scrollBehavior } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { SummaryCard } from "@/components/validation/shared/SummaryCard"
import { useBook } from "@/hooks/use-books"
import { useBookRun } from "@/hooks/use-book-run"
import { useReassessSource, useSourceAssessment } from "@/hooks/use-source-assessment"
import { describeSourceFinding } from "@/lib/source-assessment-messages"
import { groupFindings, sourcePanelState, sourceProblems, type SourceProblemCount } from "@/lib/source-assessment-view"
import { SourceFindingRow } from "./SourceFindingRow"

const READINESS_TONE: Record<SourceReadiness, string> = {
  ready: "border-emerald-200 bg-emerald-50 text-emerald-900",
  degraded: "border-amber-200 bg-amber-50 text-amber-900",
  poor: "border-red-200 bg-red-50 text-red-900",
}

function ReadinessLine({ readiness }: { readiness: SourceReadiness }) {
  switch (readiness) {
    case "ready":
      return <Trans>This PDF is a good source for conversion.</Trans>
    case "degraded":
      return <Trans>This PDF can be converted, with some issues to check.</Trans>
    case "poor":
      // Advice only: no stage is held back by the grade (AC-16).
      return <Trans>This PDF has serious issues. Every stage can still run; expect to correct more by hand.</Trans>
  }
}

function TextProfileLabel({ profile }: { profile: TextProfile }) {
  switch (profile) {
    case "image-only":
      return <Trans>None (page images only)</Trans>
    case "weak":
      return <Trans>On some pages</Trans>
    case "text-rich":
      return <Trans>On most pages</Trans>
  }
}

/** The pages a severity's problems name, under its count; nothing when they name none. */
function ProblemPages({ problems }: { problems: SourceProblemCount }) {
  if (problems.pages === 0) return null
  return <Plural value={problems.pages} one="on # page" other="on # pages" />
}

function TriggerLabel({ trigger }: { trigger: SourceAssessment["trigger"] }) {
  switch (trigger) {
    case "extract":
      return <Trans>when the book was extracted</Trans>
    case "spreads-reapply":
      return <Trans>when the spreads were applied</Trans>
    case "settings-change":
      return <Trans>when a setting changed</Trans>
    case "metadata":
      return <Trans>when Extract read the book&apos;s language</Trans>
    case "reassess":
      return <Trans>on request</Trans>
  }
}

/** A state of the assessment the user should know about before reading it. */
function Notice({ name, title, children }: { name: string; title: React.ReactNode; children: React.ReactNode }) {
  return (
    <div data-source-notice={name} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
      <div className="text-[13px] font-medium text-amber-800">{title}</div>
      <div className="text-xs leading-relaxed text-amber-700">{children}</div>
    </div>
  )
}

/**
 * The Source quality panel (SPEC-0021, §Studio): what the assessment of the
 * book's PDF found, above the page grid. It is advice: it disables nothing and
 * starts no run. Its one action, Reassess, asks the server for a new version
 * built from what the book already stores.
 *
 * `confirmedNoTextPages` is the number of pages for which Sectioning confirmed
 * that the text had to be read from the page image.
 */
export function SourceQualityPanel({
  bookLabel,
  confirmedNoTextPages = 0,
  onOpenPage,
  onShowSpreads,
}: {
  bookLabel: string
  confirmedNoTextPages?: number
  onOpenPage: (pageId: string) => void
  onShowSpreads?: () => void
}) {
  const { t, i18n } = useLingui()
  const { data: book } = useBook(bookLabel)
  // An imported ADT has no PDF to assess: no panel, and no read (decision 21).
  const isPdf = book ? (book.workingSource ?? "pdf") === "pdf" : false
  const { data: read } = useSourceAssessment(bookLabel, { enabled: isPdf })
  const { extractRerun } = useBookRun()
  const reassess = useReassessSource(bookLabel)
  const [open, setOpen] = useState(true)

  if (!isPdf || !read) return null
  const state = sourcePanelState(read)
  const assessment = state.kind === "not-assessed" ? null : state.assessment
  const pageNumbers = new Map((assessment?.pages ?? []).map((page) => [page.pageId, page.pageNumber]))
  const pageLabel = (pageId: string) => {
    const pageNumber = pageNumbers.get(pageId)
    return pageNumber === undefined ? pageId : t`Page ${String(pageNumber)}`
  }
  const assessedAt = assessment ? i18n.date(new Date(assessment.generatedAt), { dateStyle: "medium", timeStyle: "short" }) : ""
  // Reassess is always there; it is the main action while the assessment is missing or behind.
  const behind = state.kind !== "assessed" || state.olderRules || state.differentSettings

  return (
    <section data-source-quality={state.kind} aria-label={t`Source quality`} className="mb-4 rounded-lg border bg-background">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
        <button
          type="button"
          className="flex items-center gap-1.5 text-sm font-semibold cursor-pointer"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />}
          <Trans>Source quality</Trans>
        </button>
        {assessment ? (
          <span data-source-assessed className="text-xs text-muted-foreground">
            <Trans>Assessed {assessedAt}</Trans>
            {" · "}
            <TriggerLabel trigger={assessment.trigger} />
          </span>
        ) : null}
        <Button
          variant={behind ? "default" : "outline"}
          size="sm"
          className="ml-auto h-7 gap-1.5 px-2.5 text-xs"
          disabled={reassess.isPending}
          onClick={() => reassess.mutate()}
        >
          {reassess.isPending
            ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            : <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
          <Trans>Reassess</Trans>
        </Button>
      </header>

      {open ? (
        <div className="flex flex-col gap-3 border-t px-3 py-3">
          {reassess.isError ? (
            <p role="alert" className="text-xs text-red-700">
              <Trans>The source could not be reassessed.</Trans>{" "}
              <span className="text-muted-foreground">{reassess.error instanceof Error ? reassess.error.message : null}</span>
            </p>
          ) : null}

          {state.kind === "not-assessed" ? (
            <Notice name="not-assessed" title={<Trans>Not assessed</Trans>}>
              <Trans>The source PDF of this book has not been assessed. Reassess to check it; nothing is extracted again.</Trans>
            </Notice>
          ) : null}

          {state.kind === "pages-changed" ? (
            <Notice name="pages-changed" title={<Trans>The pages changed after this assessment</Trans>}>
              <Trans>It describes pages this book no longer has, so its results are not shown. Reassess to cover the pages the book has now.</Trans>
            </Notice>
          ) : null}

          {state.kind === "assessed" ? (
            <>
              {state.olderRules ? (
                <Notice name="older-rules" title={<Trans>Assessed with older rules</Trans>}>
                  <Trans>The checks have changed since this assessment. Reassess to apply the current ones.</Trans>
                </Notice>
              ) : null}
              {state.differentSettings ? (
                <Notice name="different-settings" title={<Trans>Assessed with different settings</Trans>}>
                  <Trans>The editing language or the image segmentation setting has changed since this assessment, so its advice may no longer fit. Reassess to update it.</Trans>
                </Notice>
              ) : null}
              <Assessed
                bookLabel={bookLabel}
                assessment={state.assessment}
                confirmedNoTextPages={confirmedNoTextPages}
                extractRerun={extractRerun}
                isPart={Boolean(book?.part)}
                pageLabel={pageLabel}
                onOpenPage={onOpenPage}
                onShowSpreads={onShowSpreads}
              />
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

/** The assessment itself: the grade, the counts, what could not be assessed, and the findings. */
function Assessed({
  bookLabel,
  assessment,
  confirmedNoTextPages,
  extractRerun,
  isPart,
  pageLabel,
  onOpenPage,
  onShowSpreads,
}: {
  bookLabel: string
  assessment: SourceAssessment
  confirmedNoTextPages: number
} & Pick<React.ComponentProps<typeof SourceFindingRow>, "extractRerun" | "isPart" | "pageLabel" | "onOpenPage" | "onShowSpreads">) {
  const { t, i18n } = useLingui()
  const { summary, findings } = assessment
  const groups = groupFindings(findings)
  // As many as the rows below: a problem on many pages is one row, and counts once.
  const problems = sourceProblems(findings)
  const listRef = useRef<HTMLUListElement>(null)
  /**
   * A severity card leads to the rows of its severity: the first of them comes
   * into view and takes the focus, so the keyboard continues from there. The
   * rows are sorted by severity, so the others follow it.
   */
  const goTo = (severity: SourceSeverity) => {
    if (!groups.some((group) => group.severity === severity)) return undefined
    return () => {
      const row = listRef.current?.querySelector<HTMLElement>(`[data-source-finding-severity="${severity}"]`)
      row?.scrollIntoView({ behavior: scrollBehavior(), block: "start" })
      row?.focus({ preventScroll: true })
    }
  }
  const goToTitle = t`Go to these findings`
  const incompleteKinds = [...new Set(summary.incomplete.map((entry) => entry.kind))]
    .map((kind) => describeSourceFinding({ kind, params: {} }, i18n).title)
  return (
    <>
      <p data-source-readiness={summary.readiness} className={cn("rounded-lg border px-3 py-2 text-[13px] font-medium", READINESS_TONE[summary.readiness])}>
        <ReadinessLine readiness={summary.readiness} />
      </p>

      <div className="flex flex-wrap gap-2">
        <SummaryCard label={<Trans>Critical</Trans>} value={problems.critical.count} detail={<ProblemPages problems={problems.critical} />} tone={problems.critical.count > 0 ? "error" : "default"} onClick={goTo("critical")} title={goToTitle} />
        <SummaryCard label={<Trans>Warning</Trans>} value={problems.warning.count} detail={<ProblemPages problems={problems.warning} />} tone={problems.warning.count > 0 ? "warning" : "default"} onClick={goTo("warning")} title={goToTitle} />
        <SummaryCard label={<Trans>Info</Trans>} value={problems.info.count} detail={<ProblemPages problems={problems.info} />} onClick={goTo("info")} title={goToTitle} />
        <SummaryCard label={<Trans>Pages with text in the PDF</Trans>} value={`${summary.pagesWithText}/${summary.pageCount}`} />
        <div className="min-w-[7rem] rounded-lg border-2 bg-card px-3 py-2">
          <div className="text-[11px] text-muted-foreground"><Trans>Text in the PDF</Trans></div>
          <div data-text-profile={summary.textProfile} className="text-sm font-semibold"><TextProfileLabel profile={summary.textProfile} /></div>
        </div>
      </div>

      {summary.coverage === "partial" ? (
        <Notice
          name="partial"
          title={<Plural value={summary.incompletePages} one="Not fully assessed on # page" other="Not fully assessed on # pages" />}
        >
          <Trans>Some checks could not run on every page, so a problem of these kinds may be missing below:</Trans>{" "}
          {new Intl.ListFormat(i18n.locale, { style: "long", type: "conjunction" }).format(incompleteKinds)}
        </Notice>
      ) : null}

      {findings.length === 0 ? (
        <p className="text-xs text-muted-foreground"><Trans>The assessment found nothing to report.</Trans></p>
      ) : (
        <ul ref={listRef} className="flex flex-col gap-2">
          {groups.map((group) => (
            <SourceFindingRow
              key={group.key}
              bookLabel={bookLabel}
              group={group}
              confirmedBySectioning={confirmedNoTextPages}
              extractRerun={extractRerun}
              isPart={isPart}
              pageLabel={pageLabel}
              onOpenPage={onOpenPage}
              onShowSpreads={onShowSpreads}
            />
          ))}
        </ul>
      )}
    </>
  )
}
