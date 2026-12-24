import { memo, useEffect, useRef, type MouseEventHandler, type ReactNode } from "react"
import { PanelLeftClose, PanelLeftOpen } from "lucide-react"
import { useLingui } from "@lingui/react/macro"
import { PageThumb } from "@/components/app/screens/pipeline/canvas/PageThumb"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { PlainPage } from "../pagebypage/PageThumb"
import { Mark, SELECTED, type PageMark } from "./marks"
import { showNearest } from "@/components/app/screens/pipeline/shared/showNearest"

export interface WordListPage {
  key: string
  /** The book page; null for the texts that are on no page. */
  page: PipelinePage | null
  title: string
  /** "3 texts": shown when the page needs nothing. */
  sub: string
  /** The folded list's label ("6"). */
  short: string
  marks: readonly PageMark[]
}

interface PageWordListProps {
  label: string
  /** null while loading. */
  pages: readonly WordListPage[] | null
  active: string | null
  onGo: (key: string) => void
  /** "11 pages · 38 texts". */
  summary: ReactNode
  ariaLabel: string
  folded: boolean
  onFold: (folded: boolean) => void
}

/** The width of a page's small picture, twice over for sharp screens. */
const SHOT_WIDTH = 160

/**
 * The pages of a results step, each with what it needs in words under its name. Folded, it keeps the small pictures and
 * the page numbers, and the words become an icon and a number.
 */
export const PageWordList = memo(function PageWordList({ label, pages, active, onGo, summary, ariaLabel, folded, onFold }: PageWordListProps) {
  const { t } = useLingui()
  const listRef = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (active) showNearest(listRef.current?.querySelector(`[data-list-key="${CSS.escape(active)}"]`))
  }, [active, folded])
  const foldLabel = folded ? t`Show the page list` : t`Fold the page list`
  return (
    <nav aria-label={ariaLabel} data-folded={folded ? "" : undefined} className="-ml-2 flex h-full min-h-0 flex-col">
      <TooltipProvider delayDuration={500}>
        <div className={cn("flex h-9 shrink-0 items-center", folded ? "justify-center" : "justify-between gap-2 pr-1 pl-2")}>
          {!folded && <span className="min-w-0 truncate text-[13px] text-muted-foreground tabular-nums">{summary}</span>}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={foldLabel}
                aria-expanded={!folded}
                onClick={() => onFold(!folded)}
                className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {folded ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={6}>
              {foldLabel}
            </TooltipContent>
          </Tooltip>
        </div>
        <ul ref={listRef} className="min-h-0 flex-1 scroll-pb-[calc(var(--dock-room)+8px)] overflow-y-auto overscroll-contain pb-[var(--dock-room)] [scrollbar-width:thin]">
          {pages === null
            ? Array.from({ length: 9 }, (_, index) => <RowSkeleton key={index} folded={folded} />)
            : pages.map((page) => (
                <li key={page.key} data-list-key={page.key}>
                  {folded ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <FoldedRow label={label} page={page} on={page.key === active} onGo={onGo} />
                      </TooltipTrigger>
                      <TooltipContent side="right" sideOffset={6}>
                        {[page.title, ...(page.marks.length > 0 ? page.marks.map((mark) => mark.words) : [page.sub])].join(" · ")}
                      </TooltipContent>
                    </Tooltip>
                  ) : (
                    <Row label={label} page={page} on={page.key === active} onGo={onGo} />
                  )}
                </li>
              ))}
        </ul>
      </TooltipProvider>
    </nav>
  )
})

interface RowProps {
  label: string
  page: WordListPage
  on: boolean
  onGo: (key: string) => void
  /** Radix's `TooltipTrigger` hands its own click down through the props. */
  onClick?: MouseEventHandler<HTMLButtonElement>
}

 
const ROW = "w-full rounded-[10px] text-left transition-colors duration-150 motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
 

const Row = memo(function Row({ label, page, on, onGo }: RowProps) {
  return (
    <button type="button" aria-current={on ? "true" : undefined} onClick={() => onGo(page.key)} className={cn(ROW, "flex min-h-[59px] items-center gap-2.5 px-1.5 py-1", on ? SELECTED : "hover:bg-muted")}>
      <Thumb label={label} page={page.page} className="h-[50px] w-[68px]" />
      <span className="flex min-w-0 flex-1 flex-col text-[13px] leading-[19px]">
        <span className="truncate text-[14px] font-semibold text-foreground">{page.title}</span>
        {page.marks.length === 0 ? (
          <span className="truncate text-muted-foreground tabular-nums">{page.sub}</span>
        ) : (
          page.marks.map((mark) => (
            <Mark key={mark.kind} kind={mark.kind}>
              {mark.words}
            </Mark>
          ))
        )}
      </span>
    </button>
  )
})

const FoldedRow = memo(function FoldedRow({ label, page, on, onGo, onClick, ...rest }: RowProps) {
  const words = page.marks.length > 0 ? page.marks.map((mark) => mark.words) : [page.sub]
  return (
    <button
      {...rest}
      type="button"
      aria-current={on ? "true" : undefined}
      aria-label={[page.title, ...words].join(", ")}
      onClick={(event) => {
        onClick?.(event)
        onGo(page.key)
      }}
      className={cn(ROW, "flex flex-col items-center gap-1 px-1 pt-1.5 pb-1", on ? SELECTED : "hover:bg-muted")}
    >
      <Thumb label={label} page={page.page} className="h-[38px] w-[52px]" />
      <span className="flex max-w-full flex-wrap items-center justify-center gap-x-1.5 text-[12.5px] leading-[18px]">
        <span className="font-semibold text-foreground tabular-nums">{page.short}</span>
        {page.marks.map((mark) => (
          <Mark key={mark.kind} kind={mark.kind} className="gap-0.5">
            {mark.count}
          </Mark>
        ))}
      </span>
    </button>
  )
})

/** The page as Storyboard built it; its PDF page before that. */
function Thumb({ label, page, className }: { label: string; page: PipelinePage | null; className: string }) {
  if (!page)
    return (
      <span className={cn("flex shrink-0 items-center justify-center rounded-[5px] border bg-muted/50 [--pt-h:34px]", className)}>
        <PlainPage />
      </span>
    )
  const section = page.sections.find((candidate) => !candidate.isPruned)
  return (
    <PageThumb
      label={label}
      pageId={page.pageId}
      sectionIndex={page.hasRendering && section ? section.sectionIndex : null}
      cacheKey={page.renderingVersion}
      viewport="desktop"
      shotWidth={SHOT_WIDTH}
      className={className}
    />
  )
}

function RowSkeleton({ folded }: { folded: boolean }) {
  if (folded)
    return (
      <li aria-hidden className="flex h-[69px] flex-col items-center gap-1.5 pt-1.5">
        <span className="h-[38px] w-[52px] rounded-[5px] bg-muted" />
        <span className="h-2 w-4 rounded bg-muted" />
      </li>
    )
  return (
    <li aria-hidden className="flex h-[59px] items-center gap-2.5 px-1.5">
      <span className="h-[50px] w-[68px] rounded-[5px] bg-muted" />
      <span className="flex flex-col gap-2">
        <span className="h-2.5 w-14 rounded bg-muted-foreground/15" />
        <span className="h-2 w-12 rounded bg-muted" />
      </span>
    </li>
  )
}
