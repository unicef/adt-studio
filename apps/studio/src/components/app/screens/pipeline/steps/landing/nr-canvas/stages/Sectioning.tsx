import { useMemo, type ReactNode } from "react"
import { useQueries } from "@tanstack/react-query"
import { sourcePdfLayoutQuery } from "@/hooks/use-source-pdf-info"
import { useVariant } from "@/components/app/lab/variants"
import { getSectionTypeLabel } from "@/lib/section-constants"
import { thumbBucket } from "../fitGrid"
import { MarkupPage, MarkupSkeleton } from "../parts/MarkupPage"
import { edgeBlocks, pdfPagesOf, sectionParts, sectioningMarks, type SectionPart } from "./sectioningShowcase"
import { plural } from "@lingui/core/macro"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import type { PageSummaryItem } from "@/api/client"
import { usePages } from "@/hooks/use-pages"
import { cn } from "@/lib/utils"
import type { NrStageModel } from "../model"
import { useBaseLive, useFrozen, useNrRun } from "../live"
import { NrCanvas, type NrConcept } from "../NrCanvas"
import { NrCount } from "../parts/Headline"
import { Chip } from "../parts/Tags"
import { ThumbTile } from "../parts/Tiles"
import { combineLayouts, sourcePageRatio, FootLine, MatBody, PAGE_TILE_RATIO, pageImage, pdfPage, sortedPages, stageHex } from "./shared"

type Mode = "dynamic" | "page"

interface SectionPage {
  key: string
  pageId: string
  pageNumber: number
}

/** Brackets on the right edge of a page: one solid bracket (by page) or a few dashed ones (the AI decides). */
function Brackets({ mode, label }: { mode: Mode; label?: ReactNode }) {
  const spans = mode === "page" ? [[4, 96]] : [[4, 38], [42, 70], [74, 96]]
  return (
    <span aria-hidden className="absolute inset-y-0 right-[3%] w-[9%]">
      {spans.map(([top, bottom], index) => (
        <span
          key={index}
          className={cn("absolute right-0 left-0 rounded-r-[0.5em] border-y-2 border-r-2 border-[color:var(--nr-ink)]", mode === "dynamic" && "border-dashed")}
          style={{ top: `${top}%`, bottom: `${100 - bottom}%` }}
        />
      ))}
      {label && <span className="nr-pill absolute top-1/2 right-[115%] -translate-y-1/2 rounded-full px-[0.6em] py-[0.15em] text-[0.8em] font-semibold whitespace-nowrap">{label}</span>}
    </span>
  )
}

/** The page's real parts as solid brackets, evenly spaced (the cut points are in the page detail, not the list). */
function RealBrackets({ count }: { count: number }) {
  const n = Math.max(1, Math.min(8, count))
  return (
    <span aria-hidden className="absolute inset-y-0 right-[3%] w-[9%]">
      {Array.from({ length: n }, (_, index) => {
        const top = 4 + (92 / n) * index
        const bottom = 4 + (92 / n) * (index + 1) - (index < n - 1 ? 3 : 0)
        return (
          <span
            key={index}
            className="absolute right-0 left-0 rounded-r-[0.5em] border-y-2 border-r-2 border-[color:var(--nr-ink)]"
            style={{ top: `${top}%`, bottom: `${100 - bottom}%` }}
          />
        )
      })}
    </span>
  )
}

