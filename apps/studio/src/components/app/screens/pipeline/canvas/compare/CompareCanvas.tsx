import { useEffect, useRef, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { KeptImage } from "@/components/app/ui/KeptImage"
import { ScrollArea } from "@/components/ui/scroll-area"
import { lowResThumbnail, pageViewThumbnailUrl } from "@/components/app/screens/pipeline/shared/page-thumbnail/pageThumbnail"
import { pdfPagesOf } from "@/components/app/screens/pipeline/shared/pdfPages"
import type { Viewport } from "@/components/app/screens/pipeline/shared/types"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { cn } from "@/lib/utils"
import { useCanvasWheelZoom } from "../canvasLayout"
import { useCanvasEditing } from "../editing/CanvasEditing"
import { overlayOpen } from "../useCanvasNavigation"
import { COMPARE_TOGGLE_ID } from "./CompareToggle"
import { useScrollSync } from "./scrollSync"

export interface CompareCanvasProps {
  label: string
  page: PipelinePage
  viewport: Viewport
  zoom: number
  onZoomChange: (zoom: number) => void
  on: boolean
  onClose: () => void
  /** The built page. It keeps its place in the tree, so turning the compare on or off never reloads it. */
  children: ReactNode
}

const CARD = "relative flex min-h-0 min-w-0 flex-1 basis-0 flex-col overflow-hidden rounded-xl border bg-card"

function CardTitle({ title, detail }: { title: ReactNode; detail: ReactNode }) {
  return (
    <h2 className="flex h-9 shrink-0 items-center gap-1 truncate px-3 text-[12px] font-semibold text-foreground">
      {title}
      <span className="font-normal text-muted-foreground">· {detail}</span>
    </h2>
  )
}

function SourcePdf({ label, page, zoom, onZoomChange }: Pick<CompareCanvasProps, "label" | "page" | "zoom" | "onZoomChange">) {
  const { t } = useLingui()
  const scrollRef = useRef<HTMLDivElement>(null)
  useCanvasWheelZoom(scrollRef, zoom, onZoomChange)
  const [first, last] = pdfPagesOf(page)
  const pages = last ? t`pages ${first}–${last}` : t`page ${first}`
  const ratio = page.pageWidth && page.pageHeight ? page.pageWidth / page.pageHeight : undefined
  return (
    <>
      <CardTitle title={<Trans>Source PDF</Trans>} detail={pages} />
      <ScrollArea ref={scrollRef} horizontal viewportLabel={t`Source PDF, ${pages}`} className="min-h-0 w-full flex-1">
        <div className="min-w-full px-3 pb-[190px]" style={{ width: `calc(${zoom} * (100% - 24px) + 24px)` }}>
          <div className="relative w-full overflow-hidden rounded-lg border bg-white" style={{ aspectRatio: ratio }}>
            <KeptImage key={`low-${page.pageId}`} src={lowResThumbnail(label, page.pageId)} alt="" className="absolute inset-0 size-full" />
            <KeptImage key={page.pageId} src={pageViewThumbnailUrl(label, page.pageId)} alt={t`Source PDF, ${pages}`} className="relative block h-auto w-full" />
          </div>
          <p className="pt-3 text-[12px] leading-relaxed text-muted-foreground">
            <Trans>Follows the page you open in the list.</Trans>
            <br />
            <Trans>Zoom and scroll move both sides together.</Trans>
          </p>
        </div>
      </ScrollArea>
    </>
  )
}

/** The Storyboard canvas, and the same canvas split in two while "Compare with PDF" is on. */
export function CompareCanvas({ label, page, viewport, zoom, onZoomChange, on, onClose, children }: CompareCanvasProps) {
  const pdfRef = useRef<HTMLElement>(null)
  const builtRef = useRef<HTMLElement>(null)
  useScrollSync(pdfRef, builtRef, on)
  const { selection } = useCanvasEditing()

  useEffect(() => {
    if (!on) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      // Escape first closes what is on top or lets go of the selected element; the compare is next.
      if (selection || overlayOpen()) return
      const target = event.target as HTMLElement | null
      if (target?.closest?.("input, textarea, select, [contenteditable='true']")) return
      if (pdfRef.current?.contains(document.activeElement)) document.getElementById(COMPARE_TOGGLE_ID)?.focus()
      onClose()
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [on, onClose, selection])

  return (
    <div data-compare={on || undefined} className={on ? "flex min-h-0 w-full flex-1 gap-3 px-4 pt-[60px] pb-4" : "contents"}>
      {on && (
        <section ref={pdfRef} data-compare-side="pdf" className={cn(CARD, "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200")}>
          <SourcePdf label={label} page={page} zoom={zoom} onZoomChange={onZoomChange} />
        </section>
      )}
      <section ref={builtRef} data-compare-side="built" className={on ? CARD : "contents"}>
        {on && (
          <CardTitle
            title={<Trans>Built page</Trans>}
            detail={viewport === "desktop" ? <Trans>Desktop</Trans> : viewport === "tablet" ? <Trans>Tablet</Trans> : <Trans>Mobile</Trans>}
          />
        )}
        {children}
      </section>
    </div>
  )
}
