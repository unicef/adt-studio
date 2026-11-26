import { useMemo } from "react"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { Image } from "lucide-react"
import { BuiltPagesWall, TileBadge } from "./BuiltPagesWall"
import { LandingCanvasFrame } from "./LandingCanvasFrame"
import { useBookPictures, usePicturesSummary } from "./ImageWallCanvas"
import { useKeptSections } from "./useKeptSections"
import { NoSectionsMessage } from "./TocCanvas"

const CAPTIONS_HEX = "#0d9488"

/** Image descriptions, "Built pages" variant: the book's built pages, each badged with its picture count. */
export function CaptionsPagesWall({ bookLabel, note, noteKey }: { bookLabel: string; note?: string; noteKey?: string }) {
  const { t } = useLingui()
  const { sections, isPending } = useKeptSections(bookLabel)
  const { images, pageCount } = useBookPictures(bookLabel)
  const summary = usePicturesSummary(images.length, pageCount)
  const perSection = useMemo(() => {
    const counts = new Map<string, number>()
    for (const image of images) {
      const key = `${image.pageId}:${image.sectionIndex ?? 0}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return counts
  }, [images])

  return (
    <LandingCanvasFrame summary={summary} note={summary ? note : undefined} noteKey={noteKey}>
      {!isPending && sections.length === 0 ? (
        <NoSectionsMessage />
      ) : (
        <BuiltPagesWall
          bookLabel={bookLabel}
          sections={sections}
          renderBadge={(section) => {
            const count = perSection.get(`${section.pageId}:${section.sectionIndex}`) ?? 0
            return count > 0 ? (
              <TileBadge icon={Image} hex={CAPTIONS_HEX}>
                {t`${plural(count, { one: "# picture", other: "# pictures" })}`}
              </TileBadge>
            ) : null
          }}
        />
      )}
    </LandingCanvasFrame>
  )
}
