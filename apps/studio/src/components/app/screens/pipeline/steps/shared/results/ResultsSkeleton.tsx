import type { ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { CircleHelp } from "lucide-react"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { cn } from "@/lib/utils"
import { MediaTile, PAGE_CARD, PAIR_EM, PageCard, ROW_EM, RowItem, PairRow } from "./ItemCard"
import { ResultList, type GridGeometry } from "./ResultList"
import { ResultsFrame } from "./ResultsFrame"
import { deskColumns, openGrid } from "./layout"
import type { StageResultsDef } from "./types"

const PULSE = "motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]"
const BAR = "rounded bg-muted-foreground/20 dark:bg-muted-foreground/25"

interface SkeletonShape {
  layout: StageResultsDef<unknown>["layout"]
  /** B's layout when it differs (Glossary and Quizzes open as cards). */
  layoutB?: StageResultsDef<unknown>["layout"]
  listGrid?: GridGeometry
  cardGrid?: GridGeometry
  rowEm?: number
  cardRowEm?: number
  item: () => ReactNode
  card?: () => ReactNode
  count: number
  /** Toolbar tabs to sketch. */
  tabs: number
  /** B has a side card from 1700 px. */
  sideB?: boolean
}

const OPEN_CARD = () => <div aria-hidden className={cn("size-full rounded-xl border bg-card", PULSE)} />
const PAGE_GRID: GridGeometry = { min: 190, max: 460, heightOf: PAGE_CARD.heightOf }
const WIDE_PAGE: GridGeometry = { min: 520, max: 900, heightOf: (width) => Math.round(Math.min(560, Math.max(300, width * 0.5))) }

/** Each stage's results skeleton: the same layout, geometry and item boxes as its results definition. */
const SHAPES: Record<string, SkeletonShape> = {
  extract: { layout: "cards", listGrid: PAGE_GRID, cardGrid: PAGE_GRID, item: () => <PageCard skeleton />, count: 12, tabs: 3 },
  sectioning: { layout: "cards", listGrid: PAGE_GRID, cardGrid: PAGE_GRID, item: () => <PageCard skeleton />, count: 12, tabs: 3 },
  captions: { layout: "cards", listGrid: PAGE_GRID, cardGrid: WIDE_PAGE, item: () => <PageCard skeleton />, card: OPEN_CARD, count: 12, tabs: 4 },
  "easy-read": { layout: "cards", listGrid: PAGE_GRID, cardGrid: { ...WIDE_PAGE, max: 1100 }, item: () => <PageCard skeleton />, card: OPEN_CARD, count: 12, tabs: 2 },
  glossary: { layout: "rows", layoutB: "tiles", rowEm: ROW_EM, cardGrid: { min: 280, max: 520, heightOf: (_w, fs) => Math.round(13 * fs) }, item: () => <RowItem skeleton />, card: OPEN_CARD, count: 12, tabs: 4 },
  quizzes: { layout: "rows", layoutB: "tiles", rowEm: ROW_EM, cardGrid: { min: 280, max: 560, heightOf: (_w, fs) => Math.round(22 * fs) }, item: () => <RowItem skeleton />, card: OPEN_CARD, count: 8, tabs: 2 },
  toc: { layout: "rows", rowEm: ROW_EM, cardRowEm: ROW_EM, item: () => <RowItem skeleton />, count: 8, tabs: 3, sideB: true },
  translate: { layout: "pairs", rowEm: PAIR_EM, cardRowEm: 6.4, item: () => <PairRow skeleton />, count: 14, tabs: 4, sideB: true },
  speech: { layout: "pairs", rowEm: PAIR_EM, cardRowEm: 11, item: () => <PairRow skeleton />, count: 14, tabs: 4, sideB: true },
  "sign-language": {
    layout: "tiles",
    listGrid: { min: 240, max: 420, heightOf: (width) => Math.round((width * 9) / 16 + 60) },
    cardGrid: { min: 260, max: 440, heightOf: (width) => Math.round((width * 9) / 16 + 92) },
    item: () => <MediaTile skeleton />,
    count: 8,
    tabs: 2,
  },
  validation: { layout: "rows", rowEm: ROW_EM, cardRowEm: 15, item: () => <RowItem skeleton />, count: 8, tabs: 4 },
}

export function hasResultsSkeleton(slug: string): boolean {
  return slug in SHAPES
}

/**
 * A stage's results screen before its data (results review RV01): the frame's three fixed rows (header, status,
 * toolbar) and the stage's own list in its real geometry, with the pane (A) or the open cards (B). Used by the
 * boot skeleton and the step loader under lab `resultsview` a/b, so loaded content lands on the same boxes.
 */
export function ResultsSkeleton({ slug, hex, view }: { slug: string; hex: string; view: "a" | "b" }) {
  const { t } = useLingui()
  const shape = SHAPES[slug]
  if (!shape) return null
  const layout = view === "b" ? (shape.layoutB ?? shape.layout) : shape.layout
  const rows = layout === "rows" || layout === "pairs"
  const list = (open: boolean) => (
    <ResultList
      items={null}
      skeletonCount={shape.count}
      keyOf={() => ""}
      mode={rows ? "rows" : "grid"}
      grid={open ? openGrid(shape.cardGrid ?? shape.listGrid) : shape.listGrid}
      rowEm={open ? (shape.cardRowEm ?? shape.rowEm) : shape.rowEm}
      selectedKey={null}
      selectOnMove={false}
      onSelect={() => {}}
      renderItem={() => null}
      renderSkeleton={open && shape.card ? shape.card : shape.item}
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
    view === "b" ? (
      <div className={cn("grid h-full min-h-0 gap-3", shape.sideB && "min-[1700px]:grid-cols-[minmax(0,1fr)_clamp(380px,22cqw,520px)]")}>
        <div className="relative min-h-0 min-w-0">{list(true)}</div>
        {shape.sideB && (
          <aside aria-hidden className="hidden min-h-0 pb-24 min-[1700px]:block">
            <div className={cn("h-48 rounded-xl border bg-card", PULSE)} />
          </aside>
        )}
      </div>
    ) : (
      <div className="grid h-full min-h-0 gap-3" style={{ gridTemplateColumns: deskColumns(layout) }}>
        <div className="relative min-h-0 min-w-0">{list(false)}</div>
        <div className={cn("min-h-0 min-w-0 pb-24", (layout === "cards" || layout === "tiles") && "min-[1200px]:pb-3.5")}>
          <div aria-hidden className="flex size-full flex-col gap-3 rounded-xl border bg-card p-4">
            <span className={cn("h-3 w-28", BAR, PULSE)} />
            <span className={cn("h-9 w-full rounded-lg bg-muted", PULSE)} />
            <span className={cn("h-20 w-full rounded-lg bg-muted", PULSE)} />
          </div>
        </div>
      </div>
    )
  return (
    <div role="status" aria-busy className="size-full">
      <span className="sr-only">{t`Loading…`}</span>
      <ResultsFrame hex={hex} header={header} status={status} toolbar={toolbar}>
        {body}
      </ResultsFrame>
    </div>
  )
}
