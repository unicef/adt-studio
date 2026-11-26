import { useMemo } from "react"
import { List, Sparkles } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { firstWords, NoSectionsMessage, useTocEntries } from "../../book-canvas/TocCanvas"
import { useKeptSections } from "../../book-canvas/useKeptSections"
import type { NrStageModel } from "../model"
import { useBaseLive, useFrozen, useNrRun, WhenYouRun } from "../live"
import { useToc } from "@/hooks/use-toc"
import { NrCanvas, type NrConcept } from "../NrCanvas"
import { Ghost } from "../parts/Ghost"
import { NrCount } from "../parts/Headline"
import { Mat } from "../parts/Mat"
import { Band, ThumbTile } from "../parts/Tiles"
import { FootLine, PAGE_TILE_RATIO, pageImage, stageHex, TextBody, RATIO, EM } from "./shared"

interface TocPage {
  key: string
  pageId: string
  pageNumber: number
  heading?: string
}

// eslint-disable-next-line lingui/no-unlocalized-strings -- class names
const FAN = ["left-[5%] top-[14%] -rotate-3", "left-[24%] top-[10%] rotate-1", "left-[43%] top-[7%] rotate-3"]
const HERO_PAGES = 3

/** The heading ribbon on a page: the real heading, or (dynamic mode) a dashed "AI title" ghost. */
function Ribbon({ heading, dynamic }: { heading?: string; dynamic: boolean }) {
  if (heading)
    return <span dir="auto" className="nr-pill block max-w-full truncate rounded-[0.35em] px-[0.45em] py-[0.1em] text-[0.8em] font-semibold">{heading}</span>
  if (!dynamic) return null
  return (
    <span className="nr-dashed flex w-[3.4em] items-center gap-[0.25em] rounded-[0.35em] px-[0.35em] py-[0.25em] text-[color:var(--nr-ink)]">
      <Sparkles className="size-[0.9em] shrink-0" strokeWidth={2.2} />
      <Ghost />
    </span>
  )
}

