import { useMemo } from "react"
import { Hand, Play } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { SignLanguageVideo } from "@/api/client"
import { cn } from "@/lib/utils"
import { NoBuiltPagesYet } from "../../book-canvas/NoBuiltPagesYet"
import { useKeptSections, type KeptSection } from "../../book-canvas/useKeptSections"
import type { NrStageModel } from "../model"
import { NrCanvas, type NrConcept } from "../NrCanvas"
import { NrCount } from "../parts/Headline"
import { Chip, NowTag } from "../parts/Tags"
import { BuiltTile, RingMark } from "../parts/Tiles"
import { BuiltBody } from "./Built"
import { BUILT_TILE_RATIO, FootLine, isStorySection, stageHex, RATIO } from "./shared"
import { PageThumb } from "@/components/app/screens/pipeline/canvas/PageThumb"
import { useBook } from "@/hooks/use-books"
import { thumbBucket } from "../fitGrid"
import { ReaderAside, ReaderDevice, ReaderSwitch } from "../parts/ReaderDevice"

/** The picture-in-picture video slot on a built page: dashed when still to add, solid when there is one. */
function VideoSlot({ has }: { has: boolean }) {
  return (
    <span
      className={cn(
        "absolute right-[4%] bottom-[6%] grid aspect-[4/3] w-[24%] place-items-center rounded-[0.4em] text-[color:var(--nr-ink)]",
        has ? "nr-pill" : "nr-dashed",
      )}
    >
      <Hand className="size-[30%]" strokeWidth={2} />
    </span>
  )
}

/** Sign language: a built page → the same page with the video slot readers will see. */
export function SignLanguageNrCanvas({ bookLabel, concept, videos }: { bookLabel: string; concept: NrConcept; videos: readonly SignLanguageVideo[] }) {
  const { t } = useLingui()
  const hex = stageHex("sign-language", "#0891b2")
  const { sections, sectionCount, isPending } = useKeptSections(bookLabel)
  const withVideo = useMemo(() => new Set(videos.flatMap((video) => (video.sectionId ? [video.sectionId] : []))), [videos])
  const covered = sections.filter((section) => withVideo.has(section.sectionId)).length
  const hero = useMemo<KeptSection | undefined>(
    () => sections.find((section) => isStorySection(section) && !withVideo.has(section.sectionId)) ?? sections[0],
    [sections, withVideo],
  )
  const heroHas = !!hero && withVideo.has(hero.sectionId)
  const items = useMemo(() => sections.filter((section) => section.key !== hero?.key), [sections, hero])
  const coverText = t`${covered} of ${plural(sectionCount, { one: "# part", other: "# parts" })}`

  const { data: book } = useBook(bookLabel)

  const model: NrStageModel<KeptSection> = {
    hex,
    status: isPending ? "loading" : sectionCount === 0 ? "empty" : "ready",
    headline: <Trans><NrCount>{coverText}</NrCount> have a sign language video.</Trans>,
    sub: <Trans>Each video plays in a corner of its page.</Trans>,
    empty: <NoBuiltPagesYet />,
    hero: {
      footLines: 1,
      ratios: RATIO.built,
      before: ({ thumb, portrait }) => ({
        body: <BuiltBody bookLabel={bookLabel} section={hero} thumb={thumb} portrait={portrait} />,
        foot: hero && (
          <FootLine>
            <Chip>{t`p. ${hero.pageNumber}`}</Chip>
            <Trans>As readers get it</Trans>
          </FootLine>
        ),
      }),
      exampleTag: heroHas ? <NowTag>{t`Has a video`}</NowTag> : undefined,
      after: ({ thumb, portrait }) => ({
        body: <BuiltBody bookLabel={bookLabel} section={hero} thumb={thumb} portrait={portrait} overlay={<VideoSlot has={heroHas} />} />,
        foot: (
          <FootLine className="text-[color:var(--nr-ink)]">
            <Hand className="size-[1em] shrink-0" strokeWidth={2.2} />
            {heroHas ? t`Has a video` : <Trans>The video you add goes here</Trans>}
          </FootLine>
        ),
      }),
    },
    items,
    count: isPending ? null : items.length,
    // Lab `nrart` showcase: the built page on a tablet, with the signer's video in its corner.
    showcase: {
      kind: "reader",
      stage: ({ width, height, dpr }) => (
        <ReaderDevice
          width={width}
          height={height}
          title={book?.title || bookLabel}
          note={hero && t`Page ${hero.pageNumber} of your book, as readers will see it`}
          bar={<ReaderSwitch label={t`Sign language`} />}
        >
          {hero && (
            <PageThumb
              label={bookLabel}
              pageId={hero.pageId}
              sectionIndex={hero.sectionIndex}
              cacheKey={hero.renderingVersion}
              shotWidth={Math.min(1600, thumbBucket(width, dpr))}
              viewport="desktop"
              fit="contain"
              className="absolute inset-0 size-full rounded-none border-0"
            />
          )}
          <div
            className={cn(
              "absolute right-[1.2em] bottom-[1.2em] flex aspect-[4/3] w-[26%] flex-col items-center justify-center gap-[0.4em] rounded-[0.8em] text-center",
              heroHas
                ? "bg-zinc-900 text-white shadow-[0_12px_28px_-12px_rgba(0,0,0,0.6)]"
                : "border-2 border-dashed border-[color:var(--nr-hex)] bg-[color:color-mix(in_oklab,var(--nr-hex)_8%,white)] text-[color:var(--nr-hex)]",
            )}
          >
            {heroHas ? <Play aria-hidden className="size-[2em]" fill="currentColor" strokeWidth={0} /> : <Hand aria-hidden className="size-[2em]" strokeWidth={2} />}
            <span className="px-[0.8em] text-[0.85em] leading-[1.3] font-semibold">{heroHas ? t`Sign language video` : t`The video you add plays here`}</span>
          </div>
        </ReaderDevice>
      ),
      aside: (
        <ReaderAside title={<Trans>Deaf readers can watch each part signed.</Trans>}>
          <Trans>You add one video per part. It plays in a corner of the page, beside the text.</Trans>
        </ReaderAside>
      ),
    },
    itemRatio: BUILT_TILE_RATIO,
    tileKind: "built",
    restLabel: t`The other ${plural(items.length, { one: "# part", other: "# parts" })}`,
    renderItem: (item, { thumb }) => (
      <BuiltTile
        bookLabel={bookLabel}
        section={item}
        thumb={thumb}
        mark={
          withVideo.has(item.sectionId) ? (
            <span className="nr-pill grid size-[1.5em] min-h-4 min-w-4 place-items-center rounded-full">
              <Hand className="size-[60%]" strokeWidth={2.4} />
            </span>
          ) : (
            <RingMark />
          )
        }
      />
    ),
  }

  return <NrCanvas model={model} concept={concept} />
}
