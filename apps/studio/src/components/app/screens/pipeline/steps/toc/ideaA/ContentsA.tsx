import { SourceGenerationNotice } from "@/components/pipeline/components/SourceGenerationNotice"
import { DraftConflict } from "@/components/pipeline/components/DraftConflict"
import { AuthorshipBadge } from "@/components/pipeline/components/AuthorshipBadge"
import { useCallback, useEffect, useMemo, useState } from "react"
import { BookOpen, Plus, RefreshCw } from "lucide-react"
import { toast } from "sonner"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { TocEntry, TocGenerationOutput, TocSection } from "@/api/client"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { cn } from "@/lib/utils"
import { usePageAspect } from "../../../shared/usePageAspect"
import { NoMatches } from "../../shared/list/NoMatches"
import { OneRowShell } from "../../shared/pagebypage/OneRowShell"
import { HeaderButton } from "../../shared/pagebypage/headerFold"
import type { FilterChip } from "../../shared/pagebypage/FilterChips"
import { PAGE_PICKER } from "../../shared/pagebypage/PageGroup"
import { ResultsStatusRow } from "../../shared/results/ResultsStatusRow"
import { StepVersionPicker } from "../../shared/StepVersionPicker"
import type { StepProps } from "../../shared/types"
import type { StageSurface } from "../../shared/useStageSurface"
import { tocVersionDiff } from "../../shared/versionDiffs"
import type { TocEdits } from "../useTocEdits"
import { ContentsPages } from "./ContentsPages"
import { OutlineSkeleton } from "./ContentsSkeleton"
import { rememberEntryCount } from "./entryMemory"
import { hasAmbiguousEntries } from "../tocRows"
import { entriesByPage, entryPageNumber, firstSectionOn, visibleEntries, type ContentsChip } from "./contentsRows"
import { OutlineRow } from "./OutlineRow"

/**
 * Table of contents · A (Design source 10839:4660, pages view 10858:4674; picked 11 Dec): one header row, the
 * contents as the reader will see them (titles by level, dotted leaders, the page each opens on), edited in
 * place. "Show pages" puts the outline beside the book's pages: each page has a bookmark tab for the entry that
 * opens there, and "Change page" points the open entry at another page. Every change saves on its own.
 */
