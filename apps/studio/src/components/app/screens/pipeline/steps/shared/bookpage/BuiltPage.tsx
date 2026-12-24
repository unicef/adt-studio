import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { CircleDashed, EyeOff } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { getPageThumbnailUrl } from "@/api/client"
import { BookPreviewFrame, type BookPreviewFrameHandle } from "@/components/pipeline/stages/storyboard/components/BookPreviewFrame"
import { framePainted } from "@/components/app/screens/pipeline/canvas/framePainted"
import { SectionSkeleton } from "@/components/app/screens/pipeline/canvas/PageSkeleton"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { pageQueryOptions, usePage } from "@/hooks/use-pages"
import { cn, prefersReducedMotion } from "@/lib/utils"
import { placesIn, textAt, type Box, type TextPlace, type WordPlace } from "./textFrames"

/** The page is laid out at a small desktop window's width, so its words stay readable in the column. */
const RENDER_WIDTH = 1024
/** Longest a section stays on its placeholder when its pictures or fonts don't arrive. */
const SHOW_ANYWAY_MS = 2500
/** The preview fits its text again once its fonts are in; the frames are measured again after that. */
const SETTLE_MS = 650

export type FrameTone = "selected" | "attention" | "plain"

/** The label on a picture's frame: its number among the page's pictures, and an eye when screen readers skip it. */
export interface FrameBadge {
  /** null when it is the page's only picture. */
  number: number | null
  decorative: boolean
}

/** A section that says its name on the page. In a step about whole sections it is also picked as a whole. */
export interface WholeSection {
  /** null: only its name shows, and the pictures or texts on it are what is picked. */
  id: string | null
  name: string
  /** It still needs something: the name has the dashed circle. */
  missing: boolean
}

export interface BuiltPageProps {
  label: string
  page: PipelinePage
  /** The ids that can be picked on the page. */
  ids: readonly string[]
  /** The ids with a frame. */
  tones: ReadonlyMap<string, FrameTone>
  badges?: ReadonlyMap<string, FrameBadge>
  selectedId: string | null
  /** By the section's place on the page: in place of the frames around its texts. */
  whole?: ReadonlyMap<number, WholeSection>
  /** The selected text's frame goes around this word of it. */
  word?: WordPlace | null
  onPick: (id: string) => void
  /** The pages the person can go to next: loaded ahead, so they show at once. */
  neighbours?: readonly string[]
}

/**
 * The page as Storyboard built it, in a scrolling column: a page with several parts stacks them. The selected text has
 * a thick frame in the step's colour, the others that need the person a thin amber one, and a click on a text picks it.
 * It reads the same section HTML as the Storyboard canvas (`BookPreviewFrame`), so it is the same page in the desktop
 * app, where the preview's own address is another origin and could not be read.
 */
export function BuiltPage({ label, page, ids, tones, badges, selectedId, whole, word, onPick, neighbours }: BuiltPageProps) {
  const { t } = useLingui()
  const scroller = useRef<HTMLDivElement>(null)
  const query = usePage(label, page.pageId)
  const client = useQueryClient()
  const nextPages = neighbours?.join("|") ?? ""
  useEffect(() => {
    for (const pageId of nextPages ? nextPages.split("|") : []) void client.prefetchQuery(pageQueryOptions(label, pageId))
  }, [client, label, nextPages])

  const sections = useMemo(() => {
    const leftOut = new Set(page.sections.filter((section) => section.isPruned).map((section) => section.sectionIndex))
    return (query.data?.rendering?.sections ?? []).filter((section) => !leftOut.has(section.sectionIndex) && !!section.html)
  }, [query.data, page.sections])

  // The selected text is brought into the column; the rest of the screen never moves.
  const reveal = useCallback((element: HTMLElement) => {
    const box = scroller.current
    if (!box) return
    const outer = box.getBoundingClientRect()
    const inner = element.getBoundingClientRect()
    const margin = 24
    if (inner.top >= outer.top + margin && inner.bottom <= outer.bottom - margin) return
    const middle = inner.top - outer.top - (outer.height - inner.height) / 2
    const top = inner.height > outer.height - 2 * margin ? inner.top - outer.top - margin : middle
    box.scrollTo({ top: box.scrollTop + top, behavior: prefersReducedMotion() ? "auto" : "smooth" })
  }, [])

  // Another page starts at its top.
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0
  }, [page.pageId])

  return (
    <div
      ref={scroller}
      data-built-page={page.pageId}
      // The arrow keys scroll it.
      role="region"
      aria-label={t`Page ${page.pageNumber} as it was built`}
      tabIndex={0}
      className="min-h-0 rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset shrink overflow-y-auto overscroll-contain px-2 pb-3 [scrollbar-width:thin]"
    >
      <div className="flex flex-col gap-3">
        {!page.hasRendering || (query.data && sections.length === 0) ? (
          <NotBuilt label={label} page={page} />
        ) : sections.length === 0 ? (
          <div data-skeleton="section" className={SHEET}>
            <SectionSkeleton className="min-h-80 rounded-none border-0" />
          </div>
        ) : (
          sections.map((section, index) => (
            // Kept by position, so the next page fills the same frame instead of loading a new one.
            <Section
              key={index}
              label={label}
              html={section.html}
              fontFamily={query.data?.reflowableFontFamily ?? undefined}
              pageKey={`${page.pageId}:${section.sectionIndex}`}
              name={{ page: page.pageNumber, part: index + 1 }}
              ids={ids}
              tones={tones}
              badges={badges}
              selectedId={selectedId}
              word={word}
              onPick={onPick}
              reveal={reveal}
              whole={whole?.get(section.sectionIndex)}
            />
          ))
        )}
      </div>
      {/* When the column is too short for the page, its box still ends in a line instead of looking torn off. */}
      <div aria-hidden className="sticky -bottom-3 -mt-px h-px bg-border" />
    </div>
  )
}

