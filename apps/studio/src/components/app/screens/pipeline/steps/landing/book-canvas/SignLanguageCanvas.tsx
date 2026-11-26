import { useMemo } from "react"
import { Hand } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import type { SignLanguageVideo } from "@/api/client"
import { BuiltPagesWall, TileBadge } from "./BuiltPagesWall"
import { LandingCanvasFrame } from "./LandingCanvasFrame"
import { NoBuiltPagesYet } from "./NoBuiltPagesYet"
import { useKeptSections, type KeptSection } from "./useKeptSections"

/**
 * Sign language canvas: the built pages, each marked with whether a video is on it yet. Counts only the
 * sections the reader gets, so the number agrees with the other stages.
 */
export function SignLanguageCanvas({
  bookLabel,
  videos,
  hex,
}: {
  bookLabel: string
  videos: readonly SignLanguageVideo[]
  hex: string
}) {
  const { t } = useLingui()
  const { sections, sectionCount, isPending } = useKeptSections(bookLabel)

  const withVideo = useMemo(
    () => new Set(videos.flatMap((video) => (video.sectionId ? [video.sectionId] : []))),
    [videos],
  )
  const covered = useMemo(() => sections.filter((section) => withVideo.has(section.sectionId)).length, [sections, withVideo])

  const empty = !isPending && sectionCount === 0
  const badge = (section: KeptSection) =>
    withVideo.has(section.sectionId) ? (
      <TileBadge icon={Hand} hex={hex}>
        {t`Video`}
      </TileBadge>
    ) : (
      <TileBadge hex={hex} dashed>
        {t`No video`}
      </TileBadge>
    )

  return (
    <LandingCanvasFrame
      summary={
        empty
          ? undefined
          : t`${plural(sectionCount, { one: `${covered} of # section has a video`, other: `${covered} of # sections have a video` })}`
      }
    >
      {empty ? <NoBuiltPagesYet /> : <BuiltPagesWall bookLabel={bookLabel} sections={sections} renderBadge={badge} />}
    </LandingCanvasFrame>
  )
}
