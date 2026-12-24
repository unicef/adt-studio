import { useMemo } from "react"
import { ChevronLeft, ChevronRight, ImageOff, LayoutGrid } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import type { PageDetail } from "@/api/client"
import { usePage, usePageImage, usePages } from "@/hooks/use-pages"
import { expectedRunRatio, isSpreadPageId } from "@/components/app/screens/pipeline/shared/usePageAspect"
import { pageViewThumbnailUrl } from "@/components/app/screens/pipeline/shared/page-thumbnail/pageThumbnail"
import { SkeletonBar } from "../shared/page-inspector/loading/SkeletonBar"
import { useActiveConfig } from "@/hooks/use-debug"
import { useBookRun } from "@/hooks/use-book-run"
import { tint } from "@/components/app/screens/pipeline/shared/tint"
import { CascadeResetDialog } from "@/components/pipeline/components/CascadeResetDialog"
import { DetailNavButton, SaveError, StepBody, StepEmptyHint } from "../shared/ui"
import { usePrefetchAdjacentPages } from "../shared/usePrefetchAdjacentPages"
import { PageLoadError, PageNoticeGroup } from "../shared/page-detail/PageNotices"
import { SectioningSectionCard } from "./SectioningSectionCard"
import { useSectioningEdits } from "./useSectioningEdits"
import { useSectionDrag } from "./useSectionDrag"
import { usePageWords } from "../shared/list/pageWords"

export function SectioningPageDetail({
  label,
  pageId,
  pageNumber,
  accent,
  prevPageId,
  nextPageId,
  onStep,
  onClose,
}: {
  label: string
  pageId: string
  pageNumber: number
  accent: string
  prevPageId: string | null
  nextPageId: string | null
  onStep: (pageId: string) => void
  onClose: () => void
}) {
  const { t } = useLingui()
  const pageWords = usePageWords()
  const { data: page, isLoading, isError, refetch } = usePage(label, pageId)
  const { stageState } = useBookRun()
  const storyboardDone = stageState("storyboard") === "done"
  usePrefetchAdjacentPages(label, prevPageId, nextPageId)

  return (
    <StepBody
      headingLevel={2}
      title={pageWords.page({ pageId, pageNumber: page?.pageNumber ?? pageNumber })}
      meta={pageId}
      actions={
        <>
          <DetailNavButton
            icon={ChevronLeft}
            label={t`Previous page`}
            onClick={() => prevPageId && onStep(prevPageId)}
            disabled={!prevPageId}
          />
          <DetailNavButton
            icon={ChevronRight}
            label={t`Next page`}
            onClick={() => nextPageId && onStep(nextPageId)}
            disabled={!nextPageId}
          />
          <DetailNavButton icon={LayoutGrid} label={t`All pages`} onClick={onClose}>
            <Trans>All pages</Trans>
          </DetailNavButton>
        </>
      }
    >
      {isError && !page ? (
        <PageLoadError pageNumber={pageNumber} onRetry={() => void refetch()} />
      ) : isLoading || !page ? (
        <SectioningPlaceholder label={label} pageId={pageId} accent={accent} storyboardDone={storyboardDone} />
      ) : !page.sectioningTree ? (
        <StepEmptyHint>
          <Trans>This page has no sectioning output yet.</Trans>
        </StepEmptyHint>
      ) : (
        <SectioningEditor
          label={label}
          pageId={pageId}
          page={page}
          accent={accent}
          storyboardDone={storyboardDone}
          hasPrevPage={!!prevPageId}
          hasNextPage={!!nextPageId}
        />
      )}
    </StepBody>
  )
}

