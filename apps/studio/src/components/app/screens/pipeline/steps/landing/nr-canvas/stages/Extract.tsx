import { useMemo, type ReactNode } from "react"
import { useQueries } from "@tanstack/react-query"
import { sourcePdfLayoutQuery } from "@/hooks/use-source-pdf-info"
import { useVariant } from "@/components/app/lab/variants"
import { thumbBucket } from "../fitGrid"
import { MarkupPage, MarkupSkeleton } from "../parts/MarkupPage"
import { candidateGroups, groupScore, showcaseMarks, type MarkKind, type MarkLabelInfo } from "./extractShowcase"
import { Image, Type } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { countGroups, groupPages, type PageGroup } from "@/components/app/screens/pipeline/shared/groupPages"
import type { NrStageModel } from "../model"
import { NrCanvas, type NrConcept } from "../NrCanvas"
import { Ghost } from "../parts/Ghost"
import { NrCount } from "../parts/Headline"
import { Mat } from "../parts/Mat"
import { Chip, PageChip } from "../parts/Tags"
import { TILE } from "../parts/Tiles"
import { usePages } from "@/hooks/use-pages"
import { useBaseLive, useFrozen, useNrRun, WhenYouRun } from "../live"
import { PullApart, pullApartTrack } from "../toys/PullApart"
import { sheetLayers } from "./extractToy"
import { combineLayouts, sourcePageRatio, FootLine, pdfPage, stageHex } from "./shared"

// eslint-disable-next-line lingui/no-unlocalized-strings -- HTML tag names shown as code, the same in every language
const STRUCTURE_TAGS = ["H1", "P", "P"]

interface PdfGroup {
  key: string
  pages: PageGroup
}

/** The corner "layers" mark: Extract splits each page into text and pictures. */
function LayersMark() {
  return (
    <span className="nr-dashed flex items-center gap-[0.2em] rounded-[0.35em] px-[0.3em] py-[0.15em] text-[color:var(--nr-ink)]">
      <Type className="size-[0.95em]" strokeWidth={2.4} />
      <Image className="size-[0.95em]" strokeWidth={2.4} />
    </span>
  )
}

/** One plate of the exploded page: what Extract pulls out of it. */
function Plate({ className, children, label }: { className: string; children: ReactNode; label: ReactNode }) {
  return (
    <div className={`absolute flex h-[60%] w-[58%] flex-col overflow-hidden rounded-[0.5em] bg-card shadow-[0_12px_28px_-14px_rgba(0,0,0,0.5)] ring-1 ring-black/10 ${className}`}>
      <span className="flex h-[1.8em] shrink-0 items-center gap-[0.35em] border-b px-[0.6em] text-[0.8em] font-semibold text-[color:var(--nr-ink)]">{label}</span>
      <div className="relative min-h-0 flex-1">{children}</div>
    </div>
  )
}

