import { Fragment } from "react"
import { useLingui } from "@lingui/react/macro"
import { BookOpen, FileText, Shapes } from "lucide-react"
import { cn } from "@/lib/utils"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { SkeletonBar } from "@/components/app/screens/pipeline/steps/shared/page-inspector/loading/SkeletonBar"
import type { PageSize } from "../../shared/page-inspector/types"
import { PAGE_CARD, pageColumnStyle } from "../../shared/page-view/layout"
import { Block, LoadingNote, SkeletonCheckBar } from "../../shared/page-view/skeleton"
import type { Width } from "../../shared/page-view/width"
import { PageCanvas, PART_PAGE_ZOOM } from "./parts/PageCanvas"
import { A_GRID } from "./a/PartsList"
import { B_GRID } from "./b/OnThePage"
import { C_GRID } from "./c/BookPreview"
import { neighbours as neighbourEntries, pickTake, sheetSize, stripFit, useStripBox } from "./c/BookStrip"

export interface PartsSkeletonProps {
  variant: "a" | "b" | "c"
  width: Width
  summary: PipelinePage
  /** The page list (C's strip draws its neighbours from it). */
  pages: readonly PipelinePage[]
  pageSrc: string | null
  lowSrc: string | null
  size: PageSize | null
  /** null until the checks know; true draws the decision card skeleton. */
  expectCheck: boolean | null
}

/** The decision card while the page loads (only on a page that needs a look): head, card, reason, two buttons. */
function DecisionSkeleton({ stack = false }: { stack?: boolean }) {
  return (
    <div className="flex shrink-0 flex-col gap-2">
      <span className="flex h-7 items-center justify-between">
        <SkeletonBar className="h-2.5 w-32" />
        <SkeletonBar className="h-2.5 w-16" />
      </span>
      <div className="flex flex-col gap-2.5 rounded-xl border-[1.5px] p-3">
        <span className="flex h-[22px] items-center gap-2">
          <SkeletonBar className="h-5 w-5 rounded-[5px]" />
          <SkeletonBar className="h-3 w-44" />
        </span>
        <span className="flex h-9 flex-col justify-center gap-1.5">
          <SkeletonBar className="h-2.5 w-full" />
          <SkeletonBar className="h-2.5 w-3/4" />
        </span>
        <span className={cn("flex gap-2", stack && "flex-col")}>
          <Block className={stack ? "h-8 w-full" : "h-8 flex-1"} />
          <Block className={stack ? "h-8 w-full" : "h-8 flex-1"} />
          {!stack && <Block className="h-8 w-8" />}
        </span>
      </div>
    </div>
  )
}

/** A part card while loading, in the card's own box (rows 28 + 18 px, then blocks or the 30 px line). */
function CardSkeleton({ open }: { open: boolean }) {
  return (
    <div className="flex shrink-0 flex-col gap-1 rounded-[10px] border px-2.5 py-2">
      <span className="flex h-7 items-center gap-1.5">
        <SkeletonBar className="h-5 w-5 rounded-[5px]" />
        <SkeletonBar className="h-7 w-32 rounded-lg" />
        <span className="flex-1" />
        <SkeletonBar className="h-6 w-24 rounded-full" />
        <SkeletonBar className="h-7 w-7 rounded-md" />
      </span>
      <span className="flex h-[18px] items-center justify-between">
        <SkeletonBar className="h-2.5 w-36" />
        <SkeletonBar className="h-2.5 w-24" />
      </span>
      {open ? (
        <span className="mt-1 flex flex-col border-t pt-1">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <span key={index} className="flex h-[26px] items-center gap-2 px-1">
              <SkeletonBar className="h-3.5 w-3.5 rounded-[3px]" />
              <SkeletonBar className="h-2.5 w-14" />
              <SkeletonBar className={cn("h-2.5", index % 2 ? "w-2/5" : "w-1/2")} />
            </span>
          ))}
        </span>
      ) : (
        <span className="flex h-[30px] items-center gap-2 px-1">
          <SkeletonBar className="h-2.5 w-16" />
          <SkeletonBar className="h-2.5 w-1/2" />
        </span>
      )}
    </div>
  )
}

