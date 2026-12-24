import { useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Trans, useLingui } from "@lingui/react/macro"
import { KeptImage } from "@/components/app/ui/KeptImage"
import { lowResThumbnail, pageViewThumbnailUrl } from "@/components/app/screens/pipeline/shared/page-thumbnail/pageThumbnail"
import { pdfPagesOf } from "@/components/app/screens/pipeline/shared/pdfPages"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { cn } from "@/lib/utils"
import { PDF_CARD_FRAME, pdfCardPlace, pdfCardSize } from "./pdfPageCardLayout"

export interface PdfPageCardProps {
  label: string
  page: PipelinePage
  /** The row the card belongs to. */
  row: DOMRect
  /** Right edge of the rail: the card opens beside the rail, not beside the row. */
  railRight: number
  leaving: boolean
  onPointerEnter: () => void
  onPointerLeave: () => void
  cardRef: React.RefObject<HTMLDivElement | null>
}

/** The PDF page of a Storyboard page, beside the rail (board card 2). It never takes the focus. */
export function PdfPageCard({ label, page, row, railRight, leaving, onPointerEnter, onPointerLeave, cardRef }: PdfPageCardProps) {
  const { t } = useLingui()
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const pages = pdfPagesOf(page)
  const [first, last] = pages
  const ratio = page.pageWidth && page.pageHeight ? page.pageWidth / page.pageHeight : last ? 1.5 : 0.75
  const size = pdfCardSize({ spread: pages.length > 1, ratio, viewport })
  const [height, setHeight] = useState(size.pictureHeight + PDF_CARD_FRAME)
  const node = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    if (node.current) setHeight(node.current.offsetHeight)
  }, [page.pageId, page.hasRendering, page.isDiscarded, size.pictureHeight])
  const { top, left, tail } = pdfCardPlace({ row, railRight, width: size.width, height, viewport })

  return createPortal(
    <div
      ref={(element) => {
        node.current = element
        cardRef.current = element
      }}
      role="tooltip"
      data-pdf-card={page.pageId}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      className={cn(
        "fixed z-50 flex flex-col rounded-xl border bg-card p-3 shadow-[0_18px_48px_-18px_rgba(15,23,42,0.45)] dark:shadow-[0_18px_48px_-14px_rgba(0,0,0,0.75)]",
        "transition-opacity duration-[140ms] motion-reduce:transition-none",
        leaving ? "opacity-0" : "opacity-100 starting:opacity-0",
      )}
      style={{ top, left, width: size.width }}
    >
      <span aria-hidden className="absolute -left-[5px] size-2.5 -translate-y-1/2 rotate-45 border-b border-l bg-card" style={{ top: tail }} />
      <p className="text-[13px] font-semibold text-foreground">{last ? t`PDF pages ${first}–${last}` : t`PDF page ${first}`}</p>
      {page.hasRendering && !page.isDiscarded ? (
        <p className="pb-2 text-[12px] text-muted-foreground">
          <Trans>The PDF page this was built from</Trans>
        </p>
      ) : (
        <span className="h-2" />
      )}
      <div className="relative overflow-hidden rounded-lg border bg-white" style={{ height: size.pictureHeight }}>
        <KeptImage key={`low-${page.pageId}`} src={lowResThumbnail(label, page.pageId)} alt="" className="absolute inset-0 size-full object-contain" />
        <KeptImage key={page.pageId} src={pageViewThumbnailUrl(label, page.pageId)} alt="" className="absolute inset-0 size-full object-contain" />
      </div>
      {page.hasRendering && (
        <p className="pt-2 text-[12px] text-muted-foreground">
          <Trans>“Compare with PDF” keeps it open beside the page</Trans>
        </p>
      )}
    </div>,
    document.body,
  )
}
