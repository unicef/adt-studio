import { useCallback, useMemo, useState } from "react"
import type { FilteredImage } from "../prune-review/useFilteredImages"
import { Trans, useLingui } from "@lingui/react/macro"
import { AddImageDialog } from "@/components/pipeline/stages/storyboard/components/AddImageDialog"
import { ImageCropDialog, pageBoundsToCropRect } from "@/components/pipeline/stages/storyboard/components/ImageCropDialog"
import { SegmentPreviewDialog } from "@/components/pipeline/stages/storyboard/components/SegmentPreviewDialog"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { usePages } from "@/hooks/use-pages"
import { expectedRunRatio, isSpreadPageId } from "@/components/app/screens/pipeline/shared/usePageAspect"
import { useViewportWidth } from "@/components/app/screens/pipeline/rail/useRailWidth"
import type { DescribedProblem } from "@/components/app/screens/pipeline/steps/shared/problems/useDescribeProblem"
import type { ProblemRetry } from "@/components/app/screens/pipeline/steps/shared/problems/FoldedProblem"
import { usePageProblem } from "@/components/app/screens/pipeline/steps/shared/page-inspector/problem/usePageProblem"
import { PageProblemChip } from "@/components/app/screens/pipeline/steps/shared/page-inspector/problem/PageProblemChip"
import { LoadSwap } from "@/components/app/screens/pipeline/steps/shared/page-inspector/loading/LoadSwap"
import { InspectorInfoLine } from "@/components/app/screens/pipeline/steps/shared/page-inspector/layout"
import { SkeletonBar } from "@/components/app/screens/pipeline/steps/shared/page-inspector/loading/SkeletonBar"
import { StepBody } from "../../shared/ui"
import { PageLoadError, PageNoticeGroup } from "../../shared/page-detail/PageNotices"
import { usePageDetailData } from "../page-detail/usePageDetailData"
import type { CheckNav } from "../../shared/page-view/checkNav"
import { PageScopeNav } from "../../shared/page-view/PageScopeNav"
import type { TextSheetKind } from "./parts/TextPeek"
import { focusOrder, useCheckKeys } from "./useCheckKeys"
import { usePageCheck, type CheckSource } from "./usePageCheck"
import { widthOf, type SkeletonProps, type PageViewProps } from "./types"
import { PageColumns } from "./PageColumns"
import { PageColumnsSkeleton } from "./PageColumnsSkeleton"
import { PAGE_CONTENT_CLASS } from "../../shared/pageMotion"
import { usePageWords } from "../../shared/list/pageWords"

/**
 * The Extract page view (design §2–§3, "Three columns"): the pictures to check in view. Every change
 * saves at once (auto-save, Undo in place); the header walks the pages in scope; the check bar says what is next.
 */
