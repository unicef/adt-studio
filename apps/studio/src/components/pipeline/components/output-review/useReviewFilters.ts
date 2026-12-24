import { useMemo, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import type { CatalogConflict, OutputStatus } from "@adt/types"
import { getEntryCategory } from "../../stages/languages/lib/catalog-entries"
import { needsAttention } from "./review-plan"
import { reviewStatus } from "./review-status"

// Older projections expose only flat memberships. A single page is unambiguous;
// for multiple pages, keep page-only/section-only filtering but never invent pairs.
function sectionsOnPage(output: OutputStatus | CatalogConflict, page: string): string[] {
  if (!page) return output.sectionIds
  if (output.locations) return output.locations.flatMap((location) => location.pageId === page && location.sectionId ? [location.sectionId] : [])
  return output.pageIds.length === 1 && output.pageIds[0] === page ? output.sectionIds : []
}
function matchesLocation(output: OutputStatus | CatalogConflict, page: string, section: string): boolean {
  return (!page || output.pageIds.includes(page)) && (!section || sectionsOnPage(output, page).includes(section))
}

/** What needs attention, how many of each issue, and the filters over it: the classic box and the Export window's list. */
export function useReviewFilters({ outputs, catalog, conflicts }: { outputs: OutputStatus[]; catalog: OutputStatus[]; conflicts: CatalogConflict[] }) {
  const { t } = useLingui()
  const [category, setCategory] = useState("")
  const [language, setLanguage] = useState("")
  const [status, setStatus] = useState("")
  const [page, setPage] = useState("")
  const [section, setSection] = useState("")
  // The catalog statuses carry the source locations, including the
  // `element-audio` role; that is the artifact-aware signal for grouping.
  const authoredElementAudioIds = useMemo(
    () =>
      new Set(
        catalog
          .filter((item) => item.locations?.some((location) => location.role === "element-audio"))
          .map((item) => item.identity.id),
      ),
    [catalog],
  )
  const affected = outputs.filter(needsAttention)
  const group = (output: OutputStatus) => output.group ?? getEntryCategory(output.identity.id, authoredElementAudioIds)
  const categories = [...new Set([...affected.map(group), ...conflicts.map((item) => getEntryCategory(item.id, authoredElementAudioIds))])].sort()
  const languages = [...new Set(affected.flatMap((output) => output.identity.language ? [output.identity.language] : []))].sort()
  const pages = [...new Set([...affected, ...conflicts].flatMap((output) => output.pageIds))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const sections = [...new Set([...affected, ...conflicts].flatMap((output) => sectionsOnPage(output, page)))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const scoped = affected.filter((output) => (!category || group(output) === category) && (!language || output.identity.language === language) &&
    matchesLocation(output, page, section))
  const scopedConflicts = conflicts.filter((item) => (!category || getEntryCategory(item.id, authoredElementAudioIds) === category) &&
    matchesLocation(item, page, section))
  const issues = [
    { value: "update", label: t`Out of sync`, description: t`Generated content needs updating.` },
    { value: "review", label: t`Needs review`, description: t`Decide whether to keep or replace protected content.` },
    { value: "warning", label: t`Warnings`, description: t`A linked source or speech preparation needs attention.` },
    { value: "missing", label: t`Missing`, description: t`Content has not been generated or is unavailable.` },
  ].map((issue) => ({ ...issue, count: scoped.filter((output) => reviewStatus(output) === issue.value).length + (issue.value === "warning" ? scopedConflicts.length : 0) }))
  const visible = scoped.filter((output) => !status || reviewStatus(output) === status)
  const visibleConflicts = !status || status === "warning" ? scopedConflicts : []
  return {
    category, language, status, page, section,
    setCategory, setLanguage, setStatus, setSection,
    setPage: (value: string) => { setPage(value); setSection("") },
    clear: () => { setCategory(""); setLanguage(""); setStatus(""); setPage(""); setSection("") },
    filtered: !!(category || language || status || page || section),
    group, categories, languages, pages, sections, issues, visible, visibleConflicts,
    count: visible.length + visibleConflicts.length,
    /** The whole count, whatever is filtered. */
    total: affected.length + conflicts.length,
  }
}
