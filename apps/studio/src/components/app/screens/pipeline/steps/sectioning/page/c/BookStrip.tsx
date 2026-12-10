import { useEffect, useRef, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { EyeOff } from "lucide-react"
import { useSectionScreenshot } from "@/hooks/use-pages"
import { cn } from "@/lib/utils"
import { FOCUS_RING_CLASSES } from "@/components/ui/segmented-control"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { extractedImageUrl } from "../../../extract/useExtractImages"
import type { Part } from "../usePartsPage"
import { usePartWords } from "../partWords"
import { useIsNew } from "../useNewIds"

/** One book page made from another PDF page (a neighbour): where it is and what it says. */
export interface BookEntry {
  pageId: string
  sectionIndex: number
  text: string
  hasRendering: boolean
  renderingVersion: number | null
}

/** The parts in the book on the pages before and after this one, nearest first (design §6 strip). */
export function neighbours(pages: readonly PipelinePage[], pageId: string, take: number): { before: BookEntry[]; after: BookEntry[] } {
  const at = pages.findIndex((page) => page.pageId === pageId)
  const entries = (page: PipelinePage) =>
    page.sections
      .filter((section) => !section.isPruned)
      .map((section) => ({ pageId: page.pageId, sectionIndex: section.sectionIndex, text: section.textPreview, hasRendering: page.hasRendering, renderingVersion: page.renderingVersion }))
  const before = pages.slice(0, Math.max(0, at)).flatMap(entries).slice(-take).reverse()
  const after = pages.slice(at + 1).flatMap(entries).slice(0, take)
  return { before, after }
}

/** The kind's layout with the part's real words and picture, while the Storyboard has no picture of it yet. */
function Sketch({ label, text, picture, compact }: { label: string; text: string; picture: string | null; compact: boolean }) {
  const { t } = useLingui()
  return (
    <span className="flex size-full flex-col gap-1.5 overflow-hidden bg-white p-[7%] text-left text-zinc-800">
      <span className="line-clamp-2 text-[10px] leading-3 font-bold">{text || "—"}</span>
      {picture && (
        <span className="grid min-h-0 flex-1 place-items-center overflow-hidden rounded-[3px] bg-zinc-100">
          <img src={extractedImageUrl(label, picture)} alt="" loading="lazy" className="max-h-full max-w-full object-contain" />
        </span>
      )}
      {[0, 1, 2, 3].slice(0, picture ? 2 : 4).map((index) => (
        <span key={index} aria-hidden className={cn("h-1 shrink-0 rounded-full bg-zinc-200", index % 2 ? "w-3/4" : "w-full")} />
      ))}
      {!compact && <span className="mt-auto truncate text-[8.5px] font-semibold tracking-wide text-zinc-500 uppercase">{t`Sketch · run Storyboard to see the real page`}</span>}
    </span>
  )
}

/** The strip's box, measured (so the skeleton and the strip draw the same sizes). */
export function useStripBox() {
  const strip = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const node = strip.current
    if (!node) return
    const observer = new ResizeObserver(([entry]) => setBox({ width: Math.round(entry.contentRect.width), height: Math.round(entry.contentRect.height) }))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return { strip, box }
}

/**
 * The strip's sheet heights (design §6): this page's sheets 86 % of the strip, neighbours 62 % (46 % at 1024), less
 * the 38 px caption, at most 900 px. When the sheets at those heights are wider than the strip, all of them shrink
 * together, so no sheet or caption is ever cut (SF11).
 */
export function stripFit(box: { width: number; height: number }, compact: boolean, own: number, neighbourCount: number) {
  const caption = 38
  // The caps only bind on a 4K window (3840): there the sheets grow with the card instead of floating in it (SF17).
  const ownHeight = Math.max(0, Math.min(1400, Math.round(box.height * 0.86) - caption))
  const neighbourHeight = Math.max(0, Math.min(1000, Math.round(box.height * (compact ? 0.46 : 0.62)) - caption))
  const gaps = 16 * neighbourCount + 12 * Math.max(0, own - 1)
  const wanted = (neighbourCount * neighbourHeight + own * ownHeight) * 0.75
  const fit = wanted > 0 ? Math.min(1, Math.max(0, box.width - gaps) / wanted) : 1
  return { ownHeight: Math.floor(ownHeight * fit), neighbourHeight: Math.floor(neighbourHeight * fit), fit }
}

/**
 * How many book pages to show on each side (design §6: more of the book on wide screens, not larger blanks): the most
 * neighbours, up to `maxTake` a side, that still leave the sheets at least 85 % of their height (SF17).
 */
export function pickTake(box: { width: number; height: number }, compact: boolean, own: number, available: { before: number; after: number }, maxTake: number) {
  for (let take = maxTake; take > 1; take--) {
    const count = Math.min(take, available.before) + Math.min(take, available.after)
    if (stripFit(box, compact, own, count).fit >= 0.85) return take
  }
  return 1
}

/** A sheet is 3 : 4, sized in pixels from the strip's height (aspect-ratio alone gives flex items no width). */
export const sheetSize = (height: number) => ({ height, width: Math.round((height * 3) / 4) })

function SheetFrame({ children, faded, active, onClick, caption, sub, testId, height }: { children: React.ReactNode; faded?: boolean; active?: boolean; onClick?: () => void; caption: string; sub?: string | null; testId?: string; height: number }) {
  return (
    <span className={cn("flex shrink-0 flex-col items-center gap-1.5", faded && "opacity-60")} data-sheet={testId}>
      <button
        type="button"
        onClick={onClick}
        disabled={!onClick}
        style={sheetSize(height)}
        aria-label={sub ? `${caption}, ${sub}` : caption}
        className={cn(
          FOCUS_RING_CLASSES,
          "relative shrink-0 overflow-hidden rounded-md border bg-white shadow-[0_1px_3px_rgba(15,23,42,0.14)] transition-[box-shadow] duration-150 ease-out disabled:cursor-default motion-reduce:transition-none",
          active && "shadow-[0_0_0_3px_color-mix(in_srgb,var(--chrome-hex)_45%,transparent)]",
        )}
      >
        {children}
      </button>
      <span className="flex h-8 shrink-0 flex-col items-center leading-4" style={{ maxWidth: sheetSize(height).width }}>
        <b className="truncate text-[11.5px] font-semibold">{caption}</b>
        {sub && <small className="truncate text-[10.5px] text-muted-foreground">{sub}</small>}
      </span>
    </span>
  )
}

/** A book page: the Storyboard's own picture of it when there is one, else a sketch. */
export function BookSheet({
  label,
  pageId,
  sectionIndex,
  hasRendering,
  cacheKey,
  text,
  picture,
  compact,
  ...frame
}: {
  label: string
  pageId: string
  sectionIndex: number
  hasRendering: boolean
  cacheKey: number | null
  text: string
  picture: string | null
  compact: boolean
  faded?: boolean
  active?: boolean
  onClick?: () => void
  caption: string
  sub?: string | null
  testId?: string
  height: number
}) {
  const shot = useSectionScreenshot(label, pageId, sectionIndex, { viewport: "mobile", cacheKey, enabled: hasRendering })
  return (
    <SheetFrame {...frame}>
      {shot.data ? (
        <img src={shot.data.src} alt="" className="size-full object-cover object-top motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200" />
      ) : hasRendering && shot.isPending ? (
        <span aria-hidden className="block size-full animate-pulse bg-muted motion-reduce:animate-none" />
      ) : (
        <Sketch label={label} text={text} picture={picture} compact={compact} />
      )}
    </SheetFrame>
  )
}

/** A left-out part: a dashed ghost where a book page would be. */
function GhostSheet({ part, pageName, pageInText, pruned, active, onClick, compact, height }: { part: Part; pageName: string; pageInText: string; pruned: boolean; active: boolean; onClick: () => void; compact: boolean; height: number }) {
  const { t } = useLingui()
  const words = usePartWords()
  const kind = words.kind(part.section.sectionType)
  return (
    <span className="flex shrink-0 flex-col items-center gap-1.5" data-sheet="ghost">
      <button
        type="button"
        onClick={onClick}
        style={sheetSize(height)}
        aria-label={t`${pageName}, ${kind}: not in the book`}
        className={cn(
          FOCUS_RING_CLASSES,
          "grid shrink-0 place-items-center overflow-hidden rounded-md border-2 border-dashed border-zinc-400 bg-muted/30 p-[8%] text-center transition-[box-shadow] duration-150 dark:border-zinc-600",
          active && "shadow-[0_0_0_3px_color-mix(in_srgb,var(--chrome-hex)_35%,transparent)]",
        )}
      >
        <span className="flex flex-col items-center gap-2 text-muted-foreground">
          <EyeOff className="size-5" aria-hidden />
          {!compact && height >= 200 && (
            <span className={cn("line-clamp-8", height >= 600 ? "max-w-[34ch] text-[15px] leading-[21px]" : "text-[11px] leading-[15px]")}>
              {pruned ? t`The reader never sees ${pageInText}. They were read as ${kind}, a kind that is left out of the book.` : t`The reader never sees this part of ${pageInText}. It was read as ${kind} and left out.`}
            </span>
          )}
        </span>
      </button>
      <span className="flex h-8 shrink-0 flex-col items-center leading-4" style={{ maxWidth: sheetSize(height).width }}>
        <b className="truncate text-[11.5px] font-semibold text-muted-foreground">{words.notInBook}</b>
        <small className="truncate text-[10.5px] text-muted-foreground">{kind}</small>
      </span>
    </span>
  )
}

/**
 * The strip (design §6): the book pages before (faded, smaller) → the pages made from this page (one sheet per part in
 * the book, a ghost for a left-out part) → the book pages after. More than three sheets from this page: the middle
 * scrolls sideways and the neighbours stay put.
 */
export function BookStrip({
  label,
  parts,
  pages,
  pageId,
  pageName,
  renderingVersion,
  hasRendering,
  prunedKinds,
  maxTake,
  focus,
  onFocus,
  compact,
}: {
  label: string
  parts: readonly Part[]
  pages: readonly PipelinePage[]
  pageId: string
  pageName: string
  renderingVersion: number | null
  hasRendering: boolean
  prunedKinds: ReadonlySet<string>
  /** Book pages a side at most (1 at 1024–1440, 2 from 1920); fewer when they would shrink the sheets. */
  maxTake: number
  focus: number | null
  onFocus: (index: number) => void
  compact: boolean
}) {
  const { t } = useLingui()
  const words = usePartWords()
  const { strip, box } = useStripBox()
  // Mid-sentence the page is "pages 4–5" (NF05).
  const thisPage = pages.find((page) => page.pageId === pageId)
  const pageInText = thisPage ? words.pageInText(thisPage) : pageName
  const own = Math.max(1, parts.length)
  const all = neighbours(pages, pageId, maxTake)
  const take = pickTake(box, compact, own, { before: all.before.length, after: all.after.length }, maxTake)
  const before = all.before.slice(0, take)
  const after = all.after.slice(0, take)
  const isNew = useIsNew(parts.map((part) => part.section.sectionId))
  const firstOwn = parts.find((part) => part.bookPage != null)?.bookPage ?? null
  const inBookCount = parts.filter((part) => part.bookPage != null).length
  // Book page numbers: before this page's first, counting down; after its last, counting up (design gap 6).
  const startBefore = firstOwn ?? (parts[0] ? (pages.slice(0, pages.findIndex((page) => page.pageId === pageId)).reduce((sum, page) => sum + page.sections.filter((section) => !section.isPruned).length, 0) + 1) : 1)
  const { ownHeight, neighbourHeight } = stripFit(box, compact, own, before.length + after.length)
  const neighbourSheet = (entry: BookEntry, number: number, key: string) => (
    <span key={key} className="flex shrink-0 items-center">
      <BookSheet height={neighbourHeight} label={label} pageId={entry.pageId} sectionIndex={entry.sectionIndex} hasRendering={entry.hasRendering} cacheKey={entry.renderingVersion} text={entry.text} picture={null} compact faded caption={t`Book page ${number}`} />
    </span>
  )
  return (
    <div ref={strip} className="flex min-h-0 flex-1 items-center justify-center gap-4 overflow-hidden" data-book-strip="">
      {[...before].reverse().map((entry, index) => neighbourSheet(entry, startBefore - before.length + index, `b-${entry.pageId}-${entry.sectionIndex}`))}
      <div className="flex shrink-0 items-center gap-3">
        {parts.map((part) =>
          part.bookPage == null ? (
            <GhostSheet key={part.section.sectionId} height={ownHeight} part={part} pageName={pageName} pageInText={pageInText} pruned={prunedKinds.has(part.section.sectionType)} active={focus === part.index} onClick={() => onFocus(part.index)} compact={compact} />
          ) : (
            <span key={part.section.sectionId} className={cn("flex shrink-0", isNew(part.section.sectionId) && "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-left-2 motion-safe:duration-200 motion-safe:ease-out")}>
              <BookSheet
                height={ownHeight}
                label={label}
                pageId={pageId}
                sectionIndex={part.index}
                hasRendering={hasRendering}
                cacheKey={renderingVersion}
                text={part.first}
                picture={part.pictureIds[0] ?? null}
                compact={compact}
                active={focus === part.index}
                onClick={() => onFocus(part.index)}
                caption={t`Book page ${part.bookPage}`}
                sub={compact ? null : t`from ${pageInText} · ${words.kind(part.section.sectionType)}`}
                testId={`own-${part.index}`}
              />
            </span>
          ),
        )}
      </div>
      {after.map((entry, index) => neighbourSheet(entry, startBefore + inBookCount + index, `a-${entry.pageId}-${entry.sectionIndex}`))}
    </div>
  )
}
