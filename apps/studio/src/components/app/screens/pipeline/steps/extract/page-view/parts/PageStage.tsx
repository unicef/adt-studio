import { useMemo } from "react"
import { useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { PagePreview } from "@/components/app/screens/pipeline/steps/shared/page-inspector/PagePreview"
import type { PageDetail } from "@/api/client"
import type { PageDetailData } from "../../page-detail/usePageDetailData"
import type { PageCheck } from "../usePageCheck"
import { PageBoxes, boxesOf } from "./PageBoxes"
import { PAGE_ZOOM } from "../layout"
import { isSharedPage } from "@/components/app/screens/pipeline/steps/shared/pageMotion"

const NONE: never[] = []
const noop = () => {}

/** The page fitted to its box, never above `PAGE_ZOOM` × its pixel size (design §2.7), with the check's boxes on it. */
export function PageStage({
  page,
  data,
  check,
  focusId,
  hoverId,
  setHoverId,
  setFocusId,
  className,
}: {
  page: PageDetail
  data: PageDetailData
  check: PageCheck
  focusId: string | null
  hoverId: string | null
  setHoverId: (id: string | null) => void
  setFocusId: (id: string | null) => void
  className?: string
}) {
  const show = useMemo(() => new Set([hoverId, focusId].filter((id): id is string => !!id)), [hoverId, focusId])
  const boxes = useMemo(() => boxesOf(check, data.pageSize, show), [check, data.pageSize, show])
  const cap = data.pageSize ? data.pageSize.w * PAGE_ZOOM : undefined
  return (
    <div className={cn("grid size-full min-h-0 min-w-0 place-items-center", className)}>
      <div className="grid size-full place-items-center [container-type:size]" style={{ maxWidth: cap }} data-page-shot-host data-shared-shot={isSharedPage(page.pageId) || undefined}>
        <PagePreview
          src={data.pageSrc}
          lowSrc={data.lowSrc}
          pageNumber={page.pageNumber}
          size={data.pageSize}
          entries={NONE}
          hoverId={null}
          selectedId={null}
          onHover={noop}
          onSelect={noop}
          overlay={<PageBoxes boxes={boxes} activeId={hoverId ?? focusId} onPick={setFocusId} onHover={setHoverId} />}
        />
      </div>
    </div>
  )
}

/** Legend line under the page. */
export function BoxLegend({ className, hint = true }: { className?: string; hint?: boolean }) {
  const { t } = useLingui()
  return (
    <p className={cn("flex items-center gap-3 overflow-hidden text-[11px] whitespace-nowrap text-muted-foreground", className)}>
      <span className="flex items-center gap-1.5">
        <i aria-hidden className="inline-block h-[9px] w-3 rounded-[2px] bg-[var(--chrome-hex)]" />
        {t`Kept`}
      </span>
      <span className="flex items-center gap-1.5">
        <i aria-hidden className="inline-block h-[9px] w-3 rounded-[2px] bg-[#f59e0b] dark:bg-[#fbbf24]" />
        {t`Left out, to check`}
      </span>
      {hint && <span className="truncate">{t`Hover a row to see the others`}</span>}
    </p>
  )
}
