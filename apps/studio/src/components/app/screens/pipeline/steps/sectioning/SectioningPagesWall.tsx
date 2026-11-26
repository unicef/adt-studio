import { memo, type ReactNode } from "react"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { Layers, Sparkles, type LucideIcon } from "lucide-react"
import { PageThumb } from "@/components/app/screens/pipeline/canvas/PageThumb"
import { usePageAspect } from "@/components/app/screens/pipeline/shared/usePageAspect"
import { tint } from "@/components/app/screens/pipeline/shared/tint"
import { cn } from "@/lib/utils"
import { CANVAS_GAP, useCanvasFit } from "../landing/book-canvas/useCanvasFit"
import { canvasColumns, wallCell, type WallCell } from "../landing/book-canvas/wallLayout"

export type SectioningWallMode = "dynamic" | "page"

export interface WallPage {
  pageId: string
  pageNumber: number
  pageWidth?: number | null
  pageHeight?: number | null
}

const SHEET = "relative overflow-hidden rounded-lg bg-card shadow-[0_8px_24px_-14px_rgba(15,23,42,0.4)] ring-1 ring-black/5 dark:ring-white/10"

function ModeBadge({ mode, hex }: { mode: SectioningWallMode; hex: string }) {
  const { t } = useLingui()
  return (
    <WallBadge key={mode} icon={mode === "page" ? Layers : Sparkles} hex={hex}>
      {mode === "page" ? t`1 section` : t`AI decides`}
    </WallBadge>
  )
}

function CellFrame({ cell, children }: { cell: WallCell; children: ReactNode }) {
  if (cell.span === 2)
    return (
      <div className="relative">
        <div style={{ width: `calc(50% - ${CANVAS_GAP / 2}px)`, aspectRatio: cell.ratio }} />
        <div className={cn(SHEET, "absolute inset-0")}>{children}</div>
      </div>
    )
  if (cell.half)
    return (
      <div className="grid grid-cols-2">
        <div className={cn(SHEET, cell.half === "end" && "col-start-2")} style={{ aspectRatio: cell.ratio }}>
          {children}
        </div>
      </div>
    )
  return (
    <div className={SHEET} style={{ aspectRatio: cell.ratio }}>
      {children}
    </div>
  )
}

const WallSheet = memo(function WallSheet({
  bookLabel,
  page,
  cell,
  outlined,
  dimmed,
  hex,
  badge,
}: {
  bookLabel: string
  page: WallPage
  cell: WallCell
  outlined: boolean
  dimmed?: boolean
  hex: string
  badge: ReactNode
}) {
  return (
    <CellFrame cell={cell}>
      <PageThumb
        label={bookLabel}
        pageId={page.pageId}
        sectionIndex={null}
        fit={cell.fit}
        className={cn("absolute inset-0 size-full rounded-none border-0 transition-[opacity,filter] duration-300", dimmed && "opacity-40 grayscale")}
      />
      <div
        className="pointer-events-none absolute inset-0 rounded-lg transition-[box-shadow,background-color] duration-300 ease-out motion-reduce:transition-none"
        style={
          outlined
            ? { boxShadow: `inset 0 0 0 2px ${hex}`, backgroundColor: tint(hex, 0.06) }
            : { boxShadow: `inset 0 0 0 0 ${hex}`, backgroundColor: "transparent" }
        }
      />
      {badge}
      <span className="absolute bottom-1.5 left-1.5 rounded-md bg-zinc-900/60 px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-white backdrop-blur-sm">
        {page.pageNumber}
      </span>
    </CellFrame>
  )
})

export function WallBadge({ icon: Icon, hex, children }: { icon: LucideIcon; hex: string; children: ReactNode }) {
  return (
    <span className="absolute top-1.5 right-1.5 flex items-center gap-1 rounded-full bg-card/95 px-1.5 py-0.5 text-[10.5px] font-semibold text-foreground shadow-sm ring-1 ring-black/5 backdrop-blur-sm animate-in fade-in zoom-in-95 duration-300 motion-reduce:animate-none dark:ring-white/10">
      <Icon className="size-3" strokeWidth={2.4} style={{ color: hex }} />
      {children}
    </span>
  )
}

export function PagesWall<P extends WallPage>({
  bookLabel,
  pages,
  hex,
  outlined = false,
  isDimmed,
  renderBadge,
  summary,
  note,
  noteKey,
}: {
  bookLabel: string
  pages: readonly P[]
  hex: string
  outlined?: boolean
  isDimmed?: (page: P) => boolean
  renderBadge: (page: P) => ReactNode
  summary: ReactNode
  note: ReactNode
  noteKey?: string
}) {
  const { ref, cols } = useCanvasFit<HTMLDivElement>()
  const aspect = usePageAspect(bookLabel, pages)
  const columns = canvasColumns(cols, aspect.ratio)

  return (
    <div aria-hidden className="absolute inset-0 overflow-hidden bg-muted/40">
      <div ref={ref} className="absolute inset-y-0 right-0 left-(--landing-aside)">
        <div className="size-full overflow-y-auto overscroll-contain px-8 pt-8 pb-40 [scrollbar-width:thin]!">
          <div
            className="grid items-start animate-in fade-in duration-300 motion-reduce:animate-none"
            style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: CANVAS_GAP }}
          >
            {pages.map((page, index) => {
              const cell = wallCell({ pageRatio: aspect.ratioOf(page), wallRatio: aspect.ratio, first: index === 0 && pages.length > 1, columns })
              return (
                <div
                  key={page.pageId}
                  data-page={page.pageId}
                  className="animate-in fade-in zoom-in-95 fill-mode-both duration-500 motion-reduce:animate-none"
                  style={{ animationDelay: `${Math.min(index, 16) * 30}ms`, gridColumn: cell.span === 2 ? "span 2" : undefined }}
                >
                  <WallSheet
                    bookLabel={bookLabel}
                    page={page}
                    cell={cell}
                    outlined={outlined}
                    dimmed={isDimmed?.(page)}
                    hex={hex}
                    badge={renderBadge(page)}
                  />
                </div>
              )
            })}
          </div>
        </div>
      </div>
      <p className="pointer-events-none absolute right-8 bottom-24 flex max-w-[min(560px,calc(58%-4rem))] items-center gap-2 rounded-full bg-card/90 px-3 py-1.5 text-[12px] text-muted-foreground shadow-sm ring-1 ring-black/5 backdrop-blur dark:ring-white/10">
        <span className="shrink-0 font-semibold text-foreground tabular-nums">{summary}</span>
        <span key={noteKey} className="truncate animate-in fade-in duration-300 motion-reduce:animate-none">
          {note}
        </span>
      </p>
    </div>
  )
}

export function SectioningPagesWall({
  bookLabel,
  pages,
  mode,
  hex,
}: {
  bookLabel: string
  pages: readonly WallPage[]
  mode: SectioningWallMode
  hex: string
}) {
  const { t } = useLingui()
  return (
    <PagesWall
      bookLabel={bookLabel}
      pages={pages}
      hex={hex}
      outlined={mode === "page"}
      renderBadge={() => <ModeBadge mode={mode} hex={hex} />}
      summary={t`${plural(pages.length, { one: "# extracted page", other: "# extracted pages" })}`}
      note={mode === "page" ? t`Each page becomes one section.` : t`AI keeps each page whole unless it finds separate activities.`}
      noteKey={mode}
    />
  )
}
