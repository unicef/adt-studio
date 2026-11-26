import type { ReactNode } from "react"
import { ChevronLeft, ChevronRight, LayoutGrid, Loader2 } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { DetailNavButton, StepBody, StepEmptyHint } from "../ui"
import { PageDetailImage } from "./PageDetailImage"
import { PageLoadError } from "./PageNotices"
import { DetailPaneSide } from "./variants/DetailPaneSide"

export type PageDetailState = "loading" | "error" | "empty" | "ready"

export interface PageDetailFrameProps {
  label: string
  pageId: string
  pageNumber: number
  meta?: ReactNode
  prevPageId: string | null
  nextPageId: string | null
  onStep: (pageId: string) => void
  onClose: () => void
  state?: PageDetailState
  onRetry?: () => void
  emptyMessage?: ReactNode
  versionPicker?: ReactNode
  notice?: ReactNode
  children?: ReactNode
}

export function PageDetailFrame({
  label,
  pageId,
  pageNumber,
  meta,
  prevPageId,
  nextPageId,
  onStep,
  onClose,
  state = "ready",
  onRetry,
  emptyMessage,
  versionPicker,
  notice,
  children,
}: PageDetailFrameProps) {
  const { t } = useLingui()
  // The lab `detailpane` switch had no effect and is gone: the side pane is the one layout.
  const Pane = DetailPaneSide

  return (
    <StepBody
      title={<Trans>Page {pageNumber}</Trans>}
      meta={meta ?? pageId}
      actions={
        <>
          {versionPicker}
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
      {notice}
      {state === "loading" ? (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-dashed p-3 text-[12px] text-muted-foreground">
          <Loader2 className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" />
          <Trans>Loading page {pageNumber}…</Trans>
        </div>
      ) : state === "error" ? (
        <PageLoadError pageNumber={pageNumber} onRetry={onRetry} />
      ) : (
        <Pane image={<PageDetailImage label={label} pageId={pageId} pageNumber={pageNumber} />}>
          {state === "empty" ? <StepEmptyHint>{emptyMessage ?? <Trans>Nothing on this page yet.</Trans>}</StepEmptyHint> : children}
        </Pane>
      )}
    </StepBody>
  )
}
