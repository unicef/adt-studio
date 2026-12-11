import type { ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { PagePreview } from "@/components/app/screens/pipeline/steps/shared/page-inspector/PagePreview"
import type { PageSize } from "@/components/app/screens/pipeline/steps/shared/page-inspector/types"
import { cn } from "@/lib/utils"
import { isSharedPage } from "../../../shared/pageMotion"

const NONE: never[] = []
const noop = () => {}

/** Sectioning pages are drawn at most 1.6 × their pixel size (design §4, 2560 / 3840), centred. */
export const PART_PAGE_ZOOM = 1.6

/** The page fitted to its box (never above `PART_PAGE_ZOOM` × its size), with an overlay in page percentages. */
export function PageCanvas({
  src,
  lowSrc,
  size,
  pageNumber,
  overlay,
  className,
  pageId,
}: {
  src: string | null
  lowSrc?: string | null
  size: PageSize | null
  pageNumber: number
  overlay?: ReactNode
  className?: string
  /** Lab `pagemotion` B: the page the grid's card grows into (and back out of). */
  pageId?: string
}) {
  return (
    <div className={cn("grid size-full min-h-0 min-w-0 place-items-center", className)}>
      <div className="grid size-full place-items-center [container-type:size]" style={{ maxWidth: size ? size.w * PART_PAGE_ZOOM : undefined }} data-page-shot-host={pageId ? "" : undefined} data-shared-shot={(pageId && isSharedPage(pageId)) || undefined}>
        <PagePreview src={src} lowSrc={lowSrc} pageNumber={pageNumber} size={size} entries={NONE} hoverId={null} selectedId={null} onHover={noop} onSelect={noop} overlay={overlay} />
      </div>
    </div>
  )
}

/** Legend under the page: what the outlines mean, and (honestly) what has no outline. */
export function OutlineLegend({ hint, className }: { hint?: string | null; className?: string }) {
  const { t } = useLingui()
  return (
    <p className={cn("flex items-center gap-3 overflow-hidden text-[11px] whitespace-nowrap text-muted-foreground", className)}>
      <span className="flex items-center gap-1.5">
        <i aria-hidden className="inline-block h-[9px] w-3 rounded-[2px] border-2 border-[var(--chrome-hex)]" />
        {t`In the book`}
      </span>
      <span className="flex items-center gap-1.5">
        <i aria-hidden className="inline-block h-[9px] w-3 rounded-[2px] border-[1.5px] border-dashed border-zinc-500" />
        {t`Left out`}
      </span>
      {hint && <span className="truncate">{hint}</span>}
    </p>
  )
}
