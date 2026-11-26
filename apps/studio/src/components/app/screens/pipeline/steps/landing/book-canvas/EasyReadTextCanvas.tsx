import { useMemo } from "react"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { TileBadge } from "./BuiltPagesWall"
import { TextBlocksCanvas, type TextSlot } from "./TextBlocksCanvas"
import { useTextBlocks } from "./useTextBlocks"
import type { KeptSection } from "./useKeptSections"

/** Easy Read's not-run canvas: each real text block (a "paragraph" on screen) beside the dashed slot its simpler version will fill. */
export function EasyReadTextCanvas({ bookLabel }: { bookLabel: string }) {
  const { t } = useLingui()
  const data = useTextBlocks(bookLabel)
  const slots = useMemo<TextSlot[]>(() => [{ key: "easy-read", header: t`Easy Read version` }], [t])

  // Text ids only tell the page, so a page tile shows its count only when the page is a single section.
  const sectionsPerPage = useMemo(() => {
    const counts = new Map<string, number>()
    for (const section of data.sections) counts.set(section.pageId, (counts.get(section.pageId) ?? 0) + 1)
    return counts
  }, [data.sections])

  const renderPageBadge = (section: KeptSection) => {
    if (sectionsPerPage.get(section.pageId) !== 1) return null
    const count = data.countByPageId.get(section.pageId)
    if (!count) return null
    return <TileBadge hex="var(--tint)">{t`${plural(count, { one: "# paragraph", other: "# paragraphs" })}`}</TileBadge>
  }

  return (
    <TextBlocksCanvas
      bookLabel={bookLabel}
      data={data}
      slots={slots}
      summary={t`${plural(data.total, { one: "# paragraph", other: "# paragraphs" })} on ${plural(data.pageCount, { one: "# page", other: "# pages" })}`}
      note={t`Each one is rewritten in short, simple sentences.`}
      renderPageBadge={renderPageBadge}
    />
  )
}
