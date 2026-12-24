import { useCallback, useMemo, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { useRouter } from "@tanstack/react-router"
import { ListChecks } from "lucide-react"
import { PREVIEW_HIGHLIGHT_SEVERITIES, type AccessibilityFinding } from "@adt/types"
import { CatalogSummary } from "@/components/pipeline/components/OutputReview"
import { needsAttention } from "@/components/pipeline/components/output-review/review-plan"
import { PreviewAccessibilityCard } from "@/components/pipeline/stages/PreviewAccessibilityCard"
import { PreviewValidationCard } from "@/components/pipeline/stages/PreviewValidationCard"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { NO_DRAG_REGION } from "@/constants"
import { useAccessibilityAssessment } from "@/hooks/use-debug"
import { useOutputs } from "@/hooks/use-outputs"
import { useReviewerValidationCatalog } from "@/hooks/use-reviewer-validation"
import { findAccessibilityPage, summarizeAccessibilityPage } from "@/lib/accessibility-summary"
import { cn } from "@/lib/utils"
import type { PreviewSession } from "./usePreviewSession"

/** What the preview leaves out or shows out of date, and the sections no page owns. Nothing to say, nothing shown. */
export function PreviewContents({ label, className }: { label: string; className?: string }) {
  const { t } = useLingui()
  const { data } = useOutputs(label, true)
  // Left out although it was made: worth a colour. A step nobody ran yet is only a line in the list.
  const leftOut = (data?.conflicts?.length ?? 0) + (data?.ownershipWarnings?.length ?? 0) > 0
  if (!leftOut && !data?.outputs.some(needsAttention)) return null
  const hint = t`What is included and what is missing`
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          style={NO_DRAG_REGION}
          title={hint}
          aria-label={hint}
          data-preview-contents=""
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-md outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60",
            leftOut ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground hover:text-foreground",
            className,
          )}
        >
          <ListChecks className="size-4" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[70vh] w-[560px] max-w-[calc(100vw-4rem)] overflow-y-auto px-3 py-2">
        <CatalogSummary bookLabel={label} disclosure expanded />
      </PopoverContent>
    </Popover>
  )
}

/** The page a section belongs to ("pg003_sec001" → "pg003"), else the file's own name. */
function reviewPageId(sectionId: string | null, href: string | null): string | null {
  if (sectionId) return sectionId.match(/^(.+)_sec\d{3}$/)?.[1] ?? sectionId
  return href ? (href.split("/").pop() ?? href).replace(/\.html$/i, "") || null : null
}

function reviewPageNumber(pageId: string | null): number | null {
  const value = Number(pageId?.match(/pg0*(\d+)/i)?.[1])
  return Number.isFinite(value) && value > 0 ? value : null
}

/** The open page's accessibility findings (outlined in the book on hover) and its review by a person. */
export function PreviewReview({ label, session }: { label: string; session: PreviewSession }) {
  const router = useRouter()
  const { data, isLoading, error } = useAccessibilityAssessment(label)
  const reviewerEnabled = useReviewerValidationCatalog(label).data?.enabled ?? false
  const [accessibilityOpen, setAccessibilityOpen] = useState(false)
  const [reviewOpen, setReviewOpen] = useState(false)
  const { bridgePage, highlight } = session

  const assessment = data?.assessment ?? null
  const result = useMemo(() => (assessment && bridgePage ? findAccessibilityPage(assessment, bridgePage) : null), [assessment, bridgePage])
  const summary = useMemo(() => {
    const found = summarizeAccessibilityPage(result)
    if (found || !assessment || !bridgePage?.href) return found
    return {
      sectionId: bridgePage.sectionId ?? bridgePage.href,
      href: bridgePage.href,
      title: bridgePage.title,
      issueCount: 0,
      reviewCount: 0,
      totalCount: 0,
      hasError: false,
      status: "clean" as const,
      categories: [],
    }
  }, [result, assessment, bridgePage])

  const outline = useCallback(
    (finding: AccessibilityFinding | null) =>
      highlight(finding?.nodes.flatMap((node) => node.target) ?? [], PREVIEW_HIGHLIGHT_SEVERITIES.find((severity) => severity === finding?.impact) ?? "unknown"),
    [highlight],
  )

  const pageId = reviewPageId(bridgePage?.sectionId ?? null, bridgePage?.href ?? null)
  return (
    // The cards' own corner: inside the book's frame and above the reader's bar, so the book can be turned while they
    // are open. Closed, they stand one above the other; open, a card takes the corner itself.
    <div className="pointer-events-none absolute top-0 right-5 bottom-20 left-5 z-20 flex flex-col items-end justify-end gap-2.5 pr-4 pb-4 [&>*]:pointer-events-auto">
      {reviewerEnabled && (
        <PreviewValidationCard
          label={label}
          panelOpen={false}
        collapsedClassName="static"
          otherCardExpanded={accessibilityOpen}
          currentPage={{
            pageId,
            pageNumber: result?.pageNumber ?? reviewPageNumber(pageId),
            sectionId: bridgePage?.sectionId ?? null,
            href: bridgePage?.href ?? null,
            title: bridgePage?.title ?? null,
            hasImages: bridgePage?.hasImages ?? false,
            hasActivity: bridgePage?.hasActivity ?? false,
            signLanguageEnabled: bridgePage?.signLanguageEnabled ?? false,
          }}
          onNavigateToPage={session.goToPage}
          onExpandedChange={setReviewOpen}
          onOpenValidation={() =>
            void router.navigate({
              to: "/pipeline/$label/$step",
              params: { label, step: "validation" },
              search: { tab: "reviewer-validation" } as never,
            })
          }
        />
      )}
      <PreviewAccessibilityCard
        label={label}
        assessment={assessment}
        isLoading={isLoading}
        error={error}
        currentPage={summary}
        currentPageResult={result}
        panelOpen={false}
        collapsedClassName="static"
        otherCardExpanded={reviewOpen}
        onExpandedChange={setAccessibilityOpen}
        onFindingHover={outline}
      />
    </div>
  )
}