export function ExtractPageView({
  label,
  pageId,
  pageNumber,
  hex,
  source,
  nav,
  expectCheck,
  problem = null,
  retry,
}: {
  label: string
  pageId: string
  pageNumber: number
  hex: string
  source: CheckSource | null
  nav: CheckNav
  /** null until the left-out review knows which pages need a look. */
  expectCheck: boolean | null
  problem?: DescribedProblem | null
  retry?: ProblemRetry
}) {
  const { t } = useLingui()
  const pageWords = usePageWords()
  const data = usePageDetailData(label, pageId, nav.prevId, nav.nextId, { autoSave: true })
  const checked = usePageCheck({ source, pageId, data })
  const [picked, setFocusId] = useState<string | null>(null)
  // Deciding moves the keys (and the open card) on to the next picture still to decide.
  const check = useMemo(
    () => ({
      ...checked,
      keep: (item: FilteredImage) => {
        checked.keep(item)
        setFocusId(null)
      },
      leaveOut: (item: FilteredImage) => {
        checked.leaveOut(item)
        setFocusId(null)
      },
    }),
    [checked],
  )
  const pageProblem = usePageProblem({ label, problem, pageId, pageNumber, retry })
  const width = widthOf(useViewportWidth())
  const summary = usePages(label, { enabled: false }).data?.find((candidate) => candidate.pageId === pageId) ?? null
  const ratio = summary?.pageWidth && summary.pageHeight ? summary.pageWidth / summary.pageHeight : expectedRunRatio(label, isSpreadPageId(pageId))
  const { page, images, query } = data

  const [hoverId, setHoverId] = useState<string | null>(null)
  const [sheetKind, setSheetKind] = useState<TextSheetKind | null>(null)
  const [shownKind, setShownKind] = useState<TextSheetKind>("text")
  const openSheet = useCallback((kind: TextSheetKind) => {
    setShownKind(kind)
    setSheetKind(kind)
  }, [])
  const closeSheet = useCallback(() => setSheetKind(null), [])
  // The keys act on the picked picture, else the first one still to decide.
  const order = focusOrder(check)
  const focusId = picked && order.includes(picked) ? picked : (check.toCheck.find((entry) => entry.decision === null)?.item.imageId ?? null)

  const ready = check.ready
  useCheckKeys({ enabled: ready && sheetKind === null && images.addStep === null, check, nav, focusId, setFocusId })

  // EP04: an error belongs to the page it happened on (an error already there when the page opened is not shown) and
  // can be dismissed; the next save clears it at the source.
  const [initialFailed] = useState(() => source?.failed ?? null)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const rawError = images.save.error?.message ?? images.recrop.error?.message ?? images.add.error?.message ?? images.segmentError ?? (source?.failed && source.failed !== initialFailed ? source.failed : null)
  const saveError = rawError && rawError !== dismissed ? { message: rawError, dismiss: () => setDismissed(rawError) } : null

  const cropBounds = images.cropTargetId ? page?.imagesMeta.find((meta) => meta.imageId === images.cropTargetId)?.bounds : undefined
  const skeletonProps: SkeletonProps = { label, pageId, pageNumber, summary, ratio, pageSrc: summary ? data.pageSrc : null, expectCheck, width }
  const size = data.pageSize ?? (summary?.pageWidth && summary.pageHeight ? { w: summary.pageWidth, h: summary.pageHeight } : null)

  const viewProps: PageViewProps | null = page
    ? {
        label,
        pageId,
        page,
        data,
        check,
        nav,
        width,
        focusId,
        setFocusId,
        hoverId,
        setHoverId,
        openSheet,
        sheet: { open: sheetKind !== null, kind: shownKind, close: closeSheet },
        saveError,
      }
    : null

  return (
    <StepBody
      title={pageWords.page({ pageId, pageNumber: page?.pageNumber ?? pageNumber })}
      width="edge"
      fill
      // The page's content moves on its own while the card stays (see pageMotion.ts).
      className={PAGE_CONTENT_CLASS}
      titleExtra={pageProblem ? <PageProblemChip problem={pageProblem} hex={hex} stageName={getStageLabelI18n("extract")} onAllPages={nav.onClose} /> : undefined}
      actions={<PageScopeNav nav={nav} compact={width === "compact"} />}
    >
      <InspectorInfoLine className="flex h-[1lh] items-center">
        {size ? t`${pageId} · page image ${size.w} × ${size.h}` : summary ? pageId : <SkeletonBar className="h-2.5 w-56" />}
      </InspectorInfoLine>
      <div className="flex shrink-0 flex-col gap-4 empty:hidden">
        <PageNoticeGroup hex={hex} storyboardBuilt={data.storyboardDone} scanned={!!summary?.extractionWarning && !summary.textPreview} />
      </div>
      {query.isError && !page ? (
        <PageLoadError pageNumber={pageNumber} onRetry={() => void query.refetch()} />
      ) : (
        <LoadSwap loading={!viewProps || !ready} placeholder={<PageColumnsSkeleton {...skeletonProps} />}>
          {viewProps && <PageColumns {...viewProps} />}
        </LoadSwap>
      )}

      {images.cropTargetId && data.fullPageSrc && (
        <ImageCropDialog
          imageSrc={data.fullPageSrc}
          initialRect={cropBounds ? pageBoundsToCropRect(cropBounds) : undefined}
          onApply={async (blob) => {
            await images.recrop.mutateAsync({ imageId: images.cropTargetId ?? "", blob })
          }}
          onClose={images.closeCrop}
        />
      )}
      {images.addStep === "choose" && (
        <AddImageDialog
          bookLabel={label}
          // Every picture of the page, left out ones too: Keep brings those back.
          excludeImageIds={new Set(images.effective?.images.map((image) => image.imageId) ?? [])}
          onSelectExisting={(existing) => {
            images.setAddStep(null)
            images.add.mutate({ existing })
          }}
          onUpload={(file) => {
            images.setAddStep(null)
            images.add.mutate({ file })
          }}
          onCropFromPage={data.fullPageSrc ? () => images.setAddStep("crop") : undefined}
          onClose={() => images.setAddStep(null)}
        />
      )}
      {images.addStep === "crop" && data.fullPageSrc && (
        <ImageCropDialog
          imageSrc={data.fullPageSrc}
          onApply={async (blob) => {
            await images.add.mutateAsync({ crop: blob })
          }}
          onClose={() => images.setAddStep(null)}
        />
      )}
      {images.segmentPreview && (
        <SegmentPreviewDialog
          imageSrc={images.segmentPreview.imageSrc}
          imageWidth={images.segmentPreview.imageWidth}
          imageHeight={images.segmentPreview.imageHeight}
          regions={images.segmentPreview.regions}
          onApply={(regions) =>
            images.applySegmentation.mutateAsync({
              imageId: images.segmentPreview?.imageId ?? "",
              regions,
            })
          }
          onClose={images.closeSegmentPreview}
        />
      )}
    </StepBody>
  )
}