const SHEET = "overflow-hidden rounded-[4px] border bg-white shadow-[0_4px_14px_-6px_rgb(0_0_0/0.18)]"

function Section({
  label,
  html,
  fontFamily,
  pageKey,
  name,
  ids,
  tones,
  badges,
  selectedId,
  word,
  onPick,
  reveal,
  whole,
}: {
  label: string
  html: string
  /** The book's own reading font. */
  fontFamily?: string
  pageKey: string
  name: { page: number; part: number }
  ids: readonly string[]
  tones: ReadonlyMap<string, FrameTone>
  badges?: ReadonlyMap<string, FrameBadge>
  selectedId: string | null
  word?: WordPlace | null
  onPick: (id: string) => void
  reveal: (element: HTMLElement) => void
  whole?: WholeSection
}) {
  const { t } = useLingui()
  const frame = useRef<BookPreviewFrameHandle>(null)
  const box = useRef<HTMLDivElement>(null)
  // The page whose words and pictures are in: another page stays behind the placeholder until its own are.
  const [painted, setPainted] = useState<string | null>(null)
  const shown = painted === pageKey
  // The places belong to the page they were read from: another page's frames are never drawn over this one.
  const [layout, setLayout] = useState<{ of: string; scale: number; left: number; places: Map<string, TextPlace>; word: WordPlace | null } | null>(null)
  const [over, setOver] = useState(false)

  const measure = useCallback(() => {
    const doc = frame.current?.getDocument()
    const rect = frame.current?.getIframeRect()
    const width = doc?.defaultView?.innerWidth
    if (!doc || !rect || !width || !box.current) return
    setLayout({ of: pageKey, scale: rect.width / width, left: rect.left - box.current.getBoundingClientRect().left, places: placesIn(doc, ids, word), word: word ?? null })
  }, [ids, pageKey, word])

  const latest = useRef(measure)
  latest.current = measure
  const [content, setContent] = useState(0)
  const pageNow = useRef(pageKey)
  pageNow.current = pageKey
  const onContentReady = useCallback(() => {
    setContent((count) => count + 1)
    const of = pageNow.current
    const iframe = box.current?.querySelector("iframe")
    void (iframe ? framePainted(iframe, SHOW_ANYWAY_MS) : Promise.resolve()).then(() => {
      if (pageNow.current === of) setPainted(of)
    })
  }, [])
  useEffect(() => {
    if (content === 0) return
    latest.current()
    const timer = setTimeout(() => latest.current(), SETTLE_MS)
    const doc = frame.current?.getDocument()
    // The page keeps room for a scroll bar, but the frame is as tall as its page: without this there is a strip on the right.
    if (doc) doc.documentElement.style.scrollbarGutter = "auto"
    const main = doc?.querySelector("main")
    const observer = new ResizeObserver(() => latest.current())
    if (main) observer.observe(main)
    if (box.current) observer.observe(box.current)
    // A slow picture can arrive after that: the frames around it, and below it, move then. Its load doesn't bubble.
    const onPicture = () => latest.current()
    doc?.addEventListener("load", onPicture, true)
    return () => {
      clearTimeout(timer)
      doc?.removeEventListener("load", onPicture, true)
      observer.disconnect()
    }
  }, [content])
  useEffect(() => {
    if (content > 0) measure()
    // The ids change with the page and with the filters; the content has its own effect.
  }, [ids, word])

  useEffect(() => {
    if (shown) return
    const timer = setTimeout(() => setPainted(pageKey), SHOW_ANYWAY_MS)
    return () => clearTimeout(timer)
  }, [shown, pageKey])

  const current = shown && layout?.of === pageKey ? layout : null
  const selected = useRef<HTMLSpanElement>(null)
  const selectedHere = !!selectedId && !!current?.places.has(selectedId)
  useEffect(() => {
    if (selectedHere && selected.current) reveal(selected.current)
    // Another place of the word in the same text is brought into view too, once it is measured.
  }, [selectedHere, selectedId, current?.word, reveal])
  const wholeSelected = !!whole?.id && whole.id === selectedId
  useEffect(() => {
    if (wholeSelected && shown && box.current) reveal(box.current)
  }, [wholeSelected, shown, reveal])

  const at = (event: MouseEvent<HTMLDivElement>) => {
    if (!current) return null
    const rect = event.currentTarget.getBoundingClientRect()
    return textAt(current.places, (event.clientX - rect.left - current.left) / current.scale, (event.clientY - rect.top) / current.scale)
  }

  return (
    <div ref={box} className={cn("relative", SHEET)}>
      {!shown && (
        <div data-skeleton="section" aria-hidden className="absolute inset-0 z-10">
          <SectionSkeleton className="size-full rounded-none border-0" />
        </div>
      )}
      {/* A picture of the page: its own fields and buttons can't be reached. The texts are all in the list on the right. */}
      <div inert>
        <BookPreviewFrame
          ref={frame}
          title={t`Page ${name.page}, part ${name.part}`}
          html={html}
          bookLabel={label}
          bodyFontFamily={fontFamily}
          renderWidth={RENDER_WIDTH}
          onContentReady={onContentReady}
        />
      </div>
      {whole && (
        // The section's name is on the right too, where the keyboard picks it.
        <div aria-hidden data-section-frame={wholeSelected ? "selected" : "plain"} onClick={whole.id ? () => onPick(whole.id!) : undefined} className={cn("absolute inset-0 z-[5] rounded-[4px]", whole.id ? "cursor-pointer" : "pointer-events-none", wholeSelected && "border-[2.5px] border-[color:var(--step-ink-on-paper)]")}>
          <span className={cn("absolute top-1.5 right-1.5 flex h-6 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-semibold text-white", wholeSelected ? "bg-[color:var(--step-ink-on-paper)]" : "bg-zinc-800/85")}>
            {whole.missing && <CircleDashed className="size-3.5" />}
            {whole.name}
          </span>
        </div>
      )}
      <div
        aria-hidden
        data-page-frames=""
        className={cn("absolute inset-0", over && "cursor-pointer")}
        onMouseMove={(event) => setOver(at(event) !== null)}
        onClick={(event) => {
          const id = at(event)
          if (id) onPick(id)
        }}
      >
        {current &&
          [...tones]
            // The selected frame is drawn last, over its neighbours.
            .sort(([, a], [, b]) => Number(a === "selected") - Number(b === "selected"))
            .flatMap(([id, tone]) =>
              (current.places.get(id)?.frames ?? []).map((place, index) => (
                <span
                  key={`${id}:${index}`}
                  ref={tone === "selected" && index === 0 ? selected : undefined}
                  data-frame={tone}
                  data-frame-id={id}
                  style={frameStyle(place, current.scale, current.left)}
                  className={cn("pointer-events-none absolute rounded-[5px]", FRAME[tone])}
                >
                  {index === 0 && <Badge badge={badges?.get(id)} selected={tone === "selected"} />}
                </span>
              )),
            )}
      </div>
    </div>
  )
}

