import { useMemo } from "react"
import { plural } from "@lingui/core/macro"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import { splitSentences } from "../../book-canvas/SpeechCanvas.helpers"
import { EmptyText } from "../../book-canvas/TextBlocksCanvas"
import { useTextBlocks } from "../../book-canvas/useTextBlocks"
import { useKeptSections, type KeptSection } from "../../book-canvas/useKeptSections"
import type { NrStageModel } from "../model"
import { useBaseLive, useFrozen, useNrRun, WhenYouRun } from "../live"
import { NrCanvas, type NrConcept } from "../NrCanvas"
import { Ghost } from "../parts/Ghost"
import { NrCount } from "../parts/Headline"
import { Chip } from "../parts/Tags"
import { TextTile } from "../parts/Tiles"
import { FootLine, PictureTextBody, pageImage, stageHex, isStorySection, RATIO, EM, TEXT_BOARD_RATIO, useHeroPicture } from "./shared"
import { ControlCallout, ReaderAside, ReaderDevice, ReaderPage, ReaderSwitch } from "../parts/ReaderDevice"
import { useBook } from "@/hooks/use-books"

const MAX_WORDS = 60

function words(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}

/** Easy Read: a real text block → the shape of its simpler version (bigger type, shorter lines). */
export function EasyReadNrCanvas({ bookLabel, concept }: { bookLabel: string; concept: NrConcept }) {
  const { t } = useLingui()
  const hex = stageHex("easy-read", "#c026d3")
  const data = useTextBlocks(bookLabel)

  const run = useNrRun("easy-read")
  const kept = useKeptSections(bookLabel)
  // F27: the hero and the board come from the kept sections (the pages summary, known first); the text
  // catalog only gives the headline count, inside a box that is already there.
  const pickedHero = useMemo<KeptSection | undefined>(() => {
    const withText = kept.sections.filter((section) => section.textPreview.trim())
    const candidates = withText.filter((section) => isStorySection(section) && words(section.textPreview) <= MAX_WORDS)
    return [...candidates].sort((a, b) => words(b.textPreview) - words(a.textPreview))[0] ?? withText[0]
  }, [kept.sections])
  // Frozen while a run is shown: a refetch must not re-pick the hero or reorder the tiles.
  const hero = useFrozen(pickedHero, run.on && !!pickedHero)
  // Story text first, so the board opens on real sentences rather than cover credits; the count is unchanged.
  const pickedItems = useMemo(() => {
    const rest = kept.sections.filter((section) => section.key !== hero?.key)
    return [...rest.filter(isStorySection), ...rest.filter((section) => !isStorySection(section))]
  }, [kept.sections, hero])
  const items = useFrozen(pickedItems, run.on && pickedItems.length > 0)
  const heroText = hero?.textPreview ?? ""
  const heroHasPicture = (kept.pages.find((page) => page.pageId === hero?.pageId)?.imageCount ?? 0) > 0
  const heroPicture = useHeroPicture(bookLabel, hero?.pageId)
  const { data: book } = useBook(bookLabel)
  const ghostLines = hero ? Math.min(9, Math.max(2, Math.round(splitSentences(heroText).length * 1.5))) : 3

  const promise = (
    <Trans><NrCount><Plural value={data.total} one="# piece of text" other="# pieces of text" /></NrCount> <Plural value={data.total} one="gets a simpler version." other="get a simpler version." /></Trans>
  )
  const live = useBaseLive<KeptSection>("easy-read", run, {
    promise,
    sub: run.phase === "running" ? <Trans>The simpler text shows up here at the end.</Trans> : undefined,
    finishedHeadline: <Trans><NrCount>{t`${plural(data.total, { one: "# piece of text", other: "# pieces of text" })}`}</NrCount> simplified.</Trans>,
    finishedLine: t`${plural(data.total, { one: "# piece of text simplified", other: "# pieces of text simplified" })}`,
  })

  const model: NrStageModel<KeptSection> = {
    live,
    heroItem: hero,
    hex,
    status: kept.isPending || data.isPending ? "loading" : data.total === 0 ? "empty" : "ready",
    headline: promise,
    sub: <Trans>Shorter sentences, simpler words.</Trans>,
    empty: <EmptyText />,
    hero: {
      footLines: 1,
      ratios: RATIO.splitText,
      ...EM.splitText,
      before: ({ thumb }) => ({
        body: (
          <PictureTextBody picture={heroHasPicture} src={hero ? pageImage(bookLabel, hero.pageId, thumb) : undefined}>
            <p dir="auto" className="text-[1.05em] leading-[1.6] text-foreground">
              {heroText}
            </p>
          </PictureTextBody>
        ),
        foot: hero && (
          <FootLine>
            <Chip>{t`p. ${hero.pageNumber}`}</Chip>
            {t`${words(heroText)} words`}
          </FootLine>
        ),
      }),
      after: ({ thumb }) => ({
        body: (
          <PictureTextBody picture={heroHasPicture} src={hero ? pageImage(bookLabel, hero.pageId, thumb) : undefined}>
            <Ghost lines={ghostLines} widths={[58, 44, 60, 50, 38, 56, 47, 60, 40]} gap="1.1em" className="text-[1.25em]" />
          </PictureTextBody>
        ),
        foot: (
          <FootLine>
            <WhenYouRun run={run} />
          </FootLine>
        ),
      }),
    },
    items,
    count: kept.isPending ? null : items.length,
    showcase: {
      kind: "reader",
      stage: ({ width, height }) => (
        <ReaderDevice
          width={width}
          height={height}
          title={book?.title || bookLabel}
          note={hero && t`Page ${hero.pageNumber} of your book, as readers will see it`}
          bar={<ReaderSwitch label={t`Easy Read`} on={false} />}
        >
          <ControlCallout>
            <Trans>Readers turn this on to read each paragraph in simpler words.</Trans>
          </ControlCallout>
          <ReaderPage picture={heroHasPicture && heroPicture.hasPicture !== false} src={heroPicture.srcFor(Math.round(width * 0.5))}>
            <p dir="auto" className="line-clamp-[8] text-[1.45em] leading-[1.55] text-zinc-900">
              {heroText}
            </p>
          </ReaderPage>
        </ReaderDevice>
      ),
      aside: (
        <ReaderAside title={<Trans>Readers can switch any page to simpler words.</Trans>}>
          <Trans>Shorter sentences, everyday words. You check each simpler paragraph next to the original before it goes out.</Trans>
        </ReaderAside>
      ),
    },
    itemRatio: TEXT_BOARD_RATIO,
    tileKind: "text",
    restLabel: t`The rest of the text · ${items.length} more`,
    renderItem: (item, { where }) => (
      <TextTile
        text={item.textPreview}
        chip={t`p. ${item.pageNumber}`}
        lines={3}
      />
    ),
  }

  return <NrCanvas model={model} concept={concept} />
}
