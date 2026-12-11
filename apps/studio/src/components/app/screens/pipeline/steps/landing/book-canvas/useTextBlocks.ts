import { useMemo } from "react"
import type { TextCatalogEntry } from "@/api/client"
import { useTextCatalog } from "@/components/app/screens/pipeline/steps/shared/queries"
import { getEntryCategory } from "@/components/pipeline/stages/languages/lib/catalog-entries"
import { useKeptSections, type KeptSection } from "./useKeptSections"

/** One piece of the book's page text, as the text-heavy stages (Easy Read, Languages) will rework it. */
export interface TextBlock {
  id: string
  pageId: string
  pageNumber: number
  text: string
}

/** Page text ids look like `pg001_n0003` (or `pg008009_n0014` for a spread); the page id is the part before `_`. */
const PAGE_TEXT_ID_RE = /^(pg\d+)_/

export function pageIdOfEntry(id: string): string | null {
  return PAGE_TEXT_ID_RE.exec(id)?.[1] ?? null
}

/**
 * Page text blocks in reading order. Image descriptions, glossary, quiz and Easy Read entries are left
 * out, and so are pages whose sections were all left out of the book.
 */
export function textBlocksOf(entries: readonly TextCatalogEntry[], sections: readonly KeptSection[]): TextBlock[] {
  const pageNumberById = new Map<string, number>()
  for (const section of sections) pageNumberById.set(section.pageId, section.pageNumber)
  // The catalog is the source of truth for authored element audio (develop's LanguageView).
  const authoredElementAudioIds = new Set(
    entries.filter((entry) => entry.locations?.some((location) => location.role === "element-audio")).map((entry) => entry.id),
  )
  const blocks: TextBlock[] = []
  for (const entry of entries) {
    if (getEntryCategory(entry.id, authoredElementAudioIds) !== "text") continue
    const pageId = pageIdOfEntry(entry.id)
    if (!pageId) continue
    const pageNumber = pageNumberById.get(pageId)
    if (pageNumber === undefined) continue
    const text = entry.text.trim()
    if (!text) continue
    blocks.push({ id: entry.id, pageId, pageNumber, text })
  }
  // Stable sort keeps the catalog's order within a page.
  return blocks.sort((a, b) => a.pageNumber - b.pageNumber)
}

/** The book's real text blocks from the text catalog, for the not-run Easy Read and Languages canvases. */
export function useTextBlocks(label: string) {
  const catalog = useTextCatalog(label)
  const kept = useKeptSections(label)
  const entries = catalog.data?.entries
  return useMemo(() => {
    const blocks = textBlocksOf(entries ?? [], kept.sections)
    const countByPageId = new Map<string, number>()
    for (const block of blocks) countByPageId.set(block.pageId, (countByPageId.get(block.pageId) ?? 0) + 1)
    return {
      blocks,
      total: blocks.length,
      pageCount: countByPageId.size,
      countByPageId,
      sections: kept.sections,
      isPending: catalog.isPending || kept.isPending,
    }
  }, [entries, kept.sections, kept.isPending, catalog.isPending])
}

export type TextBlocksData = ReturnType<typeof useTextBlocks>
