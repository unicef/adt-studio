import { useContext, useMemo } from "react"
import { AudioLines, ImageOff } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import { pageHasPictures } from "@/components/app/screens/pipeline/canvas/StoryboardSectionsWall"
import { useKeptSections } from "../../book-canvas/useKeptSections"
import type { NrStageModel } from "../model"
import { NrOutcomeContext } from "../outcomeModel"
import { NrCanvas, type NrConcept } from "../NrCanvas"
import { Ghost } from "../parts/Ghost"
import { NrCount } from "../parts/Headline"
import { Chip } from "../parts/Tags"
import { Band, RingMark, ThumbTile } from "../parts/Tiles"
import { EmptyCard } from "../parts/EmptyCard"
import { useBaseLive, useFrozen, useNrRun } from "../live"
import { FootLine, MatBody, PAGE_TILE_RATIO, pageImage, sortedPages, stageHex, storyPageIds, useHeroPicture, RATIO } from "./shared"

interface PicturePage {
  key: string
  pageId: string
  pageNumber: number
}

const GHOST_LINES = { early: 1, middle: 2, advanced: 3 } as const

/** Image descriptions: one real picture → the same picture with its (future) description. */
export function CaptionsNrCanvas({
  bookLabel,
  concept,
  gradeLevel,
  gradeLabel,
}: {
  bookLabel: string
  concept: NrConcept
  gradeLevel: keyof typeof GHOST_LINES
  gradeLabel: string
}) {
  const { t } = useLingui()
  const hex = stageHex("captions", "#0d9488")
  const kept = useKeptSections(bookLabel)

  const run = useNrRun("captions")
  // FE04: a run that found nothing to describe shows the pages where Extract found pictures (and left them
  // out), so the canvas stays the book's real input instead of an empty message.
  const foundNothing = useContext(NrOutcomeContext).outcome?.kind === "nothing"
  const picked = useMemo(() => {
    const keptPageIds = new Set(kept.sections.map((section) => section.pageId))
    const story = storyPageIds(kept.sections)
    const withPictures = foundNothing
      ? sortedPages(kept.pages).filter((page) => page.imageCount > 0 || (page.filteredImageCount ?? 0) > 0)
      : sortedPages(kept.pages).filter((page) => keptPageIds.has(page.pageId) && pageHasPictures(page))
    const heroPage = withPictures.find((page) => story.has(page.pageId) && page.wordCount > 0) ?? withPictures[0]
    return {
      pages: withPictures,
      total: foundNothing ? withPictures.length : withPictures.reduce((sum, page) => sum + (page.keptImageCount ?? page.imageCount), 0),
      hero: heroPage,
      heroText: kept.sections.find((section) => section.pageId === heroPage?.pageId && section.textPreview)?.textPreview ?? "",
    }
  }, [kept.pages, kept.sections, foundNothing])
  // Frozen while a run is shown: a refetch must not re-pick the hero or reorder the tiles.
  const { pages, total, hero, heroText } = useFrozen(picked, run.on && !!picked.hero)
  const livePages = useMemo(() => new Map(kept.pages.map((page) => [page.pageId, page])), [kept.pages])

  const picture = useHeroPicture(bookLabel, hero?.pageId)
  const items = useMemo<PicturePage[]>(
    () => pages.filter((page) => page.pageId !== hero?.pageId).map((page) => ({ key: page.pageId, pageId: page.pageId, pageNumber: page.pageNumber })),
    [pages, hero],
  )

  const promise = (
    <Trans><NrCount><Plural value={total} one="# picture" other="# pictures" /></NrCount> <Plural value={total} one="gets a short description for screen readers." other="get a short description for screen readers." /></Trans>
  )
  const picturesText = t`${plural(total, { one: "# picture", other: "# pictures" })}`
  const heroDone = !!hero && (livePages.get(hero.pageId)?.hasCaptioning ?? false)
  const captions = picture.detail?.imageCaptioning?.captions ?? []
  const caption = captions.find((entry) => entry.imageId === picture.imageId) ?? captions[0]
  const live = useBaseLive<PicturePage>("captions", run, {
    promise,
    sub: run.phase === "running" ? <Trans>Each description shows up here when its page is done.</Trans> : undefined,
    finishedHeadline: <Trans><NrCount>{picturesText}</NrCount> described.</Trans>,
    finishedLine: t`${plural(total, { one: "# picture described", other: "# pictures described" })}`,
    itemDone: (item) => livePages.get(item.pageId)?.hasCaptioning ?? false,
    result:
      heroDone && caption
        ? ({ thumb }) => ({
            body: <MatBody src={picture.srcFor(thumb)} />,
            foot: (
              <>
                <FootLine className="font-semibold text-[color:var(--nr-ink)]">
                  <AudioLines className="size-[1.1em] shrink-0" strokeWidth={2.2} />
                  <Trans>Description</Trans>
                </FootLine>
                <p dir="auto" className="line-clamp-2 text-[0.9em] leading-[1.45] text-foreground">
                  {caption.decorative ? <Trans>Marked as decorative</Trans> : caption.caption}
                </p>
                <FootLine>
                  <Trans>{gradeLabel} grade · you can edit it</Trans>
                </FootLine>
              </>
            ),
          })
        : undefined,
  })

  const model: NrStageModel<PicturePage> = {
    live,
    heroItem: hero ? { key: hero.pageId, pageId: hero.pageId, pageNumber: hero.pageNumber } : undefined,
    hex,
    status: kept.isPending ? "loading" : total === 0 ? "empty" : "ready",
    headline: promise,
    sub: hero ? <Trans>Here is one from page {hero.pageNumber}, and what it gets.</Trans> : undefined,
    empty: (
      <EmptyCard
        icon={<ImageOff className="size-5" strokeWidth={1.8} />}
        title={t`No pictures to describe in this book`}
        body={t`Extract didn't keep any pictures, so there is nothing to describe. If the book does have pictures, check the picture settings in Extract and run it again.`}
      />
    ),
    hero: {
      footLines: 4,
      ratios: RATIO.picture,
      before: ({ thumb }) => ({
        body: <MatBody src={foundNothing && hero ? pageImage(bookLabel, hero.pageId, thumb) : picture.srcFor(thumb)} />,
        foot: (
          <>
            <FootLine className="text-foreground/80">
              <AudioLines className="size-[1.1em] shrink-0 text-muted-foreground" strokeWidth={2} />
              <Trans>A screen reader says only "image".</Trans>
            </FootLine>
            {hero && (
              <FootLine>
                <Chip>{t`p. ${hero.pageNumber}`}</Chip>
                <span dir="auto" className="truncate">{heroText}</span>
              </FootLine>
            )}
          </>
        ),
      }),
      after: ({ thumb }) => ({
        body: <MatBody src={picture.srcFor(thumb)} />,
        foot: (
          <>
            <FootLine className="font-semibold text-[color:var(--nr-ink)]">
              <AudioLines className="size-[1.1em] shrink-0" strokeWidth={2.2} />
              <Trans>Description</Trans>
            </FootLine>
            <Ghost key={gradeLevel} lines={GHOST_LINES[gradeLevel]} widths={[100, 92, 70]} gap="0.4em" />
            <FootLine>
              {run.on && run.phase === "running" ? <Trans>{gradeLabel} grade · not written yet</Trans> : <Trans>{gradeLabel} grade · written when you run</Trans>}
            </FootLine>
          </>
        ),
      }),
    },
    items,
    count: kept.isPending ? null : items.length,
    itemRatio: PAGE_TILE_RATIO,
    tileKind: "page",
    restLabel: t`Pictures on the other ${plural(items.length, { one: "# page", other: "# pages" })}`,
    renderItem: (item, { where, thumb }) => (
      <ThumbTile
        src={pageImage(bookLabel, item.pageId, thumb)}
        chip={t`p. ${item.pageNumber}`}
        mark={where === "map" ? undefined : <RingMark />}
        band={
          where === "map" ? (
            <Band>
              <AudioLines className="size-[1.1em] shrink-0" strokeWidth={2.2} />
              <Ghost />
            </Band>
          ) : undefined
        }
      />
    ),
  }

  return <NrCanvas model={model} concept={concept} />
}
