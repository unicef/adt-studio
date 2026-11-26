import { useMemo } from "react"
import { Hand } from "lucide-react"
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
