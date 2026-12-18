import { useCallback, useEffect, useRef, useState } from "react"
import { AlignLeft, ArrowLeft, ArrowRight, FileText, Image, TriangleAlert } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { useLingui } from "@lingui/react/macro"
import { usePages, usePageImage } from "@/hooks/use-pages"
import { useBookRun } from "@/hooks/use-book-run"
import { useApiKey, useBookStructuredTextStatus } from "@/hooks/use-api-key"
import { ExtractPageDetail } from "./components/ExtractPageDetail"
import { SourceQualityPanel } from "./components/SourceQualityPanel"
import { SpreadReview } from "./components/SpreadReview"
import { BookHeader } from "./BookHeader"
import { LoadingState } from "../../components/LoadingState"
import { MissingKeyNotice } from "../../components/MissingKeyNotice"
import { useStepHeader } from "../../components/StepViewRouter"
import { StageRunCard } from "../../components/StageRunCard"
import { StageEmptyState } from "../../components/StageEmptyState"
import { LandingPageWarning } from "../../components/LandingPageWarning"
import type { PageSummaryItem } from "@/api/client"
import { extractRerunBlockedMessage, extractRerunLabel } from "@/lib/extract-rerun-messages"
import { describeSourceFinding } from "@/lib/source-assessment-messages"
import { cn } from "@/lib/utils"

/** The page card's dot for the most severe source finding on the page. */
const SOURCE_SEVERITY_DOT = { critical: "bg-red-600", warning: "bg-amber-500", info: "bg-slate-400" } as const

/** Returns true once the element has scrolled into view. */
function useInView(): [React.RefObject<HTMLDivElement | null>, boolean] {
  const ref = useRef<HTMLDivElement>(null)
  const [inView, setInView] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setInView(true)
          io.disconnect()
        }
      },
      { rootMargin: "200px" },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return [ref, inView]
}

function PageCard({
  bookLabel,
  page,
  onClick,
}: {
  bookLabel: string
  page: PageSummaryItem
  onClick: () => void
}) {
  const { t, i18n } = useLingui()
  const [ref, inView] = useInView()
  // What the source assessment found on this page (SPEC-0021): a dot in the colour of
  // the most severe finding, with the findings named in its tooltip.
  const sourceFindings = page.sourceFindings?.severity ? page.sourceFindings : null
  const sourceKinds = sourceFindings
    ? new Intl.ListFormat(i18n.locale, { style: "long", type: "conjunction" })
      .format(sourceFindings.kinds.map((kind) => describeSourceFinding({ kind, params: {} }, i18n).title))
    : ""
  const { data: imageData, isLoading: imageLoading } = usePageImage(
    bookLabel,
    page.pageId,
    { enabled: inView },
  )

  return (
    <div ref={ref}>
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col w-full rounded-lg border bg-card overflow-hidden hover:border-blue-300 transition-colors cursor-pointer text-left"
    >
      {/* Page image — fixed aspect ratio so all cards in a row match */}
      <div className="w-full aspect-[3/4] bg-muted/30">
        {!inView || imageLoading ? (
          <div className="flex h-full items-center justify-center text-[10px] text-muted-foreground">
            ...
          </div>
        ) : imageData ? (
          <img
            src={`data:image/png;base64,${imageData.imageBase64}`}
            alt={t`Page ${String(page.pageNumber)}`}
            className="w-full h-full object-contain block"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-[10px] text-muted-foreground">
            <Trans>No image</Trans>
          </div>
        )}
      </div>

      {/* Info */}
      <div className="px-2.5 py-2 border-t">
        <div className="flex items-center justify-between mb-0.5">
          <span className="text-xs font-medium"><Trans>Page {String(page.pageNumber)}</Trans></span>
          <div className="flex items-center gap-2">
            {sourceFindings?.severity && (
              <span
                role="img"
                data-source-severity={sourceFindings.severity}
                aria-label={t`Source findings: ${sourceKinds}`}
                title={t`Source findings: ${sourceKinds}`}
                className={cn("h-2 w-2 rounded-full", SOURCE_SEVERITY_DOT[sourceFindings.severity])}
              />
            )}
            {page.extractionWarning && (
              <span
                role="img"
                aria-label={t`Confirmed by Sectioning: no embedded text layer. The text was recovered from the page image.`}
                title={t`Confirmed by Sectioning: no embedded text layer. The text was recovered from the page image.`}
                className="flex items-center text-amber-600"
              >
                <TriangleAlert className="h-2.5 w-2.5" aria-hidden="true" />
              </span>
            )}
            {page.wordCount > 0 && (
              <span className="flex items-center gap-0.5 text-[10px] text-muted-foreground">
                <AlignLeft className="h-2.5 w-2.5" />
                {page.wordCount}
              </span>
            )}
            {page.imageCount > 0 && (
              <span className="flex items-center gap-0.5 text-[10px] text-muted-foreground">
                <Image className="h-2.5 w-2.5" />
                {page.imageCount}
              </span>
            )}
          </div>
        </div>
        <p className="line-clamp-2 text-[11px] text-muted-foreground leading-relaxed">
          {page.textPreview?.replace(/\n/g, " ") || t`No text extracted`}
        </p>
      </div>
    </button>
    </div>
  )
}


