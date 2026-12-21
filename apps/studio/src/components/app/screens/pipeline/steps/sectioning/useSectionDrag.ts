import { useMemo, useState } from "react"
import type { PageSectioningSection } from "@adt/types"
import type { SectionDrag, SectionTreeEditorProps } from "@/components/section-tree-editor/SectionTreeEditor"
import { moveBetweenSections } from "@/components/pipeline/stages/sectioning/move-between-sections"

/**
 * Drag an element from one section's tree into another on the same page (develop #1376, issue #818). The page holds
 * the drag so every section's tree sees it; the move itself is develop's `moveBetweenSections`, and both changed
 * sections go into the page's edits together, so they save as one change.
 */
export function useSectionDrag(
  sections: PageSectioningSection[],
  changeSection: (next: PageSectioningSection[]) => void,
): NonNullable<SectionTreeEditorProps["pageDrag"]> {
  const [source, setSource] = useState<SectionDrag | null>(null)
  return useMemo(
    () => ({
      source,
      setSource,
      moveToSection: (from, sectionId, target) => {
        const moved = moveBetweenSections(sections, from, sectionId, target)
        if (moved === sections) return
        changeSection(moved.filter((section, index) => section !== sections[index]))
      },
    }),
    [source, sections, changeSection],
  )
}
