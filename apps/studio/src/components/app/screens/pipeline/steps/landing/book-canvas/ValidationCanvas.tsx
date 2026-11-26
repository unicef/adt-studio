import { useMemo } from "react"
import { MessageSquare } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { STAGES } from "@/components/pipeline/stage-config"
import { BuiltPagesWall, TileBadge } from "./BuiltPagesWall"
import { LandingCanvasFrame } from "./LandingCanvasFrame"
import { NoBuiltPagesYet } from "./NoBuiltPagesYet"
import { useReviewerNotesByPage } from "./ValidationCanvas.helpers"
import { useKeptSections, type KeptSection } from "./useKeptSections"

const FALLBACK_HEX = "#059669"

/**
 * Accessibility check not-run canvas: the pages that will be built and checked, with the count of
 * reviewer notes (left in Preview) on the page they belong to.
 */
export function ValidationCanvas({ bookLabel }: { bookLabel: string }) {
  const { t } = useLingui()
  const hex = STAGES.find((stage) => stage.slug === "validation")?.hex ?? FALLBACK_HEX
  const { sections, sectionCount, pageCount, isPending } = useKeptSections(bookLabel)
  const notes = useReviewerNotesByPage(bookLabel)

  // A reviewed page id is a reader page: a section id, or a source page id (badge on its first kept section).
  const notesBySection = useMemo(() => {
    const counts = new Map<string, number>()
    const seenPages = new Set<string>()
    for (const section of sections) {
      let count = notes.byPage.get(section.sectionId) ?? 0
      if (!seenPages.has(section.pageId)) {
        seenPages.add(section.pageId)
        if (section.pageId !== section.sectionId) count += notes.byPage.get(section.pageId) ?? 0
      }
      if (count > 0) counts.set(section.key, count)
    }
    return counts
  }, [sections, notes.byPage])

  const empty = !isPending && sectionCount === 0
  const badge = (section: KeptSection) => {
    const count = notesBySection.get(section.key)
    if (!count) return null
    return (
      <TileBadge icon={MessageSquare} hex={hex}>
        {t`${plural(count, { one: "# note", other: "# notes" })}`}
      </TileBadge>
    )
  }

  return (
    <LandingCanvasFrame
      summary={
        empty
          ? undefined
          : t`${plural(pageCount, { one: "# page will be built and checked", other: "# pages will be built and checked" })}`
      }
      note={empty ? undefined : t`${plural(notes.total, { one: "# reviewer note", other: "# reviewer notes" })}`}
    >
      {empty ? <NoBuiltPagesYet /> : <BuiltPagesWall bookLabel={bookLabel} sections={sections} renderBadge={badge} />}
    </LandingCanvasFrame>
  )
}