export function ExtractView({ bookLabel, selectedPageId: selectedPageIdProp, onSelectPage }: { bookLabel: string; selectedPageId?: string; onSelectPage?: (pageId: string | null) => void }) {
  const { t } = useLingui()
  const { data: pages, isLoading } = usePages(bookLabel)
  const { stageState, stepState, queueRun, extractRerun } = useBookRun()
  const { apiKey } = useApiKey()
  const { available: hasStructuredTextProvider, ready: providerStatusReady } = useBookStructuredTextStatus(bookLabel)
  const selectedPageId = selectedPageIdProp ?? null
  const setSelectedPageId = onSelectPage ?? (() => {})
  const { setExtra, setOnLabelClick } = useStepHeader()
  const extractState = stageState("extract")
  const extractDone = extractState === "done"
  const extractRunning = extractState === "running" || extractState === "queued"
  const extractError = extractState === "error"
  const metadataRunning = stepState("metadata") === "running"
  // Show pages progressively: once pages appear in the DB (during or after
  // the PDF extraction step), display the grid. Only show the run card when
  // no pages exist yet — remaining steps (and re-queued derived steps like
  // book-summary) run in the background TaskIndicator without hiding the grid.
  const hasPages = (pages ?? []).length > 0
  // A cancelled/interrupted run leaves the stage with pages but incomplete
  // steps, collapsing to "idle" (not done, not error, nothing running). Without
  // surfacing the run card here the page grid would show with no way to finish
  // the stage — the only escape would be to dirty a setting. An "idle" extract
  // that already has pages can only mean an interrupted run: a healthy stage is
  // "done"/"running"/"queued", and a background derived-step re-queue keeps it
  // "running"/"queued" (never idle), so this doesn't hide progressive pages.
  const extractInterrupted = hasPages && extractState === "idle"
  const showRunCard = extractError || extractInterrupted ? true : !hasPages
  // The server offers a resume when only Extract output exists and some Extract
  // steps are unfinished (SPEC-0003 RAC-21): Retry then runs those steps on the
  // existing pages. Without the offer, a book with pages cannot run Extract.
  // It offers a retry when the extraction itself failed, was cancelled or was
  // interrupted (RAC-22): Retry then discards that attempt and extracts again.
  // A retry discards content, so it is bound to the content step-status
  // described: the server refuses it if the book changed since.
  const rerunAction = (["resume", "retry"] as const).find((action) => extractRerun?.actions.includes(action)) ?? null
  const rerunAttemptId = extractRerun?.attemptId ?? null
  const rerunContentToken = rerunAction === "retry" ? extractRerun?.contentToken ?? undefined : undefined

  const handleRetryExtract = useCallback(() => {
    if (!hasStructuredTextProvider || extractRunning) return
    queueRun({
      fromStage: "extract", toStage: "extract", apiKey,
      ...(rerunAction ? { extraction: { action: rerunAction, attemptId: rerunAttemptId, ...(rerunContentToken ? { contentToken: rerunContentToken } : {}) } } : {}),
    })
  }, [hasStructuredTextProvider, extractRunning, apiKey, queueRun, rerunAction, rerunAttemptId, rerunContentToken])

  const spreadReviewRef = useRef<HTMLDivElement>(null)
  const showSpreadReview = useCallback(() => spreadReviewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), [])

  const pageList = pages ?? []
  const warnPages = pageList.filter((p) => p.extractionWarning)
  const currentIndex = selectedPageId ? pageList.findIndex((p) => p.pageId === selectedPageId) : -1
  const selectedPage = currentIndex >= 0 ? pageList[currentIndex] : null
  const prevPageId = currentIndex > 0 ? pageList[currentIndex - 1].pageId : null
  const nextPageId = currentIndex < pageList.length - 1 ? pageList[currentIndex + 1].pageId : null

  // Header breadcrumb + navigation
  useEffect(() => {
    if (showRunCard) {
      setOnLabelClick(null)
      setExtra(null)
      return () => {
        setExtra(null)
        setOnLabelClick(null)
      }
    }

    if (selectedPage) {
      setOnLabelClick(() => setSelectedPageId(null))
      setExtra(
        <>
          <span className="text-white/40 text-sm">/</span>
          <span className="text-sm font-medium">{t`Page ${String(selectedPage.pageNumber)}`}</span>
          <div className="ml-auto flex gap-1">
            <button
              type="button"
              className="flex items-center justify-center w-7 h-7 rounded bg-white/15 hover:bg-white/25 transition-colors disabled:opacity-30 disabled:cursor-default"
              disabled={!prevPageId}
              onClick={() => prevPageId && setSelectedPageId(prevPageId)}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              className="flex items-center justify-center w-7 h-7 rounded bg-white/15 hover:bg-white/25 transition-colors disabled:opacity-30 disabled:cursor-default"
              disabled={!nextPageId}
              onClick={() => nextPageId && setSelectedPageId(nextPageId)}
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </>
      )
    } else if (pageList.length > 0 && !showRunCard) {
      setOnLabelClick(null)
      setExtra(
        <span className="ml-auto text-[11px] font-medium bg-white/20 rounded-full px-2.5 py-0.5">
          {pageList.length} {pageList.length === 1 ? t`page` : t`pages`}
        </span>
      )
    } else {
      setOnLabelClick(null)
      setExtra(null)
    }
    return () => {
      setExtra(null)
      setOnLabelClick(null)
    }
  }, [selectedPageId, selectedPage?.pageNumber, pageList.length, prevPageId, nextPageId, showRunCard, setExtra, setOnLabelClick, setSelectedPageId])

  // Keyboard arrow navigation
  useEffect(() => {
    if (!selectedPageId || showRunCard) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft" && prevPageId) {
        setSelectedPageId(prevPageId)
      } else if (e.key === "ArrowRight" && nextPageId) {
        setSelectedPageId(nextPageId)
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [selectedPageId, prevPageId, nextPageId, showRunCard, setSelectedPageId])

  if (!showRunCard && isLoading) {
    return <LoadingState stageSlug="extract" label={<Trans>Loading pages...</Trans>} />
  }

  // Page detail view — available once pages exist (even while later steps run)
  if (!showRunCard && selectedPageId && pages) {
    return (
      <ExtractPageDetail
        bookLabel={bookLabel}
        pageId={selectedPageId}
      />
    )
  }

  // Page grid view
  return (
    <div>
      {!showRunCard && pageList.length > 0 && (
        <BookHeader bookLabel={bookLabel} pages={pages} metadataRunning={metadataRunning} />
      )}
      <div className="p-4">
      {showRunCard ? (
        <div className="flex flex-col gap-4">
          <MissingKeyNotice bookLabel={bookLabel} />
          {hasPages && !extractRunning && !extractRerun?.actions.length && (
            <div className="mb-4">
              <LandingPageWarning
                variant="prereq"
                title={t`Extract cannot run again`}
                description={extractRerunBlockedMessage(extractRerun?.blockedReason)}
              />
            </div>
          )}
          {hasPages && !extractRunning && !rerunAction && extractRerun?.actions.includes("replace") && (
            // Unfinished steps and no resume: the server withholds it once the
            // extraction settings changed (RAC-21). The replace is on the Overview.
            <div className="mb-4">
              <LandingPageWarning
                variant="prereq"
                title={t`The extraction settings have changed`}
                description={t`Finishing the unfinished steps would not use the new settings. Open the Extract settings to extract again with them, or change them back to finish this extraction.`}
              />
            </div>
          )}
          <StageRunCard
            stageSlug="extract"
            isRunning={extractRunning}
            completed={extractDone}
            onRun={handleRetryExtract}
            runLabel={rerunAction ? extractRerunLabel(rerunAction) : undefined}
            disabled={(!extractError && !extractInterrupted && rerunAction !== "retry") || !hasStructuredTextProvider || extractRunning || (hasPages && !rerunAction)}
            disabledReason={
              providerStatusReady && !hasStructuredTextProvider ? (
                <Trans>Connect an AI provider to retry.</Trans>
              ) : undefined
            }
          />
        </div>
      ) : pageList.length === 0 ? (
        <StageEmptyState
          icon={FileText}
          color="blue"
          title={t`No pages extracted yet`}
          subtitle={t`Run the pipeline to extract content`}
        />
      ) : (
        <>
          {warnPages.length > 0 && (
            <div className="mb-4">
              <LandingPageWarning
                variant="prereq"
                title={t`${warnPages.length} of ${pageList.length} pages had no extracted text`}
                description={
                  <Trans>
                    These pages have no embedded text layer, but the Sectioning
                    step recovered text from the page images — so this PDF looks
                    scanned or image-based. The pipeline can still work from the
                    recovered text, but for better summaries, metadata, and
                    translations, try to obtain a text-based version of this PDF
                    (one with a real text layer) rather than a scanned copy.
                  </Trans>
                }
              />
            </div>
          )}
          <SourceQualityPanel
            bookLabel={bookLabel}
            confirmedNoTextPages={warnPages.length}
            onOpenPage={setSelectedPageId}
            onShowSpreads={showSpreadReview}
          />
          <div ref={spreadReviewRef}>
            <SpreadReview bookLabel={bookLabel} />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
            {pageList.map((page) => (
              <PageCard
                key={page.pageId}
                bookLabel={bookLabel}
                page={page}
                onClick={() => setSelectedPageId(page.pageId)}
              />
            ))}
          </div>
        </>
      )}
      </div>
    </div>
  )
}