/** Sectioning: the busiest real page → the same page with the parts it will be split into. */
export function SectioningNrCanvas({ bookLabel, concept, mode, fallback }: { bookLabel: string; concept: NrConcept; mode: Mode; fallback: ReactNode }) {
  const { t } = useLingui()
  const hex = stageHex("sectioning", "#0284c7")
  const query = usePages(bookLabel)
  const pages = useMemo(() => sortedPages(query.data ?? []), [query.data])
  const run = useNrRun("sectioning")
  // The busiest page by words and pictures; the first and last pages (cover, credits) only when the book is that short.
  const pickedHero = useMemo<PageSummaryItem | undefined>(() => {
    const inner = pages.length > 3 ? pages.slice(1, -1) : pages
    const score = (page: PageSummaryItem) => page.wordCount + (page.imageCount > 0 ? 40 : 0)
    return [...inner].sort((a, b) => score(b) - score(a))[0]
  }, [pages])
  // Frozen while a run is shown: a refetch must not re-pick the hero or reorder the tiles.
  const hero = useFrozen(pickedHero, run.on && !!pickedHero)
  const pickedItems = useMemo<SectionPage[]>(
    () => pages.filter((page) => page.pageId !== hero?.pageId).map((page) => ({ key: page.pageId, pageId: page.pageId, pageNumber: page.pageNumber })),
    [pages, hero],
  )
  const items = useFrozen(pickedItems, run.on && pickedItems.length > 0)
  const heroRatio = sourcePageRatio(bookLabel, hero)


  const livePages = new Map(pages.map((page) => [page.pageId, page]))
  const heroParts = hero ? (livePages.get(hero.pageId)?.sectionCount ?? 0) : 0
  const partTotal = pages.reduce((sum, page) => sum + page.sectionCount, 0)
  const promise =
    mode === "page" ? (
      <Trans><NrCount><Plural value={pages.length} one="# page" other="# pages" /></NrCount>, one part each.</Trans>
    ) : (
      <Trans><NrCount><Plural value={pages.length} one="# page" other="# pages" /></NrCount> <Plural value={pages.length} one="is split into parts." other="are split into parts." /></Trans>
    )
  const live = useBaseLive<SectionPage>("sectioning", run, {
    promise,
    sub: run.phase === "running" ? <Trans>Each page shows its parts here once it is split.</Trans> : undefined,
    finishedHeadline: <Trans><NrCount>{t`${plural(pages.length, { one: "# page", other: "# pages" })}`}</NrCount> split into {t`${plural(partTotal, { one: "# part", other: "# parts" })}`}.</Trans>,
    finishedLine: t`${plural(pages.length, { one: "# page", other: "# pages" })} split into ${plural(partTotal, { one: "# part", other: "# parts" })}`,
    finishedCount: partTotal,
    itemDone: (item) => (livePages.get(item.pageId)?.sectionCount ?? 0) > 0,
    result:
      hero && heroParts > 0
        ? ({ thumb }) => ({
            body: (
              <MatBody src={pageImage(bookLabel, hero.pageId, thumb)}>
                <RealBrackets count={heroParts} />
              </MatBody>
            ),
            foot: (
              <FootLine className="text-[color:var(--nr-ink)]">{t`${plural(heroParts, { one: "# part", other: "# parts" })} · you can edit them`}</FootLine>
            ),
          })
        : undefined,
  })

  // Lab `nrart` showcase: one page with the parts it is split into drawn on it (boxes from the PDF layout,
  // no AI). A page with text and a picture shows the split best; frozen for the run.
  const showcaseOn = useVariant("nrart") !== "today"
  const pickedShowcase = useMemo<PageSummaryItem | undefined>(() => {
    const inner = pages.length > 3 ? pages.slice(1, -1) : pages
    const score = (page: PageSummaryItem) => Math.min(page.wordCount, 150) + (page.imageCount > 0 ? 80 : 0) + (page.sectionCount > 1 ? 40 : 0)
    return [...inner].sort((a, b) => score(b) - score(a) || a.pageNumber - b.pageNumber)[0]
  }, [pages])
  const showcasePage = useFrozen(pickedShowcase, run.on && !!pickedShowcase)
  const showcasePdfPages = useMemo(() => (showcasePage ? pdfPagesOf(showcasePage.pageId, showcasePage.pageNumber) : []), [showcasePage])
  const layoutQueries = useQueries({
    queries: showcasePdfPages.map((page) => ({ ...sourcePdfLayoutQuery(bookLabel, page), enabled: showcaseOn })),
    combine: combineLayouts,
  })
  // After a run, the page's real parts: their number cuts the boxes and their types name them.
  const realSections = useMemo(() => (showcasePage ? (livePages.get(showcasePage.pageId)?.sections ?? []).filter((section) => !section.isPruned) : []), [showcasePage, livePages])
  const marks = useMemo(() => {
    if (layoutQueries.pending || layoutQueries.layouts.length === 0) return []
    const parts = sectionParts(layoutQueries.layouts, realSections.length > 0 ? realSections.length : null, mode === "page")
    const content = (part: SectionPart) =>
      part.words > 0 && part.pictures > 0
        ? t`${plural(part.words, { one: "# word", other: "# words" })} · ${plural(part.pictures, { one: "# picture", other: "# pictures" })}`
        : part.words > 0
          ? t`${plural(part.words, { one: "# word", other: "# words" })}`
          : t`${plural(part.pictures, { one: "# picture", other: "# pictures" })}`
    const guessName = (part: SectionPart) =>
      part.words > 0 && part.pictures > 1 ? t`Text and pictures` : part.words > 0 && part.pictures > 0 ? t`Text and picture` : part.words > 0 ? t`Text` : t`Picture`
    return sectioningMarks(parts, edgeBlocks(layoutQueries.layouts), {
      part: (part, index) => {
        const real = realSections[index]
        // Before Dynamic has run, the split is a guess from the page's gaps: said so, never shown as the AI's parts.
        const title = real
          ? t`Part ${index + 1} · ${getSectionTypeLabel(real.sectionType)}`
          : mode === "page"
            ? t`Part ${index + 1} · ${guessName(part)}`
            : t`Likely part ${index + 1} · ${guessName(part)}`
        return { title, detail: content(part) }
      },
      edge: (words, first) => ({ title: words <= 2 ? t`Page number` : t`Header or footer`, detail: first ? t`Left out of the book` : undefined }),
    })
  }, [layoutQueries, realSections, mode, t])

  const model: NrStageModel<SectionPage> = {
    live,
    heroItem: hero ? { key: hero.pageId, pageId: hero.pageId, pageNumber: hero.pageNumber } : undefined,
    hex,
    status: query.isPending ? "loading" : "ready",
    headline: promise,
    sub: mode === "page" ? <Trans>By page: nothing is split.</Trans> : <Trans>The AI picks the parts.</Trans>,
    hero: {
      footLines: 1,
      ratios: [heroRatio * 0.9, heroRatio * 0.9],
      before: ({ thumb }) => ({
        body: <MatBody src={hero ? pageImage(bookLabel, hero.pageId, thumb) : undefined} />,
        foot: hero && (
          <FootLine>
            <Chip>{t`p. ${hero.pageNumber}`}</Chip>
            {t`${hero.wordCount} words`}
          </FootLine>
        ),
      }),
      after: ({ thumb }) => ({
        body: (
          <MatBody src={hero ? pageImage(bookLabel, hero.pageId, thumb) : undefined}>
            <Brackets key={mode} mode={mode} label={mode === "page" ? t`1 part` : undefined} />
          </MatBody>
        ),
        foot: (
          <FootLine className="text-[color:var(--nr-ink)]">
            {mode === "page" ? <Trans>Each page becomes one part</Trans> : <Trans>The AI picks the parts</Trans>}
          </FootLine>
        ),
      }),
    },
    items,
    count: query.isPending ? null : items.length,
    itemRatio: PAGE_TILE_RATIO,
    tileKind: "page",
    restLabel: t`The other ${plural(items.length, { one: "# page", other: "# pages" })}`,
    showcase: {
      kind: "markup",
      // The marked-up page itself, not the Spotlight's hero (they are picked by different scores).
      done: !!showcasePage && (livePages.get(showcasePage.pageId)?.sectionCount ?? 0) > 0,
      stage: ({ width, height, dpr, done }) =>
        showcasePage && !layoutQueries.pending ? (
          <MarkupPage
            width={width}
            height={height}
            done={done}
            sheets={
              layoutQueries.layouts.length > 0
                ? layoutQueries.layouts.map((layout) => ({ src: pdfPage(bookLabel, layout.page, thumbBucket(height * layout.ratio, dpr)), ratio: layout.ratio }))
                : [{ src: pageImage(bookLabel, showcasePage.pageId, thumbBucket(height * heroRatio, dpr)), ratio: sourcePageRatio(bookLabel, showcasePage) }]
            }
            marks={marks}
            notesLabel={t`What Sectioning does on this page`}
          />
        ) : (
          <MarkupSkeleton width={width} height={height} ratio={heroRatio} />
        ),
      pageRatio: heroRatio,
    },
    renderItem: (item, { where, thumb }) => (
      <div className="relative size-full">
        <ThumbTile src={pageImage(bookLabel, item.pageId, thumb)} chip={t`p. ${item.pageNumber}`} />
        {where !== "strip" && (
          <span
            aria-hidden
            className={cn("absolute inset-y-[8%] right-[-0.35em] w-0 border-r-2 border-[color:var(--nr-ink)]", mode === "dynamic" && "border-dashed")}
          />
        )}
      </div>
    ),
  }

  // Before Extract has read any pages, today's canvas (the source PDF) says it best.
  if (!query.isPending && pages.length === 0) return <>{fallback}</>
  return <NrCanvas model={model} concept={concept} />
}
