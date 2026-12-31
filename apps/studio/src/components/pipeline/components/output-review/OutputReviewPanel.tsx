import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { AlertCircle, ChevronDown, ChevronRight, ChevronUp } from "lucide-react"
import type { CatalogConflict, OutputStatus } from "@adt/types"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import { getEntryCategory } from "../../stages/languages/lib/catalog-entries"
import { ReviewActions } from "./ReviewActions"
import { ReviewRow } from "./ReviewRow"
import { identityKey, needsAttention } from "./review-plan"
import { reviewStatus } from "./review-status"

function ReviewFilter({ label, all, value, options, onChange, format }: {
  label: string
  all: string
  value: string
  options: (string | { value: string; label: string })[]
  onChange: (value: string) => void
  format?: (value: string) => string
}) {
  // Radix reserves the empty string. Prefix real values so even an ID of "all" stays distinct.
  return (
    <Select value={value ? `id:${value}` : "all"} onValueChange={(key) => onChange(key === "all" ? "" : key.slice(3))}>
      <SelectTrigger aria-label={label} className="h-8 w-auto gap-2 px-2 text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{all}</SelectItem>
        {options.map((option) => {
          const key = typeof option === "string" ? option : option.value
          const text = typeof option === "string" ? format?.(option) ?? option : option.label
          return <SelectItem key={key} value={`id:${key}`}>{text}</SelectItem>
        })}
      </SelectContent>
    </Select>
  )
}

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

/** `onCollapsedChange` opts the box into collapsing; without it the box is
 * always full. Collapsing is presentation only: the full box stays mounted
 * (hidden) so a bulk action in flight, its result and its errors are unchanged. */