// The white edge shows it over a heading on a coloured band.
const SELECTED_FRAME = "shadow-[0_0_0_1.5px_rgb(255_255_255/0.9)] border-[2.5px] border-[color:var(--step-ink-on-paper)] bg-[color-mix(in_oklab,var(--chrome-hex)_12%,transparent)]"
// On the book's own paper, which stays light in the dark theme.
const ATTENTION_FRAME = "border-[1.5px] border-[#e2a15e]"
const PLAIN_FRAME = "border-[1.5px] border-black/35"
const FRAME: Record<FrameTone, string> = { selected: SELECTED_FRAME, attention: ATTENTION_FRAME, plain: PLAIN_FRAME }

function Badge({ badge, selected }: { badge: FrameBadge | undefined; selected: boolean }) {
  if (!badge || (badge.number === null && !badge.decorative)) return null
  return (
    <span
      className={cn(
        "absolute -top-px -left-px flex h-[22px] min-w-[22px] items-center justify-center gap-1 rounded-tl-[4px] rounded-br-[5px] px-1.5 text-[12.5px] font-semibold text-white tabular-nums",
        selected ? "bg-[color:var(--step-ink-on-paper)]" : "bg-zinc-800/85",
      )}
    >
      {badge.decorative && <EyeOff className="size-3.5" />}
      {badge.number}
    </span>
  )
}
const PAD_X = 6
const PAD_Y = 3

function frameStyle(place: Box, scale: number, left: number) {
  return {
    left: left + place.left * scale - PAD_X,
    top: place.top * scale - PAD_Y,
    width: place.width * scale + 2 * PAD_X,
    height: place.height * scale + 2 * PAD_Y,
  }
}

/** A page Storyboard has not built yet: the book's own page, without frames. */
function NotBuilt({ label, page }: { label: string; page: PipelinePage }) {
  return (
    <figure className="flex flex-col gap-2">
      <img alt="" src={getPageThumbnailUrl(label, page.pageId, 800)} className={cn(SHEET, "w-full")} />
      <figcaption className="text-[13px] text-muted-foreground">
        <Trans>This page isn't built yet, so this is the page from your PDF.</Trans>
      </figcaption>
    </figure>
  )
}