export function ContentsA({
  stepProps,
  surface,
  loading,
  edits,
  doc,
  sections,
  sectionsLoading,
  locked: running,
}: {
  stepProps: StepProps
  surface: StageSurface
  loading: boolean
  edits: TocEdits
  doc: TocGenerationOutput | null | undefined
  sections: readonly TocSection[]
  sectionsLoading: boolean
  /** The stage is running: the last contents stay visible, read-only; Add entry and the row tools are hidden. */
  locked: boolean
}) {
  const { label, plugin, pages } = stepProps
  const { t } = useLingui()
  const entries = edits.items
  // As develop's TocView: a document whose chapters can't be told apart, or a clash that needs one whole side, can't
  // be edited until it is settled. An earlier version can still be restored.
  const ambiguous = hasAmbiguousEntries(doc)
  const wholeConflict = edits.conflict?.paths.includes("/entries") ?? false
  const locked = running || ambiguous || wholeConflict
  // How many entries the contents has, for its placeholder the next time it loads (`entryMemory`).
  useEffect(() => {
    if (!loading) rememberEntryCount(label, entries.length)
  }, [loading, label, entries.length])
  const [search, setSearch] = useState("")
  const [chip, setChip] = useState<ContentsChip | null>(null)
  const [view, setView] = useState<"outline" | "pages">("outline")
  const [editing, setEditing] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [fresh, setFresh] = useState<string | null>(null)
  const [lastKey, setLastKey] = useState<string | null>(null)
  // Entries changed since the screen opened: the saved document keeps no "edited" mark (ledger B26).
  const [touched, setTouched] = useState<ReadonlySet<string>>(() => new Set())
  const aspect = usePageAspect(label, pages)

  const sectionPages = useMemo(() => (sectionsLoading ? null : new Map(sections.map((section) => [section.sectionId, section.pageNumber]))), [sections, sectionsLoading])
  const pageOf = useCallback((entry: TocEntry) => entryPageNumber(entry, sectionPages), [sectionPages])
  const isEdited = useCallback((entry: TocEntry) => touched.has(entry.id) || edits.editedKeys.has(entry.id), [touched, edits.editedKeys])
  const hasPage = useCallback((entry: TocEntry) => pageOf(entry) !== null, [pageOf])
  const shown = useMemo(() => visibleEntries(entries, { chip, search, isEdited, hasPage }), [entries, chip, search, isEdited, hasPage])
  const byPage = useMemo(() => entriesByPage(entries, sectionPages ?? new Map()), [entries, sectionPages])
  const counts = useMemo(() => ({ edited: entries.filter(isEdited).length, nopage: sectionPages ? entries.filter((entry) => !hasPage(entry)).length : undefined }), [entries, isEdited, hasPage, sectionPages])
  const sectionPagesSet = useMemo(() => new Set(sections.map((section) => section.pageNumber)), [sections])
  const editingEntry = editing ? (entries.find((entry) => entry.id === editing) ?? null) : null

  // An entry that leaves the list (removed, filtered out) is no longer open, and a run that starts closes it:
  // while the contents are written again they are read only, with no row menus (Re-running, 10933:8974).
  useEffect(() => {
    if (editing && (locked || !entries.some((entry) => entry.id === editing))) {
      setEditing(null)
      setPicking(false)
    }
  }, [editing, entries, locked])


  const change = (id: string, apply: () => void) => {
    setTouched((current) => new Set(current).add(id))
    setLastKey(id)
    apply()
  }
  const open = (id: string | null) => {
    setEditing(id)
    setFresh(null)
    if (!id) setPicking(false)
  }
  const add = (afterId: string | null, level: number) => {
    setSearch("")
    setChip(null)
    const id = edits.addAfter(afterId, level)
    setTouched((current) => new Set(current).add(id))
    setEditing(id)
    setFresh(id)
    setLastKey(id)
  }
  const remove = (entry: TocEntry) => {
    const index = entries.findIndex((candidate) => candidate.id === entry.id)
    const before = index > 0 ? entries[index - 1].id : null
    setLastKey(null)
    edits.remove(entry.id)
    toast(t`“${entry.title}” deleted`, {
      action: {
        label: t`Undo`,
        onClick: () => edits.insert(entry, before),
      },
    })
  }
  const pick = (pageNumber: number) => {
    if (!editingEntry) return
    const section = firstSectionOn(pageNumber, sections)
    if (!section) return
    change(editingEntry.id, () => edits.update(editingEntry.id, { sectionId: section.sectionId, href: section.href }))
    setPicking(false)
  }

  const versionDiff = useMemo(() => tocVersionDiff(t), [t])
  const chips: FilterChip<ContentsChip>[] = [
    { value: "edited", label: t`Edited by you`, count: loading ? undefined : counts.edited },
    { value: "nopage", label: t`No page yet`, count: loading ? undefined : counts.nopage, tone: "attention" },
  ]
  const lastAfter = editing ?? entries[entries.length - 1]?.id ?? null
  const lastLevel = (editingEntry ?? entries[entries.length - 1])?.level ?? 1

  const rows = (compact: boolean) =>
    shown.map((entry) => (
      <OutlineRow
        key={entry.id}
        entry={entry}
        page={pageOf(entry)}
        edited={isEdited(entry)}
        editing={entry.id === editing}
        compact={compact}
        locked={locked}
        selectTitle={entry.id === fresh}
        saved={lastKey === entry.id && (!!edits.lastChange || edits.saving)}
        saving={lastKey === entry.id && edits.saving}
        failed={lastKey === entry.id && !!edits.saveError && !edits.conflict}
        onRetry={() => void edits.save().catch(() => undefined)}
        onUndo={edits.lastChange?.undo}
        onEdit={() => open(entry.id)}
        onDone={() => open(null)}
        onTitle={(title) => change(entry.id, () => edits.update(entry.id, { title }))}
        onShift={(delta) => change(entry.id, () => edits.shift(entry.id, delta))}
        onRemove={() => remove(entry)}
        onAddBelow={() => add(entry.id, entry.level)}
        onChangePage={() => {
          setEditing(entry.id)
          setView("pages")
          setPicking(true)
        }}
      />
    ))

  let outline
  if (loading) outline = <OutlineSkeleton label={label} />
  else if (shown.length === 0)
    outline = (
      <NoMatches
        query={search}
        noun={t`entries`}
        total={entries.length}
        filtered={chip !== null}
        reason={chip === "edited" ? t`You haven't changed any entry yet.` : chip === "nopage" ? t`Every entry opens on a page.` : undefined}
        onClear={() => {
          setSearch("")
          setChip(null)
        }}
      />
    )
  else outline = <ul aria-label={t`Table of contents`}>{rows(view === "pages")}</ul>

  return (
    <OneRowShell
      stepProps={stepProps}
      header={{
        title: getStageLabelI18n("toc"),
        count: loading ? undefined : t`${plural(entries.length, { one: "# entry", other: "# entries" })}`,
        help: {
          title: t`How the table of contents works`,
          body: t`These titles become the book's menu. Click one to rename it or change its level. Show pages to see where each one opens and to point it at another page. Every change saves on its own as a new version.`,
        },
        // E1 (board card 12): the lasting mark when the saved contents is not the AI's (develop's badge).
        picker: doc && doc.source !== "ai" ? <AuthorshipBadge source={doc.source} /> : undefined,
        chips: { options: chips, value: chip, onChange: setChip, ariaLabel: t`Show entries` },
        search: { value: search, onChange: setSearch, placeholder: t`Search entries`, matches: search.trim() ? { shown: shown.length, total: entries.length } : undefined },
        searchWidth: 200,
        actions: (
          <>
            <HeaderButton
              icon={BookOpen}
              tip={view === "pages" ? t`Back to outline` : t`Show pages`}
              onClick={() => {
                setView(view === "pages" ? "outline" : "pages")
                setPicking(false)
              }}
              className={cn(view === "pages" && "border-foreground")}
              aria-pressed={view === "pages"}
            >
              {view === "pages" ? <Trans>Back to outline</Trans> : <Trans>Show pages</Trans>}
            </HeaderButton>
            {!locked && (
              <HeaderButton icon={Plus} main tip={t`Add entry`} onClick={() => add(lastAfter, lastLevel)} disabled={loading}>
                <Trans>Add entry</Trans>
              </HeaderButton>
            )}
          </>
        ),
        rerun: (
          <HeaderButton icon={RefreshCw} tip={t`Build again`} onClick={surface.retry.run} disabled={!surface.retry.canRun}>
            <Trans>Build again</Trans>
          </HeaderButton>
        ),
        after: (
          <StepVersionPicker
            label={label}
            step="toc-generation"
            currentVersion={doc?.version ?? null}
            isSaving={edits.saving}
            dirty={edits.dirty}
            onRestored={edits.discard}
            diff={versionDiff}
            triggerClassName={PAGE_PICKER}
            pending={loading}
          />
        ),
      }}
      notice={
        <>
          {ambiguous && <p role="alert" className="m-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">{t`This table of contents has conflicting chapter identities. Restore an earlier version before editing.`}</p>}
          {edits.conflict && <DraftConflict error={edits.saveError?.message ?? null} paths={edits.conflict.paths} onResolve={edits.conflict.resolve} wholeDocument={wholeConflict} savesItself />}
          {/* E2 (board card 12): develop's "Generated before your latest edits" with Re-run / Keep existing content. */}
          <SourceGenerationNotice bookLabel={label} stage="toc" follow={false} look="band" />
          <ResultsStatusRow look="notice" loading={loading} label={label} slug={plugin.slug} hex={plugin.hex} outcome={{ pages, retry: surface.retry, onOpenPage: () => {} }} />
        </>
      }
      extra={surface.dialogs}
    >
      {view === "outline" ? (
        <div className="h-full min-h-0 overflow-y-auto overscroll-contain [scrollbar-width:thin]">
          <div className="mx-auto max-w-[920px] px-8 pt-6 pb-[30vh]">{outline}</div>
        </div>
      ) : (
        <div className="grid h-full min-h-0 grid-cols-[minmax(320px,460px)_minmax(0,1fr)] pt-3">
          <div className="min-h-0 overflow-y-auto overscroll-contain pr-5 pb-[30vh] [scrollbar-width:thin]">{outline}</div>
          <div className="min-h-0 overflow-y-auto overscroll-contain border-l pr-1 pb-[30vh] pl-6 [scrollbar-width:thin]">
            {picking && editingEntry && (
              <p role="status" className="sticky top-0 z-10 mb-3 flex h-10 items-center gap-2 rounded-lg bg-muted px-3 text-[13px] text-foreground">
                <Trans>Pick the page “{editingEntry.title}” opens on.</Trans>
                <button type="button" onClick={() => setPicking(false)} className="ml-auto font-medium underline underline-offset-2">
                  <Trans>Cancel</Trans>
                </button>
              </p>
            )}
            <ContentsPages
              label={label}
              pages={pages}
              aspect={aspect}
              byPage={byPage}
              currentPage={editingEntry ? (pageOf(editingEntry) ?? null) : null}
              picking={picking && !!editingEntry}
              canPick={(pageNumber) => sectionPagesSet.has(pageNumber)}
              onPick={pick}
              onOpenEntry={(id) => open(id)}
            />
          </div>
        </div>
      )}
    </OneRowShell>
  )
}