/** Extract: one PDF page → the picture, text and structure it is split into. */
export function ExtractNrCanvas({
  bookLabel,
  concept,
  range,
  spread,
  totalPages,
}: {
  bookLabel: string
  concept: NrConcept
  range: [number, number]
  spread: boolean
  totalPages: number
}) {
  const { t } = useLingui()
  const hex = stageHex("extract", "#2563eb")
  const [from, to] = totalPages > 0 ? range : [1, 0]
  const groups = useMemo(() => groupPages(from, to, spread), [from, to, spread])
  const total = countGroups(from, to, spread)
  const pagesQuery = usePages(bookLabel)
  // F28: on a re-run (a pages summary exists) the busiest page in the range — words + 40 × pictures,
  // skipping near-empty pages; on a first run the first page of the range (the cover: never blank).
  const heroSummary = useMemo(() => {
    const inRange = (pagesQuery.data ?? []).filter((page) => page.pageNumber >= from && page.pageNumber <= to && (page.wordCount >= 20 || page.imageCount > 0))
    return [...inRange].sort((a, b) => b.wordCount + 40 * b.imageCount - (a.wordCount + 40 * a.imageCount))[0]
  }, [pagesQuery.data, from, to])
  const pickedHero = useMemo(() => ({ page: heroSummary?.pageNumber ?? from, ratio: sourcePageRatio(bookLabel, heroSummary) }), [heroSummary, from, bookLabel])
  const run = useNrRun("extract")
  // R14: the hero picked before the run stays for the run and its finish, even when the page list empties
  // or refills meanwhile (its picture is the PDF page, so it never needs the list).
  const hero = useFrozen(pickedHero, run.on)
  const heroPage = hero.page
  const heroRatio = hero.ratio
  const items = useMemo<PdfGroup[]>(
    () => groups.filter((group) => !group.includes(heroPage)).map((group) => ({ key: group.join("-"), pages: group })),
    [groups, heroPage],
  )
  // F27: the hero depends on the page summary, so nothing is drawn as "ready" until it has settled; the
  // board's count is known from the range alone, so the loading geometry is already the final one.
  const loading = totalPages === 0 || pagesQuery.isPending
  const restCount = totalPages === 0 ? null : Math.max(0, groups.length - 1)
  const rangeText = t`Pages ${from}–${to}`
  const pagesText = t`${plural(total, { one: "# page", other: "# pages" })}`

  const read = useMemo(() => new Map((pagesQuery.data ?? []).map((page) => [page.pageNumber, page])), [pagesQuery.data])
  const heroRead = read.get(heroPage)
  const promise = <Trans><NrCount>{rangeText}</NrCount> become {pagesText} of text and pictures.</Trans>
  const live = useBaseLive<PdfGroup>("extract", run, {
    promise,
    sub:
      run.phase === "running" && run.progress?.step === "extract" ? (
        <Trans>Step {run.progress.stepIndex} of {run.progress.stepCount}. Each page shows up here once it is read.</Trans>
      ) : undefined,
    finishedHeadline: <Trans><NrCount>{pagesText}</NrCount> of text and pictures.</Trans>,
    finishedLine: t`${plural(read.size || total, { one: "# page read", other: "# pages read" })}`,
    itemDone: (item) => item.pages.some((page) => read.has(page)),
    result: heroRead
      ? ({ thumb }) => ({
          body: (
            <div className="absolute inset-0 overflow-hidden bg-muted/40">
              <Plate className="top-[30%] left-[36%]" label={<Trans>Structure</Trans>}>
                <div className="flex flex-col gap-[0.8em] p-[0.8em]">
                  {STRUCTURE_TAGS.map((tag, index) => (
                    <span key={index} className="flex items-center gap-[0.5em]">
                      <span className="shrink-0 rounded-[0.3em] bg-foreground/10 px-[0.35em] font-mono text-[0.75em] text-foreground/80">{tag}</span>
                      <span className="h-[0.5em] flex-1 rounded-full bg-foreground/10" />
                    </span>
                  ))}
                </div>
              </Plate>
              <Plate className="top-[23%] left-[21%]" label={<><Type className="size-[1em]" strokeWidth={2.4} /><Trans>Text</Trans></>}>
                <p dir="auto" className="line-clamp-6 p-[0.8em] text-[0.85em] leading-[1.45] text-foreground">{heroRead.textPreview}</p>
              </Plate>
              <Plate className="top-[16%] left-[6%]" label={<><Image className="size-[1em]" strokeWidth={2.4} /><Trans>Pictures</Trans></>}>
                <Mat src={pdfPage(bookLabel, heroPage, Math.round(thumb * 0.6))} pad="5%" />
              </Plate>
            </div>
          ),
          foot: (
            <FootLine className="text-foreground/85">
              {t`Page ${heroPage} is read · ${plural(heroRead.imageCount, { one: "# picture", other: "# pictures" })} · ${plural(heroRead.wordCount, { one: "# word", other: "# words" })}`}
            </FootLine>
          ),
        })
      : undefined,
  })

  // Lab `nrart` showcase: mark up one real page. Its boxes come from the PDF itself (no AI), read for the
  // first pages of the range; the page with text and a picture together wins, frozen for the run.
  const showcaseOn = useVariant("nrart") !== "today"
  const candidates = useMemo(() => candidateGroups(groups, heroSummary?.pageNumber), [groups, heroSummary])
  const layoutQueries = useQueries({
    queries: candidates.flat().map((page) => ({ ...sourcePdfLayoutQuery(bookLabel, page), enabled: showcaseOn && totalPages > 0 })),
    combine: combineLayouts,
  })
  const picked = useMemo(() => {
    if (layoutQueries.pending) return undefined
    const byPage = new Map(layoutQueries.layouts.map((layout) => [layout.page, layout]))
    const scored = candidates
      .map((group) => group.map((page) => byPage.get(page)).filter((layout) => !!layout))
      .filter((layouts) => layouts.length > 0)
      .map((layouts) => ({ layouts, score: groupScore(layouts) }))
    return scored.sort((a, b) => b.score - a.score || a.layouts[0].page - b.layouts[0].page)[0]?.layouts
  }, [layoutQueries, candidates])
  const shown = useFrozen(picked, run.on && !!picked)
  const marks = useMemo(() => {
    if (!shown) return []
    const label = (kind: MarkKind, { words, blocks, first }: MarkLabelInfo) =>
      kind === "picture"
        ? { title: t`Picture`, detail: first ? t`Saved as an image` : undefined }
        : kind === "background"
          ? { title: t`Page background`, detail: first ? t`Saved as an image` : undefined }
          : kind === "text"
            ? {
                title: blocks > 1 ? t`${plural(blocks, { one: "# text block", other: "# text blocks" })}` : t`Text · ${plural(words, { one: "# word", other: "# words" })}`,
                detail: first ? t`Kept as text, in reading order` : undefined,
              }
            : { title: words <= 2 ? t`Page number` : t`Header or footer`, detail: first ? t`Left out later, in Sectioning` : undefined }
    return showcaseMarks(shown, label)
  }, [shown, t])

  // Lab `nrart` hands-on: the same page, pulled apart into the layers Extract reads (PDF boxes, no AI).
  const layers = useMemo(() => (shown ? sheetLayers(shown) : undefined), [shown])
  const shownPages = shown?.map((layout) => layout.page) ?? []
  const pageName = shownPages.length > 1 ? t`Pages ${shownPages[0]}–${shownPages[shownPages.length - 1]}` : t`Page ${shownPages[0] ?? heroPage}`
  const toyCounts = layers
    ? [
        layers.text.length > 0 ? t`${plural(layers.text.length, { one: "# text block", other: "# text blocks" })}` : undefined,
        layers.pictures.length > 0 ? t`${plural(layers.pictures.length, { one: "# picture", other: "# pictures" })}` : undefined,
        layers.edges.length > 0 ? t`${plural(layers.edges.length, { one: "# page number or header to leave out", other: "# page numbers or headers to leave out" })}` : undefined,
      ].filter((part): part is string => !!part)
    : []
  const toyResult = t`${pageName}: ${toyCounts.join(", ")}. Just a preview: nothing is saved until you run.`

  const model: NrStageModel<PdfGroup> = {
    toy: {
      ready: !!layers,
      verb: <Trans>Pull apart</Trans>,
      label: t`Pull ${pageName} apart to see its layers`,
      restText: t`Together`,
      doneText: toyResult,
      pageRatio: spread ? 1.5 : 0.75,
      track: (width, height) => pullApartTrack(width, height, layers?.ratio ?? 0.75),
      stage: ({ width, height, dpr, toy }) =>
        layers && (
          <PullApart
            width={width}
            height={height}
            amount={toy.amount}
            layers={layers}
            srcFor={(page) => pdfPage(bookLabel, page, thumbBucket((height * layers.ratio) / Math.max(1, layers.pages.length), dpr))}
          />
        ),
      rest: <Trans>Pull the dot up to see how Extract reads {pageName}.</Trans>,
      result: toyResult,
    },
    live,
    hex,
    status: loading ? "loading" : "ready",
    headline: promise,
    sub: <Trans>Extract reads the text, the pictures and how each page is built.</Trans>,
    hero: {
      footLines: 1,
      ratios: [heroRatio * 0.9, heroRatio * 0.9],
      before: ({ thumb }) => ({
        body: (
          <div className="absolute inset-0">
            <Mat src={pdfPage(bookLabel, heroPage, thumb)} />
          </div>
        ),
        foot: (
          <FootLine>
            <Chip>{t`p. ${heroPage}`}</Chip>
            <Trans>The PDF page</Trans>
          </FootLine>
        ),
      }),
      after: ({ thumb }) => ({
        body: (
          <div className="absolute inset-0 overflow-hidden bg-muted/40">
            <Plate className="top-[30%] left-[36%]" label={<Trans>Structure</Trans>}>
              <div className="flex flex-col gap-[0.8em] p-[0.8em]">
                {STRUCTURE_TAGS.map((tag, index) => (
                  <span key={index} className="flex items-center gap-[0.5em]">
                    <span className="nr-dashed shrink-0 rounded-[0.3em] px-[0.35em] font-mono text-[0.75em] text-[color:var(--nr-ink)]">{tag}</span>
                    <Ghost widths={[[60, 90, 75][index]]} />
                  </span>
                ))}
              </div>
            </Plate>
            <Plate className="top-[23%] left-[21%]" label={<><Type className="size-[1em]" strokeWidth={2.4} /><Trans>Text</Trans></>}>
              <div className="p-[0.8em]">
                <Ghost lines={5} widths={[96, 88, 92, 70, 84]} />
              </div>
            </Plate>
            <Plate className="top-[16%] left-[6%]" label={<><Image className="size-[1em]" strokeWidth={2.4} /><Trans>Pictures</Trans></>}>
              <Mat src={pdfPage(bookLabel, heroPage, Math.round(thumb * 0.6))} pad="5%" />
            </Plate>
          </div>
        ),
        foot: (
          <FootLine>
            <WhenYouRun run={run} />
          </FootLine>
        ),
      }),
    },
    items,
    count: restCount,
    showcase: {
      kind: "markup",
      done: !!shown && (shown.some((layout) => read.has(layout.page)) || run.phase === "finished"),
      stage: ({ width, height, dpr, done }) =>
        shown ? (
          <MarkupPage
            width={width}
            height={height}
            done={done}
            sheets={shown.map((layout) => ({ src: pdfPage(bookLabel, layout.page, thumbBucket(height * layout.ratio, dpr)), ratio: layout.ratio }))}
            marks={marks}
            notesLabel={t`What Extract does on this page`}
          />
        ) : (
          <MarkupSkeleton width={width} height={height} ratio={spread ? 1.5 : 0.75} />
        ),
      pageRatio: spread ? 1.5 : 0.75,
    },
    itemRatio: spread ? 1.4 : 0.8,
    tileKind: "page",
    restLabel: t`The other ${plural(items.length, { one: "# page", other: "# pages" })}`,
    renderItem: (item, { where, thumb }) => (
      <div className={TILE}>
        <div className="flex min-h-0 flex-1">
          {item.pages.map((page) => (
            <div key={page} className="relative min-w-0 flex-1">
              <Mat src={pdfPage(bookLabel, page, item.pages.length > 1 ? Math.round(thumb / 2) : thumb)} pad="5%" />
            </div>
          ))}
        </div>
        <PageChip className="absolute bottom-[0.4em] left-[0.4em]">{item.pages.join("–")}</PageChip>
        {where !== "strip" && (
          <span className="absolute top-[0.4em] right-[0.4em]">
            <LayersMark />
          </span>
        )}
      </div>
    ),
  }

  return <NrCanvas model={model} concept={concept} />
}
