import type { ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { CircleHelp } from "lucide-react"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { cn } from "@/lib/utils"
import { ROW_EM, RowItem } from "./ItemCard"
import { ResultList, type GridGeometry } from "./ResultList"
import { ResultsFrame } from "./ResultsFrame"
import { deskColumns } from "./layout"
import { hasPageByPage } from "../pagebypage/PageByPageSkeleton"
import type { StageResultsDef } from "./types"

const PULSE = "motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]"
const BAR = "rounded bg-muted-foreground/20 dark:bg-muted-foreground/25"

interface SkeletonShape {
  layout: StageResultsDef<unknown>["layout"]
  listGrid?: GridGeometry
  rowEm?: number
  item: () => ReactNode
  count: number
  /** Toolbar tabs to sketch. */
  tabs: number
}

/** Each stage's results skeleton: the same layout, geometry and item boxes as its results definition. */
const SHAPES: Record<string, SkeletonShape> = {
  validation: { layout: "rows", rowEm: ROW_EM, item: () => <RowItem skeleton />, count: 8, tabs: 4 },
}

/** The stages that have a loading frame: the results desk above, or the page-by-page one. */
export function hasResultsSkeleton(slug: string): boolean {
  return slug in SHAPES || hasPageByPage(slug)
}

/**
 * A stage's results screen before its data (results review RV01): the frame's three fixed rows (header, status,
 * toolbar) and the stage's own list in its real geometry, with the pane. Used by the boot skeleton and the step
 * loader for the stages that are not built page by page, so loaded content lands on the same boxes.
 */
export function ResultsSkeleton({ slug, hex }: { slug: string; hex: string }) {
  const { t } = useLingui()
  const shape = SHAPES[slug]
  if (!shape) return null
  const layout = shape.layout
  const rows = layout === "rows" || layout === "pairs"
  const list = (
    <ResultList
      items={null}
      skeletonCount={shape.count}
      keyOf={() => ""}
      mode={rows ? "rows" : "grid"}
      grid={shape.listGrid}
      rowEm={shape.rowEm}
      selectedKey={null}
      selectOnMove={false}
      onSelect={() => {}}
      renderItem={() => null}
      renderSkeleton={shape.item}
      ariaLabel={t`Loading…`}
    />
  )
  const header = (
    <div aria-hidden className="flex h-9 min-w-0 items-center gap-2.5">
      <span className="shrink-0 truncate text-[19px] font-bold tracking-tight text-foreground">{getStageLabelI18n(slug)}</span>
      <span className={cn("h-2.5 w-24", BAR)} />
      <span className="grid size-7 shrink-0 place-items-center text-muted-foreground/60">
        <CircleHelp className="size-4" />
      </span>
      <span className="w-[132px] shrink-0" />
      <span className="flex-1" />
      <span className="h-8 w-[clamp(220px,22cqw,420px)] shrink-0 rounded-lg border bg-card" />
    </div>
  )
  const status = (
    <div aria-hidden className="flex h-[52px] min-w-0 items-center gap-3 rounded-xl border bg-card px-3.5">
      <span className="size-4 shrink-0 rounded-full bg-muted" />
      <span className={cn("h-3 w-40", BAR)} />
      <span className={cn("h-2.5 w-56 opacity-70", BAR)} />
      <span className="flex-1" />
      <span className="h-8 w-28 rounded-lg bg-muted" />
    </div>
  )
  const toolbar = (
    <div aria-hidden className="flex h-10 min-w-0 items-center gap-2">
      {Array.from({ length: shape.tabs }, (_, index) => (
        <span key={index} className={cn("h-8 rounded-lg border bg-card", index === 0 ? "w-16" : "w-24")} />
      ))}
      <span className="flex-1" />
      <span className={cn("h-2.5 w-14", BAR)} />
    </div>
  )
  const body =
    <div className="grid h-full min-h-0 gap-3" style={{ gridTemplateColumns: deskColumns(layout) }}>
      <div className="relative min-h-0 min-w-0">{list}</div>
      <div className={cn("min-h-0 min-w-0 pb-24", layout === "cards" && "min-[1200px]:pb-3.5")}>
        <div aria-hidden className="flex size-full flex-col gap-3 rounded-xl border bg-card p-4">
          <span className={cn("h-3 w-28", BAR, PULSE)} />
          <span className={cn("h-9 w-full rounded-lg bg-muted", PULSE)} />
          <span className={cn("h-20 w-full rounded-lg bg-muted", PULSE)} />
        </div>
      </div>
    </div>
  return (
    <div role="status" aria-busy className="size-full">
      <span className="sr-only">{t`Loading…`}</span>
      <ResultsFrame hex={hex} header={header} status={status} toolbar={toolbar}>
        {body}
      </ResultsFrame>
    </div>
  )
}