function PartsHeadSkeleton({ count }: { count: number }) {
  const { t } = useLingui()
  return (
    <header className="flex h-7 shrink-0 items-center gap-2">
      <Shapes className="size-4 text-muted-foreground" aria-hidden />
      <h2 className="shrink-0 text-[13.5px] font-semibold">{t`Parts · ${count}`}</h2>
      <SkeletonBar className="ml-auto h-6 w-10 rounded-md" />
    </header>
  )
}

function PageSkeletonCard({ props, className }: { props: PartsSkeletonProps; className?: string }) {
  return (
    <div className={cn(PAGE_CARD, className)}>
      <div className="absolute inset-0 px-5 pt-5 pb-8 max-[1179px]:px-3.5 max-[1179px]:pt-3.5">
        <PageCanvas pageId={props.summary.pageId} src={props.pageSrc} lowSrc={props.lowSrc} size={props.size} pageNumber={props.summary.pageNumber} />
      </div>
      <span className="absolute bottom-3.5 left-3.5 flex items-center gap-3">
        <SkeletonBar className="h-2 w-20" />
        <SkeletonBar className="h-2 w-16" />
      </span>
    </div>
  )
}

/**
 * The page view while the page detail loads (design §4–§6 "Skeleton"): the same grid as the variant, the page
 * thumbnail at once, the part count and the decision card from the page list, grey bars for the rest.
 */
export function PartsSkeleton(props: PartsSkeletonProps) {
  const { t } = useLingui()
  const count = props.summary.sectionCount
  const check = props.expectCheck === true
  if (props.variant === "a")
    return (
      <div data-skeleton="parts" aria-busy className={A_GRID} style={pageColumnStyle(props.size?.w, PART_PAGE_ZOOM)}>
        <LoadingNote />
        <PageSkeletonCard props={props} />
        <aside className={cn(PAGE_CARD, "flex flex-col")}>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-4 py-3 max-[1179px]:px-3.5">
            <PartsHeadSkeleton count={count} />
            {check && <DecisionSkeleton />}
            <div className="flex shrink-0 flex-col gap-2">
              <span className="flex h-6 items-center">
                <SkeletonBar className="h-2.5 w-36" />
              </span>
              {Array.from({ length: Math.min(count, 8) }, (_, index) => (
                <Fragment key={index}>
                  {index > 0 && <span className="h-[22px] shrink-0" />}
                  <CardSkeleton open={count === 1} />
                </Fragment>
              ))}
            </div>
          </div>
          <SkeletonCheckBar />
        </aside>
      </div>
    )
  if (props.variant === "b")
    return (
      <div aria-busy className={B_GRID}>
        <LoadingNote />
        <PageSkeletonCard props={props} />
        <aside className={cn(PAGE_CARD, "flex flex-col")}>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-3.5 py-3">
            <PartsHeadSkeleton count={count} />
            {check && <DecisionSkeleton stack />}
            <span className="flex h-6 items-center">
              <SkeletonBar className="h-2.5 w-24" />
            </span>
            {Array.from({ length: Math.min(count, 8) }, (_, index) => (
              <span key={index} className="flex h-11 shrink-0 items-center gap-2 rounded-lg border px-2">
                <SkeletonBar className="h-5 w-5 rounded-[5px]" />
                <span className="flex flex-1 flex-col gap-1.5">
                  <SkeletonBar className="h-2.5 w-3/5" />
                  <SkeletonBar className="h-2 w-4/5" />
                </span>
              </span>
            ))}
          </div>
        </aside>
        <div className={cn(PAGE_CARD, "col-span-2")}>
          <SkeletonCheckBar className="border-t-0" />
        </div>
      </div>
    )
  return (
    <div aria-busy className={C_GRID}>
      <LoadingNote />
      <section className={cn(PAGE_CARD, "flex flex-col gap-3 px-4 py-3 max-[1179px]:px-3.5")}>
        <header className="flex h-7 shrink-0 items-center gap-2">
          <FileText className="size-4 text-muted-foreground" aria-hidden />
          <h2 className="text-[13.5px] font-semibold">{t`From the PDF`}</h2>
          <SkeletonBar className="ml-auto h-6 w-10 rounded-md" />
        </header>
        <div className="relative min-h-[120px] flex-1">
          <PageCanvas pageId={props.summary.pageId} src={props.pageSrc} lowSrc={props.lowSrc} size={props.size} pageNumber={props.summary.pageNumber} />
        </div>
        {[0, 1, 2].map((index) => (
          <span key={index} className="flex h-5 shrink-0 items-center gap-2">
            <SkeletonBar className="h-3.5 w-3.5 rounded-[3px]" />
            <SkeletonBar className={cn("h-2.5", index === 2 ? "w-3/5" : "w-2/5")} />
          </span>
        ))}
        <Block className="h-[92px] shrink-0 rounded-[10px]" />
      </section>
      <section className={cn(PAGE_CARD, "flex flex-col gap-3 px-4 py-3")}>
        <header className="flex h-7 shrink-0 items-center gap-2">
          <BookOpen className="size-4 text-muted-foreground" aria-hidden />
          <h2 className="text-[13.5px] font-semibold">{t`In the book`}</h2>
        </header>
        <SkeletonStrip compact={props.width === "compact"} summary={props.summary} pages={props.pages} maxTake={props.width === "huge" || props.width === "wide" ? 2 : 1} />
        {check && (
          <span className="flex shrink-0 flex-col gap-2">
            <span className="flex h-7 items-center">
              <SkeletonBar className="h-2.5 w-64" />
            </span>
            <span className="grid grid-cols-3 gap-2.5">
              {[0, 1, 2].map((index) => (
                <Block key={index} className={props.width === "compact" ? "h-[60px]" : "h-[92px]"} />
              ))}
            </span>
          </span>
        )}
        {/* The control row, as the page has it (at 1024 an open question's tiles take its place). */}
        {!(check && props.width === "compact") && <Block className="h-9 shrink-0" />}
      </section>
      <div className={cn(PAGE_CARD, "col-span-2")}>
        <SkeletonCheckBar className="border-t-0" />
      </div>
    </div>
  )
}

