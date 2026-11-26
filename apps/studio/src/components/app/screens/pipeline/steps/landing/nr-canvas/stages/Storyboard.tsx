import { useMemo, type ReactNode } from "react"
import { plural } from "@lingui/core/macro"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import type { LayoutEntry } from "@/components/pipeline/stages/storyboard/components/RenderStrategyVisual"
import { pageHasPictures } from "@/components/app/screens/pipeline/canvas/StoryboardSectionsWall"
import { cleanSectionText, useKeptSections } from "../../book-canvas/useKeptSections"
import type { NrStageModel } from "../model"
import { useBaseLive, useFrozen, useNrRun } from "../live"
import { NrCanvas, type NrConcept } from "../NrCanvas"
import { NrCount } from "../parts/Headline"
import { Mat } from "../parts/Mat"
import { Chip, ExampleTag } from "../parts/Tags"
import { ThumbTile } from "../parts/Tiles"
import { BuiltBody } from "./Built"
import { sourcePageRatio, FootLine, MatBody, PAGE_TILE_RATIO, pageImage, sortedPages, stageHex, storyPageIds, useHeroPicture, RATIO } from "./shared"

interface Part {
  key: string
  pageId: string
  pageNumber: number
  text: string
}

/** Storyboard: a source page → that page laid out as a web page, with its real picture and text. */
export function StoryboardNrCanvas({
  bookLabel,
  concept,
  strategyName,
  layout,
  fallback,
}: {
  bookLabel: string
  concept: NrConcept
  strategyName: string
  layout?: Pick<LayoutEntry, "id" | "Icon">
  fallback: ReactNode
}) {
  const { t } = useLingui()
  const hex = stageHex("storyboard", "#7c3aed")
  const { pages, sections, isPending } = useKeptSections(bookLabel)
  const sectioned = pages.some((page) => page.sectionCount > 0)

  const parts = useMemo<Part[]>(
    () =>
      sectioned
        ? sections.map((section) => ({ key: section.key, pageId: section.pageId, pageNumber: section.pageNumber, text: section.textPreview }))
        : sortedPages(pages).map((page) => ({ key: page.pageId, pageId: page.pageId, pageNumber: page.pageNumber, text: cleanSectionText(page.textPreview) })),
    [sectioned, sections, pages],
  )
  const run = useNrRun("storyboard")
  const pickedHero = useMemo<Part | undefined>(() => {
    const story = storyPageIds(sections)
    const withPictures = new Set(pages.filter(pageHasPictures).map((page) => page.pageId))
    return (
      parts.find((part) => withPictures.has(part.pageId) && part.text && (!sectioned || story.has(part.pageId)) && part.pageNumber > 1) ??
      parts.find((part) => withPictures.has(part.pageId)) ??
      parts[0]
    )
  }, [parts, pages, sections, sectioned])
  // Frozen while a run is shown: a refetch must not re-pick the hero or reorder the tiles.
  const hero = useFrozen(pickedHero, run.on && !!pickedHero)
  const picture = useHeroPicture(bookLabel, hero?.pageId)
  const heroRatio = sourcePageRatio(bookLabel, pages.find((page) => page.pageId === hero?.pageId))
  const pickedItems = useMemo(() => parts.filter((part) => part.key !== hero?.key), [parts, hero])
  const items = useFrozen(pickedItems, run.on && pickedItems.length > 0)


  const Icon = layout?.Icon
  const layoutMark = Icon ? (
    <span className="nr-pill grid size-[1.6em] min-h-4 min-w-4 place-items-center rounded-[0.4em]">
      <Icon className="size-[70%]" />
    </span>
  ) : undefined

  const livePages = new Map(pages.map((page) => [page.pageId, page]))
  const heroSection = hero ? (sections.find((section) => section.key === hero.key) ?? sections.find((section) => section.pageId === hero.pageId)) : undefined
  const heroBuilt = !!hero && (livePages.get(hero.pageId)?.hasRendering ?? false) && !!heroSection
  const builtCount = pages.filter((page) => page.hasRendering).length
  const promise = sectioned ? (
    <Trans><NrCount><Plural value={parts.length} one="# part" other="# parts" /></NrCount> <Plural value={parts.length} one="becomes a web page." other="become web pages." /></Trans>
  ) : (
    <Trans><NrCount><Plural value={parts.length} one="# page" other="# pages" /></NrCount> <Plural value={parts.length} one="becomes a web page." other="become web pages." /></Trans>
  )
  const live = useBaseLive<Part>("storyboard", run, {
    promise,
    sub: run.phase === "running" ? <Trans>Each page shows up here once it is built.</Trans> : undefined,
    finishedHeadline: <Trans><NrCount>{t`${plural(builtCount, { one: "# page", other: "# pages" })}`}</NrCount> built.</Trans>,
    finishedLine: t`${plural(builtCount, { one: "# page built", other: "# pages built" })}`,
    finishedCount: builtCount,
    itemDone: (item) => livePages.get(item.pageId)?.hasRendering ?? false,
    result: heroBuilt
      ? ({ thumb, portrait }) => ({
          body: <BuiltBody bookLabel={bookLabel} section={heroSection} thumb={thumb} portrait={portrait} />,
          foot: (
            <FootLine>
              <Trans>As readers get it · you can edit it</Trans>
            </FootLine>
          ),
        })
      : undefined,
  })

  const model: NrStageModel<Part> = {
    live,
    heroItem: hero,
    hex,
    status: isPending ? "loading" : "ready",
    headline: promise,
    sub: <Trans>Layout: {strategyName}.</Trans>,
    hero: {
      footLines: 1,
      ratios: [heroRatio * 0.9, RATIO.built[1]],
      exampleTag: <ExampleTag icon={Icon ? <Icon className="size-[1.05em]" /> : undefined}>{t`Example layout`}</ExampleTag>,
      before: ({ thumb }) => ({
        body: <MatBody src={hero ? pageImage(bookLabel, hero.pageId, thumb) : undefined} />,
        foot: hero && (
          <FootLine>
            <Chip>{t`p. ${hero.pageNumber}`}</Chip>
            <span dir="auto" className="truncate">{hero.text}</span>
          </FootLine>
        ),
      }),
      after: ({ thumb }) => ({
        body: (
          <div className="absolute inset-0 grid place-items-center bg-muted/50 px-[1em] pt-[2.6em] pb-[1em] [container-type:size]">
            <div className="flex aspect-[16/10] flex-col overflow-hidden rounded-[0.5em] bg-card shadow-[0_10px_26px_-14px_rgba(0,0,0,0.5)] ring-1 ring-black/10" style={{ width: "min(100cqw, calc(100cqh * 1.6))" }}>
              <div className="flex h-[1.3em] shrink-0 items-center gap-[0.25em] border-b bg-muted px-[0.5em]">
                {[0, 1, 2].map((dot) => (
                  <span key={dot} className="size-[0.4em] rounded-full bg-muted-foreground/30" />
                ))}
              </div>
              <div key={layout?.id} className="grid min-h-0 flex-1 grid-cols-[55%_1fr] gap-[0.8em] p-[0.8em]">
                <div className="relative min-h-0 overflow-hidden rounded-[0.4em]">
                  <Mat src={picture.srcFor(Math.round(thumb * 0.6))} pad="3%" />
                </div>
                <p dir="auto" className="min-h-0 overflow-hidden text-[0.85em] leading-[1.5] text-foreground/85 [mask-image:linear-gradient(to_bottom,black_80%,transparent)]">
                  {hero?.text}
                </p>
              </div>
            </div>
          </div>
        ),
        foot: (
          <FootLine>
            {run.on && run.phase === "running" ? <Trans>Not built yet</Trans> : <Trans>Laid out when you run</Trans>}
          </FootLine>
        ),
      }),
    },
    items,
    count: isPending ? null : items.length,
    itemRatio: PAGE_TILE_RATIO,
    tileKind: "page",
    restLabel: sectioned ? t`The other ${plural(items.length, { one: "# part", other: "# parts" })}` : t`The other ${plural(items.length, { one: "# page", other: "# pages" })}`,
    renderItem: (item, { where, thumb }) => (
      <ThumbTile
        src={pageImage(bookLabel, item.pageId, thumb)}
        chip={t`p. ${item.pageNumber}`}
        mark={where === "strip" ? undefined : layoutMark}
        band={
          where === "strip" ? undefined : (
            <p dir="auto" className="line-clamp-2 h-[2.9em] shrink-0 px-[0.6em] pt-[0.35em] text-[0.9em] leading-[1.3] text-foreground/80">
              {item.text}
            </p>
          )
        }
      />
    ),
  }

  if (!isPending && pages.length === 0) return <>{fallback}</>
  return <NrCanvas model={model} concept={concept} />
}
