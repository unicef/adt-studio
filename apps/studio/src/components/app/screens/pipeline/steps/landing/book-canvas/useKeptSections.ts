import { useMemo } from "react"
import type { PageSummaryItem } from "@/api/client"
import { usePages } from "@/hooks/use-pages"

/** One section that will reach the reader (pruned sections are left out). */
export interface KeptSection {
  key: string
  pageId: string
  pageNumber: number
  sectionId: string
  sectionIndex: number
  sectionType: string
  isActivity: boolean
  textPreview: string
  renderingVersion: number | null
}

/**
 * Section text as a reader would read it: printed page numbers removed (on their own line or right after
 * the last sentence), PDF layout line breaks joined, paragraph breaks kept.
 */
export function cleanSectionText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .trim()
    .replace(/(?:\n\s*|(?<=[.!?…"”')\]])\s+)\d{1,3}$/, "")
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.replace(/\s*\n\s*/g, " ").replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n\n")
}

export function isSectionKept(page: PageSummaryItem, sectionIndex: number, isPruned: boolean): boolean {
  return !isPruned && !page.prunedSections.includes(sectionIndex)
}

/** Kept sections in reading order. */
export function keptSections(pages: readonly PageSummaryItem[]): KeptSection[] {
  return [...pages]
    .sort((a, b) => a.pageNumber - b.pageNumber)
    .flatMap((page) =>
      [...page.sections]
        .sort((a, b) => a.sectionIndex - b.sectionIndex)
        .filter((section) => isSectionKept(page, section.sectionIndex, section.isPruned))
        .map((section) => ({
          key: section.sectionId,
          pageId: page.pageId,
          pageNumber: page.pageNumber,
          sectionId: section.sectionId,
          sectionIndex: section.sectionIndex,
          sectionType: section.sectionType,
          isActivity: section.isActivity,
          textPreview: cleanSectionText(section.textPreview),
          renderingVersion: page.renderingVersion,
        })),
    )
}

/**
 * The book's kept sections and the counts every not-run screen quotes, from one place so all
 * stages agree ("11 sections on 11 pages").
 */
export function useKeptSections(bookLabel: string) {
  const query = usePages(bookLabel)
  const pages = query.data
  return useMemo(() => {
    const sections = keptSections(pages ?? [])
    return {
      pages: pages ?? [],
      sections,
      sectionCount: sections.length,
      pageCount: new Set(sections.map((section) => section.pageId)).size,
      isPending: query.isPending,
    }
  }, [pages, query.isPending])
}