/** Table of contents: the first pages with their real headings → the Contents sheet they make. */
export function TocNrCanvas({ bookLabel, concept, dynamic }: { bookLabel: string; concept: NrConcept; dynamic: boolean }) {
  const { t } = useLingui()
  const hex = stageHex("toc", "#d97706")
  const kept = useKeptSections(bookLabel)
  const toc = useTocEntries(bookLabel)

  const run = useNrRun("toc")
  const tocQuery = useToc(bookLabel)
  const pickedPages = useMemo<TocPage[]>(() => {
    const headingByPage = new Map<string, string>()
    for (const entry of toc.entries) if (!headingByPage.has(entry.pageId)) headingByPage.set(entry.pageId, entry.title)
    const seen = new Set<string>()
    return kept.sections
      .filter((section) => !seen.has(section.pageId) && seen.add(section.pageId))
      .map((section) => ({ key: section.pageId, pageId: section.pageId, pageNumber: section.pageNumber, heading: headingByPage.get(section.pageId) }))
  }, [kept.sections, toc.entries])
  // Frozen while a run is shown: the pages and their order stay as they were when it started.
  const pages = useFrozen(pickedPages, run.on && pickedPages.length > 0)
  const heroPages = pages.slice(0, HERO_PAGES)
  const items = pages.slice(HERO_PAGES)
  const parts = useMemo(() => kept.sections.map((section) => ({ key: section.key, excerpt: firstWords(section.textPreview), pageNumber: section.pageNumber })), [kept.sections])

  const pending = kept.isPending || (!dynamic && toc.isPending)
  const headingsText = t`${plural(toc.entries.length, { one: "# heading", other: "# headings" })}`
  const partsText = t`${plural(kept.sectionCount, { one: "# part", other: "# parts" })}`

  const promise = dynamic ? (
    <Trans><NrCount><Plural value={kept.sectionCount} one="# part" other="# parts" /></NrCount> <Plural value={kept.sectionCount} one="will get a title." other="will get a title." /></Trans>
  ) : (
    <Trans><NrCount>{headingsText}</NrCount> found in {partsText}.</Trans>
  )
  const realEntries = run.phase === "finished" ? (tocQuery.data?.entries ?? []) : []
  const live = useBaseLive<TocPage>("toc", run, {
    promise,
    sub: run.phase === "running" ? <Trans>The contents list shows up here at the end.</Trans> : undefined,
    finishedHeadline: <Trans><NrCount>{t`${plural(realEntries.length, { one: "# entry", other: "# entries" })}`}</NrCount> in the contents.</Trans>,
    finishedLine: t`${plural(realEntries.length, { one: "# contents entry", other: "# contents entries" })}`,
    finishedCount: realEntries.length,
    result:
      realEntries.length > 0
        ? () => ({
            body: (
              <TextBody>
                <p className="mb-[0.6em] border-b pb-[0.5em] text-[1.15em] font-semibold tracking-tight text-foreground">
                  <Trans>Contents</Trans>
                </p>
                <ol>
                  {realEntries.map((entry) => (
                    <li key={entry.id} dir="auto" className={cn("truncate py-[0.25em]", entry.level <= 1 ? "font-medium text-foreground" : "text-foreground/85")} style={{ paddingLeft: `${Math.max(0, entry.level - 1)}em` }}>
                      {entry.title}
                    </li>
                  ))}
                </ol>
              </TextBody>
            ),
            foot: (
              <FootLine>
                <Trans>You can edit it</Trans>
              </FootLine>
            ),
          })
        : undefined,
  })

  const model: NrStageModel<TocPage> = {
    live,
    fillItems: pages,
    hex,
    status: pending ? "loading" : kept.sectionCount === 0 ? "empty" : "ready",
    headline: promise,
    sub: dynamic ? <Trans>The AI writes a title for each part.</Trans> : <Trans>The contents list uses the book's own headings.</Trans>,
    empty: <NoSectionsMessage />,
    hero: {
      footLines: 1,
      ratios: RATIO.contents,
      ...EM.contents,
      before: ({ thumb }) => ({
        body: (
          <div className="absolute inset-0 overflow-hidden bg-muted/40">
            {heroPages.map((page, index) => (
              <div key={page.pageId} className={cn("absolute flex aspect-[4/5] w-[50%] flex-col overflow-hidden rounded-[0.5em] bg-card shadow-[0_10px_24px_-12px_rgba(0,0,0,0.45)] ring-1 ring-black/10", FAN[index])}>
                <div className="relative min-h-0 flex-1">
                  <Mat src={pageImage(bookLabel, page.pageId, Math.round(thumb * 0.6))} pad="3%" />
                </div>
                <div className="flex h-[1.9em] shrink-0 items-center px-[0.4em]">
                  <Ribbon heading={page.heading} dynamic={dynamic} />
                </div>
              </div>
            ))}
          </div>
        ),
        foot: (
          <FootLine>
            {heroPages.length > 0 && t`Pages ${heroPages[0].pageNumber}–${heroPages[heroPages.length - 1].pageNumber}`}
          </FootLine>
        ),
      }),
      after: ({ compact }) => ({
        body: (
          <TextBody>
            <p className="mb-[0.6em] border-b pb-[0.5em] text-[1.15em] font-semibold tracking-tight text-foreground">
              <Trans>Contents</Trans>
            </p>
            {dynamic ? (
              <ol key="dynamic" className="flex flex-col gap-[0.7em]">
                {parts.map((part) => (
                  <li key={part.key} className="flex items-end gap-[0.5em]">
                    <span className="flex min-w-0 flex-1 flex-col gap-[0.3em]">
                      <Ghost widths={[55]} />
                      {part.excerpt && <span dir="auto" className="truncate text-[0.85em] text-muted-foreground italic">{part.excerpt}</span>}
                    </span>
                    <span className="shrink-0 font-mono text-[0.85em] text-muted-foreground tabular-nums">{part.pageNumber}</span>
                  </li>
                ))}
              </ol>
            ) : toc.entries.length > 0 ? (
              // Few headings read at a larger size so the sheet isn't a single line in a tall card (F27);
              // the compact layout keeps 6 rows and a "+N more" line.
              <ol key="headings" style={{ fontSize: toc.entries.length <= 3 ? "1.25em" : toc.entries.length <= 6 ? "1.1em" : undefined }}>
                {(compact ? toc.entries.slice(0, 6) : toc.entries).map((entry) => (
                  <li key={entry.key} className="flex items-baseline gap-[0.5em] py-[0.25em]" style={{ paddingLeft: `${Math.max(0, entry.level - 1)}em` }}>
                    <span dir="auto" className={cn("min-w-0 truncate", entry.level <= 1 ? "font-medium text-foreground" : "text-foreground/85")}>{entry.title}</span>
                    <span aria-hidden className="mb-[0.25em] min-w-4 flex-1 self-end border-b border-dotted border-muted-foreground/40" />
                    <span className="shrink-0 font-mono text-[0.85em] text-muted-foreground tabular-nums">{entry.pageNumber}</span>
                  </li>
                ))}
                {compact && toc.entries.length > 6 && <li className="py-[0.25em] text-muted-foreground">{t`+${toc.entries.length - 6} more`}</li>}
                {toc.entries.length <= 2 && kept.sectionCount > toc.entries.length && (
                  <li className="mt-[0.8em] rounded-[0.5em] bg-muted/60 px-[0.7em] py-[0.5em] text-[0.75em] leading-snug text-muted-foreground">
                    {t`${plural(toc.entries.length, { one: `Only # heading in this book. Choose “Let AI write titles” to list all ${kept.sectionCount} parts.`, other: `Only # headings in this book. Choose “Let AI write titles” to list all ${kept.sectionCount} parts.` })}`}
                  </li>
                )}
              </ol>
            ) : (
              <p className="text-[0.95em] text-muted-foreground">{t`No headings found in the book. Choose “Let AI write titles” to give each part a title.`}</p>
            )}
          </TextBody>
        ),
        foot: (
          <FootLine className="text-[color:var(--nr-ink)]">
            {dynamic ? (
              <>
                <Sparkles className="size-[1em] shrink-0" strokeWidth={2.2} />
                {t`Title written by AI`}
              </>
            ) : (
              <>
                <List className="size-[1em] shrink-0" strokeWidth={2.2} />
                <WhenYouRun run={run} />
              </>
            )}
          </FootLine>
        ),
      }),
    },
    items,
    // F27: the board size comes from the parts (known first), not from the headings that load later.
    count: kept.isPending ? null : items.length,
    itemRatio: PAGE_TILE_RATIO,
    tileKind: "page",
    restLabel: t`The other ${plural(items.length, { one: "# page", other: "# pages" })}`,
    renderItem: (item, { where, thumb }) => (
      <ThumbTile
        src={pageImage(bookLabel, item.pageId, thumb)}
        chip={t`p. ${item.pageNumber}`}
        band={
          where === "strip" ? undefined : (item.heading || dynamic) ? (
            <Band>
              <Ribbon heading={item.heading} dynamic={dynamic} />
            </Band>
          ) : undefined
        }
      />
    ),
  }

  return <NrCanvas model={model} concept={concept} />
}