export function OutputReviewPanel({ bookLabel, outputs, catalog, conflicts = [], disclosure, renderDetail, defaultOpen = false, collapsed: collapsedPreference = false, onCollapsedChange }: {
  bookLabel: string; outputs: OutputStatus[]; catalog: OutputStatus[]; disclosure: boolean
  defaultOpen?: boolean
  collapsed?: boolean
  onCollapsedChange?: (collapsed: boolean) => void
  conflicts?: CatalogConflict[]
  renderDetail: (output: OutputStatus) => ReactNode
}) {
  const { t, i18n } = useLingui()
  const [open, setOpen] = useState(defaultOpen)
  const [category, setCategory] = useState("")
  const [language, setLanguage] = useState("")
  const [status, setStatus] = useState("")
  const [page, setPage] = useState("")
  const [section, setSection] = useState("")
  const id = useId()
  const fullId = useId()
  const collapsed = !!onCollapsedChange && collapsedPreference
  const collapseButton = useRef<HTMLButtonElement>(null)
  const reviewButton = useRef<HTMLButtonElement>(null)
  // Keyboard focus follows the control the user just used to its counterpart;
  // a box that merely mounts collapsed (or resets) never takes focus. A layout
  // effect, so focus never rests on the just-hidden button for a painted frame.
  const moveFocus = useRef(false)
  useLayoutEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    ;(collapsed ? reviewButton : collapseButton).current?.focus()
  }, [collapsed])
  const clearFilters = () => { setCategory(""); setLanguage(""); setStatus(""); setPage(""); setSection("") }
  // Filters are kept across a collapse: clearing them would change the scope
  // key and so dismiss a pending Replace confirmation in the hidden box.
  const setCollapsed = (value: boolean) => {
    moveFocus.current = true
    onCollapsedChange?.(value)
  }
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
  const categoryLabel = (value: string) => value === "glossary" ? t`Glossary` : value === "quizzes" ? t`Quizzes` : value === "captions" ? t`Captions` : value === "easy-read" ? t`Easy Read` : value === "answers" ? t`Answers` : t`Page text`
  const languageLabel = (value: string) => {
    try { return new Intl.DisplayNames([i18n.locale || "en"], { type: "language" }).of(value) ?? value } catch { return value }
  }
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
  const filtered = !!(category || language || status || page || section)
  const count = visible.length + visibleConflicts.length
  // The collapsed row always shows the stage's whole count, matching the
  // sidebar, whatever filters this window holds and however it was collapsed.
  const total = affected.length + conflicts.length
  // One message for both rows, so the catalogs hold a single string.
  const attention = (count: number) => t`Items needing attention: ${count}`
  if (!affected.length && !conflicts.length) return null
  const heading = <div className="space-y-1.5">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <AlertCircle className="h-4 w-4 text-amber-600" />
      <span className="text-sm font-medium">{attention(count)}</span>
      <span className="text-xs text-muted-foreground">{filtered ? t`Filtered items` : t`Across this book`}</span>
    </div>
    <div role="group" aria-label={t`Issue types`} className="flex flex-wrap gap-1">
      {issues.map((issue) => <button key={issue.value} type="button" aria-pressed={status === issue.value}
        title={issue.description} disabled={!issue.count && status !== issue.value}
        onClick={() => { setStatus(status === issue.value ? "" : issue.value); setOpen(true) }}
        className={cn("inline-flex items-center gap-1.5 rounded-full border border-transparent px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40",
          status === issue.value ? "border-border bg-muted text-foreground" : issue.count > 0 && "bg-muted/50")}>
        {issue.label}<span className="tabular-nums">{issue.count}</span>
      </button>)}
    </div>
  </div>
  const detailsButton = <>
    <Button size="sm" variant="ghost" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={id}>
      {open ? t`Hide details` : t`Review items`}{open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
    </Button>
    {onCollapsedChange && <Button ref={collapseButton} size="sm" variant="ghost" onClick={() => setCollapsed(true)} aria-expanded aria-controls={fullId}>
      {t`Collapse`}<ChevronUp className="h-3.5 w-3.5" />
    </Button>}
  </>
  // min-w-0: long item text must never widen a flex/grid parent (dialog, page).
  return <section className="my-2 min-w-0 rounded-lg border bg-background" aria-label={t`Content updates`}>
    {collapsed && <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
      <div className="flex items-center gap-2">
        <AlertCircle className="h-4 w-4 text-amber-600" />
        <span className="text-sm font-medium">{attention(total)}</span>
      </div>
      <Button ref={reviewButton} size="sm" variant="ghost" onClick={() => setCollapsed(false)} aria-expanded={false} aria-controls={fullId}>
        {t`Review`}<ChevronRight className="h-3.5 w-3.5" />
      </Button>
    </div>}
    <div id={fullId} hidden={collapsed}>
    {disclosure ? <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">{heading}{detailsButton}</div>
      : <ReviewActions scopeKey={`${category}|${language}|${status}|${page}|${section}`} bookLabel={bookLabel} outputs={visible} catalog={catalog} filtered={filtered} heading={heading} detailsButton={detailsButton} />}
    {open && <div id={id} className="border-t">
      <div className="flex flex-wrap items-center gap-2 border-b bg-muted/20 px-3 py-2 text-xs">
        <ReviewFilter label={t`Content type`} all={t`All content`} value={category} options={categories} format={categoryLabel} onChange={setCategory} />
        <ReviewFilter label={t`Language`} all={t`All languages`} value={language} options={languages} format={languageLabel} onChange={setLanguage} />
        <ReviewFilter label={t`Page`} all={t`All pages`} value={page} options={pages} onChange={(next) => { setPage(next); setSection("") }} />
        <ReviewFilter label={t`Section`} all={t`All sections`} value={section} options={sections} onChange={setSection} />
        <ReviewFilter label={t`Status`} all={t`All issues`} value={status} options={issues} onChange={setStatus} />
        {filtered && <Button size="sm" variant="ghost" onClick={clearFilters}>{t`Clear filters`}</Button>}
      </div>
      <div className="max-h-72 divide-y overflow-auto">
        {visibleConflicts.map(({ id, pageIds }) => <div key={id} role="alert" className="space-y-1 px-3 py-2 text-xs">
          <p className="font-medium">{t`Duplicate source ID: ${id}`}</p>
          <p>{t`Different texts share this ID. The first text in reading order is used. Give different content distinct IDs in the source.`}</p>
          <p className="font-mono text-muted-foreground">{pageIds.join(", ")}</p>
        </div>)}
        {visible.map((output) => <ReviewRow key={identityKey(output.identity)} output={output} category={categoryLabel(group(output))} language={output.identity.language && languageLabel(output.identity.language)}>{renderDetail(output)}</ReviewRow>)}
        {!visible.length && !visibleConflicts.length && <p className="px-3 py-5 text-sm text-muted-foreground">{t`No items need attention with these filters.`}</p>}
      </div>
    </div>}
    </div>
  </section>
}