function SectioningEditor({
  label,
  pageId,
  page,
  accent,
  storyboardDone,
  hasPrevPage,
  hasNextPage,
}: {
  label: string
  pageId: string
  page: PageDetail
  accent: string
  storyboardDone: boolean
  hasPrevPage: boolean
  hasNextPage: boolean
}) {
  const { t } = useLingui()
  const { data: imageData } = usePageImage(label, pageId)
  const { data: configData } = useActiveConfig(label)

  const merged = configData?.merged
  const textRoles = merged?.role_types as Record<string, string> | undefined
  const containerStructures = merged?.structure_types as Record<string, string> | undefined
  const sectionTypes = useMemo(() => {
    const all = merged?.section_types as Record<string, string> | undefined
    if (!all) return undefined
    const disabled = new Set((merged?.disabled_section_types as string[]) ?? [])
    return Object.fromEntries(Object.entries(all).filter(([key]) => !disabled.has(key)))
  }, [merged])

  const edits = useSectioningEdits(label, pageId, page)
  const busy = edits.saving || edits.structuralBusy
  const pageDrag = useSectionDrag(edits.mergedSections, edits.changeSection)
  const reasoning = page.sectioningTree?.reasoning

  return (
    <>
      <PageNoticeGroup hex={accent} storyboardBuilt={storyboardDone} scanned={!!page.extractionWarning} />

      <SaveError error={edits.saveError} />

      {reasoning && (
        <p
          className="rounded-lg px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground"
          style={{ background: tint(accent, 0.06) }}
        >
          {reasoning}
        </p>
      )}

      <div className="flex gap-6">
        <div className="w-[45%] shrink-0 self-start lg:sticky lg:top-0">
          {imageData ? (
            <img
              src={`data:image/png;base64,${imageData.imageBase64}`}
              alt={t`Page image`}
              className="block h-auto w-full rounded-lg border bg-white shadow-sm"
            />
          ) : (
            <div className="flex aspect-[3/4] w-full items-center justify-center rounded-lg border bg-muted/50 text-[12.5px] text-muted-foreground">
              <div className="flex flex-col items-center gap-2">
                <ImageOff className="size-6" />
                <Trans>Loading image…</Trans>
              </div>
            </div>
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-4">
          {edits.mergedSections.length === 0 ? (
            <StepEmptyHint>
              <Trans>No sections on this page</Trans>
            </StepEmptyHint>
          ) : (
            edits.mergedSections.map((section, index) => (
              <SectioningSectionCard
                key={section.sectionId}
                label={label}
                section={section}
                index={index}
                count={edits.mergedSections.length}
                accent={accent}
                hasPrevPage={hasPrevPage}
                hasNextPage={hasNextPage}
                edited={!!edits.pendingBySectionId[section.sectionId]}
                busy={busy}
                structuralDisabled={edits.structuralDisabled}
                dirty={edits.dirty}
                sectionTypes={sectionTypes}
                textRoles={textRoles}
                containerStructures={containerStructures}
                pageDrag={pageDrag}
                onChange={edits.changeSection}
                onMerge={edits.mergeSection}
                onMergeCrossPage={edits.mergeSectionCrossPage}
                onRequestMerge={edits.requestSectionMerge}
                onRequestSplit={edits.requestSplitSection}
                onRequestClone={edits.requestCloneSection}
                onRequestDelete={edits.requestDeleteSection}
              />
            ))
          )}
        </div>
      </div>

      {edits.pendingOp && (
        <CascadeResetDialog
          open
          onOpenChange={(next) => {
            if (!next) edits.cancelPendingOp()
          }}
          affectedStages={edits.downstreamAffected}
          headerStageSlug="sectioning"
          title={edits.pendingOp.title}
          description={
            <>
              {edits.pendingOp.description}
              {edits.downstreamAffected.length > 0 && (
                <>
                  {edits.pendingOp.description ? " " : null}
                  <Trans>
                    Review the affected stages after this change.
                  </Trans>
                </>
              )}
            </>
          }
          confirmLabel={edits.pendingOp.confirmLabel}
          confirmColorClass={edits.pendingOp.colorClass}
          confirmIcon={edits.pendingOp.icon}
          onConfirm={edits.confirmPendingOp}
        />
      )}
    </>
  )
}

/**
 * The page view while its detail loads, in the editor's own layout: the notes row (from the page list),
 * the page image at its real ratio on the left (the image itself as soon as it arrives), and the section
 * list as placeholder groups on the right. Replaces the dashed spinner box.
 */
function SectioningPlaceholder({ label, pageId, accent, storyboardDone }: { label: string; pageId: string; accent: string; storyboardDone: boolean }) {
  const { t } = useLingui()
  const pages = usePages(label, { enabled: false })
  const summary = pages.data?.find((entry) => entry.pageId === pageId)
  const ratio = summary?.pageWidth && summary.pageHeight ? summary.pageWidth / summary.pageHeight : expectedRunRatio(label, isSpreadPageId(pageId))
  return (
    <div aria-busy className="contents">
      <span role="status" className="sr-only">
        {t`Loading page…`}
      </span>
      <PageNoticeGroup hex={accent} storyboardBuilt={storyboardDone} scanned={!!summary?.extractionWarning} />
      <div aria-hidden className="flex gap-6">
        <div className="w-[45%] shrink-0 self-start">
          <div className="relative w-full overflow-hidden rounded-lg border bg-muted shadow-sm motion-safe:animate-pulse" style={{ aspectRatio: ratio.toFixed(4) }}>
            {summary && <img src={pageViewThumbnailUrl(label, pageId)} alt="" className="absolute inset-0 size-full bg-white object-contain" />}
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <SkeletonBar className="h-5 w-40" />
          {[0, 1].map((group) => (
            <div key={group} className="flex flex-col gap-2.5 rounded-xl border bg-card p-3.5">
              <SkeletonBar className="h-[18px] w-[120px] rounded-full" />
              {Array.from({ length: 6 }, (_, row) => (
                <span key={row} className="flex h-6 items-center gap-2">
                  <SkeletonBar className="size-4 shrink-0" />
                  <SkeletonBar className={row % 3 === 2 ? "h-2.5 w-2/3" : "h-2.5 w-full"} />
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