/**
 * The book strip while loading, at the strip's own sizes and places (SF18): the neighbours from the page list, one
 * sheet per part of this page, a dashed ghost where a part is left out; captions as bars.
 */
function SkeletonStrip({ compact, summary, pages, maxTake }: { compact: boolean; summary: PipelinePage; pages: readonly PipelinePage[]; maxTake: number }) {
  const { strip, box } = useStripBox()
  const ownParts = summary.sections.length > 0 ? summary.sections : [{ isPruned: false }]
  const all = neighbourEntries(pages, summary.pageId, maxTake)
  const take = pickTake(box, compact, ownParts.length, { before: all.before.length, after: all.after.length }, maxTake)
  const before = Math.min(take, all.before.length)
  const after = Math.min(take, all.after.length)
  const { ownHeight, neighbourHeight } = stripFit(box, compact, ownParts.length, before + after)
  const sheet = (height: number, key: string, kind: "faded" | "own" | "ghost") => (
    <span key={key} className={cn("flex shrink-0 flex-col items-center gap-1.5", kind === "faded" && "opacity-60")}>
      <span className="block shrink-0" style={sheetSize(height)}>
        {kind === "ghost" ? <span className="block size-full rounded-md border-2 border-dashed border-zinc-300 dark:border-zinc-700" /> : <Block className="size-full rounded-md" />}
      </span>
      <span className="flex h-8 items-start justify-center" style={{ width: sheetSize(height).width }}>
        <SkeletonBar className="mt-1 h-2.5 w-20 max-w-full" />
      </span>
    </span>
  )
  return (
    <div ref={strip} className="flex min-h-0 flex-1 items-center justify-center gap-4 overflow-hidden">
      {Array.from({ length: before }, (_, index) => sheet(neighbourHeight, `b${index}`, "faded"))}
      <span className="flex shrink-0 items-center gap-3">{ownParts.map((part, index) => sheet(ownHeight, `o${index}`, part.isPruned ? "ghost" : "own"))}</span>
      {Array.from({ length: after }, (_, index) => sheet(neighbourHeight, `a${index}`, "faded"))}
    </div>
  )
}
