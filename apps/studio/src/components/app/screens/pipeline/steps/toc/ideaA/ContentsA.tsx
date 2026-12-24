import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { File, History, LayoutGrid, PenLine, Plus, RefreshCw } from "lucide-react"
import { toast } from "sonner"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { TocEntry, TocGenerationOutput } from "@/api/client"
import { DraftConflict } from "@/components/pipeline/components/DraftConflict"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { useDockMinimized } from "@/components/app/screens/pipeline/shared/workspacePrefs"
import { cn } from "@/lib/utils"
import { usePageAspect } from "../../../shared/usePageAspect"
import { Announcer } from "../../shared/bookpage/announce"
import { bookPageVars, STEP_INK_VARS } from "../../shared/bookpage/columns"
import { ACTION, SELECTED } from "../../shared/bookpage/marks"
import { StepLine, type StepLineCopy } from "../../shared/bookpage/StepLine"
import { useKeepFocus } from "../../shared/bookpage/useKeepFocus"
import { useUnfinished } from "../../shared/bookpage/useUnfinished"
import { NoMatches } from "../../shared/list/NoMatches"
import { OneRowShell } from "../../shared/pagebypage/OneRowShell"
import { HeaderButton } from "../../shared/pagebypage/headerFold"
import type { FilterChip } from "../../shared/pagebypage/FilterChips"
import { PAGE_PICKER } from "../../shared/pagebypage/PageGroup"
import { usePageLink } from "../../shared/pagebypage/pageLink"
import { ResultsStatusRow } from "../../shared/results/ResultsStatusRow"
import { StepVersionPicker } from "../../shared/StepVersionPicker"
import type { StepProps } from "../../shared/types"
import type { StageSurface } from "../../shared/useStageSurface"
import { tocVersionDiff } from "../../shared/versionDiffs"
import type { TocSectionOption } from "../useTocSectionOptions"
import { hasAmbiguousEntries } from "../tocRows"
import type { TocEdits } from "../useTocEdits"
import { ContentsPages } from "./ContentsPages"
import { CONTENTS_COLUMNS, EntryPageSkeleton, OutlineSkeleton } from "./ContentsSkeleton"
import { entriesByPage, entryPageNumber, firstSectionOn, visibleEntries, type ContentsChip } from "./contentsRows"
import { EntryPage } from "./EntryPage"
import { rememberEntryCount } from "./entryMemory"
import { NoPageLine } from "./NoPageLine"
import { OutlineRow, type SaveState } from "./OutlineRow"

const NO_ROWS: readonly string[] = []
const NO_NEEDS: ReadonlySet<string> = new Set()
const NO_PLACES: readonly never[] = []

/**
 * Table of contents around the book page (24d-21, 23 Dec): the contents as readers see them stay the main part, and
 * the page beside them shows where the selected entry opens. The selected entry is edited in its place and every change
 * saves on its own. "All pages" swaps the page for the book's pages, each with the entry that opens there; Change page
 * picks one of them. The saved contents only say who made the whole list, so "Edited by you" marks the whole list.
 */
export function ContentsA({
  stepProps,
  surface,
  loading,
  edits,
  doc,
  sections,
  sectionsLoading,
  sectionsFailed,
  onRetrySections,
  locked: running,
}: {
  stepProps: StepProps
  surface: StageSurface
  loading: boolean
  edits: TocEdits
  doc: TocGenerationOutput | null | undefined
  sections: readonly TocSectionOption[]
  sectionsLoading: boolean
  /** Where the entries open couldn't be loaded: that is not the same as having no page. */
  sectionsFailed: boolean
  onRetrySections: () => void
  /** The stage is running: the last contents stay visible, read-only. */
  locked: boolean
}) {
  const { label, plugin, pages, frame } = stepProps
  const { t } = useLingui()
  const [dockMinimized] = useDockMinimized()
  const unfinished = useUnfinished(stepProps)
  // The page shown follows the entry: a page link is only dropped.
  usePageLink(null, null, false)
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
  const [allPages, setAllPages] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [choosing, setChoosing] = useState(false)
  // Where the keyboard goes: into the title of an entry the person clicked, and over the title of a new one.
  const [focus, setFocus] = useState<{ id: string; how: "title" | "all" } | null>(null)
  const [lastKey, setLastKey] = useState<string | null>(null)
  const aspect = usePageAspect(label, pages)
  const screen = useRef<HTMLDivElement>(null)
  useKeepFocus(screen, NO_ROWS, NO_NEEDS)

  const sectionPages = useMemo(
    () => (sectionsLoading || sectionsFailed ? null : new Map(sections.map((section) => [section.sectionId, section.pageNumber]))),
    [sections, sectionsLoading, sectionsFailed],
  )
  const pageOf = useCallback((entry: TocEntry) => entryPageNumber(entry, sectionPages), [sectionPages])
  const hasPage = useCallback((entry: TocEntry) => pageOf(entry) !== null, [pageOf])
  const shown = useMemo(() => visibleEntries(entries, { chip, search, hasPage }), [entries, chip, search, hasPage])
  const byPage = useMemo(() => entriesByPage(entries, sectionPages ?? new Map()), [entries, sectionPages])
  const noPage = useMemo(() => (sectionPages ? entries.filter((entry) => !hasPage(entry)) : []), [entries, hasPage, sectionPages])
  const sectionPagesSet = useMemo(() => new Set(sections.map((section) => section.pageNumber)), [sections])
  const at = Math.max(0, shown.findIndex((entry) => entry.id === picked))
  const selected = shown.at(at) ?? null
  const picking = choosing && !!selected && !locked && !sectionsFailed

  const select = (id: string, how: "title" | "all" | null = null) => {
    setPicked(id)
    setFocus(how ? { id, how } : null)
    setChoosing(false)
  }
  const step = (delta: number, how: "title" | null = null) => {
    const next = shown[at + delta]
    if (next) select(next.id, how)
  }
  const change = (id: string, apply: () => void) => {
    // The selected entry stays the same one, also when it was only the first of the list.
    setPicked(id)
    setLastKey(id)
    apply()
  }
  const add = (afterId: string | null, level: number) => {
    setSearch("")
    setChip(null)
    const id = edits.addAfter(afterId, level)
    select(id, "all")
    setLastKey(id)
  }
  const remove = (entry: TocEntry) => {
    const index = entries.findIndex((candidate) => candidate.id === entry.id)
    const before = entries.slice(0, index).map((candidate) => candidate.id).reverse()
    const next = shown[at + 1] ?? shown[at - 1]
    if (next) select(next.id, "title")
    setLastKey(null)
    edits.remove(entry.id)
    toast(t`“${entry.title}” deleted`, {
      action: {
        label: t`Undo`,
        onClick: () => {
          edits.insert(entry, before)
          select(entry.id)
        },
      },
    })
  }
  const changePage = (id: string) => {
    select(id)
    setChoosing(true)
  }
  /** The pages go, and the keyboard with them: it lands on the entry they were for. */
  const stopChoosing = (id: string) => {
    setChoosing(false)
    setFocus({ id, how: "title" })
  }
  const pick = (pageNumber: number) => {
    const section = firstSectionOn(pageNumber, sections)
    if (!selected || !section) return
    change(selected.id, () => edits.update(selected.id, { sectionId: section.sectionId, href: section.href }))
    stopChoosing(selected.id)
  }

  const placesOf = (entry: TocEntry) => {
    const page = pageOf(entry)
    return sections.filter((section) => section.pageNumber === page).map((section) => ({ value: section.sectionId, name: section.label, detail: section.detail }))
  }
  const pickPlace = (entry: TocEntry, sectionId: string) => {
    const section = sections.find((candidate) => candidate.sectionId === sectionId)
    if (section) change(entry.id, () => edits.update(entry.id, { sectionId, href: section.href }))
  }

  const versionDiff = useMemo(() => tocVersionDiff(t), [t])
  const chips: FilterChip<ContentsChip>[] = [{ value: "nopage", label: t`No page yet`, count: loading || sectionsLoading ? undefined : noPage.length, tone: "attention" }]
  const copy: StepLineCopy = {
    title: t`The book changed after these contents were built`,
    note:
      doc?.source === "ai"
        ? t`Building again makes a new list. Keep as is accepts this one for the book as it is now.`
        : t`Building again replaces the whole list, with your changes. Keep as is accepts this one for the book as it is now.`,
    again: t`Build again`,
    running: t`Building the contents again…`,
    runningNote: t`These contents stay here until the new ones are saved. Editing is paused until it finishes.`,
  }
  const save = (entry: TocEntry): SaveState => (lastKey !== entry.id ? undefined : edits.saveError && !edits.conflict ? "failed" : edits.saving ? "saving" : edits.lastChange ? "saved" : undefined)
  const pageShown = selected ? pageOf(selected) : null
  const neighbours = useMemo(() => [shown[at + 1], shown[at - 1]].flatMap((entry) => (entry ? [pageOf(entry)] : [])).filter((page) => typeof page === "number"), [shown, at, pageOf])
  const grid = allPages || picking

  let outline
  if (loading) outline = <OutlineSkeleton label={label} />
  else if (shown.length === 0)
    outline = (
      <NoMatches
        query={search}
        noun={t`entries`}
        total={entries.length}
        filtered={chip !== null}
        reason={chip === "nopage" ? t`Every entry opens on a page.` : undefined}
        onClear={() => {
          setSearch("")
          setChip(null)
        }}
      />
    )
  else
    outline = (
      <ul aria-label={t`Table of contents`}>
        {shown.map((entry) => (
          <OutlineRow
            key={entry.id}
            entry={entry}
            page={pageOf(entry)}
            pagesFailed={sectionsFailed}
            selected={entry.id === selected?.id}
            locked={locked}
            save={save(entry)}
            focus={focus?.id === entry.id ? focus.how : null}
            onSelect={() => select(entry.id, "title")}
            onTitle={(title) => change(entry.id, () => edits.update(entry.id, { title }))}
            onShift={(delta) => change(entry.id, () => edits.shift(entry.id, delta))}
            onRemove={() => remove(entry)}
            onAddBelow={() => add(entry.id, entry.level)}
            onChangePage={() => changePage(entry.id)}
            places={entry.id === selected?.id ? placesOf(entry) : NO_PLACES}
            onPlace={(sectionId) => pickPlace(entry, sectionId)}
            onPreview={pageOf(entry) ? () => frame.onOpenPreview(entry.sectionId) : undefined}
            onStep={(delta) => step(delta, "title")}
            onRetry={() => void edits.save().catch(() => undefined)}
            onUndo={edits.lastChange?.undo}
          />
        ))}
      </ul>
    )

  return (
    <Announcer>
      <OneRowShell
        stepProps={stepProps}
        header={{
          title: getStageLabelI18n("toc"),
          count: null,
          quiet: true,
          help: {
            title: t`How the table of contents works`,
            body: t`These titles become the book's menu. Click one to rename it, change its level or see where it opens, and use Change page to point it at another page. Every change saves on its own as a new version.`,
          },
          picker: doc && doc.source !== "ai" ? <ListMark manual={doc.source === "manual"} /> : undefined,
          chips: { options: chips, value: chip, onChange: setChip, ariaLabel: t`Show entries` },
          search: { value: search, onChange: setSearch, placeholder: t`Search entries`, matches: search.trim() ? { shown: shown.length, total: entries.length } : undefined },
          searchWidth: 200,
          actions: (
            <>
              <HeaderButton
                icon={grid ? File : LayoutGrid}
                tip={grid ? t`Show the page the entry opens on` : t`Show every page with the entries that open there`}
                onClick={() => {
                  setAllPages(!grid)
                  setChoosing(false)
                }}
              >
                {grid ? <Trans>One page</Trans> : <Trans>All pages</Trans>}
              </HeaderButton>
              {!locked && (
                <HeaderButton icon={Plus} main tip={t`Add entry`} onClick={() => add((selected ?? entries.at(-1))?.id ?? null, (selected ?? entries.at(-1))?.level ?? 1)} disabled={loading}>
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
            <ResultsStatusRow look="notice" loading={loading} label={label} slug={plugin.slug} hex={plugin.hex} outcome={{ pages, retry: surface.retry, onOpenPage: () => {} }} />
          </>
        }
        extra={surface.dialogs}
      >
        <div ref={screen} data-book-page-screen="" style={bookPageVars(dockMinimized)} className={cn(STEP_INK_VARS, CONTENTS_COLUMNS)}>
          <div className="flex min-h-0 min-w-0 flex-col border-r pt-3">
            <div className="flex h-10 shrink-0 items-center gap-2.5 px-2.5">
              {loading ? (
                <span aria-hidden className="h-3.5 w-36 rounded bg-muted-foreground/15" />
              ) : (
                <>
                  <h2 className="text-[16px] font-semibold whitespace-nowrap text-foreground">
                    <Trans>What readers see</Trans>
                  </h2>
                  <span className="truncate text-[14px] text-muted-foreground tabular-nums">{t`${plural(shown.length, { one: "# entry", other: "# entries" })}`}</span>
                </>
              )}
            </div>
            <div className="min-h-0 flex-1 scroll-pt-2 scroll-pb-[calc(var(--dock-room)+8px)] overflow-y-auto overscroll-contain pr-4 pb-[calc(var(--dock-room)+24px)] [scrollbar-width:thin]">{outline}</div>
          </div>
          {!loading && grid ? (
            <div className="flex min-h-0 min-w-0 flex-col pt-3 pl-4">
              {picking && selected && (
                <p role="status" className={cn("mx-1 mb-2 flex min-h-10 shrink-0 items-center gap-3 rounded-lg px-3.5 py-2 text-[14px] text-foreground", SELECTED)}>
                  <span className="min-w-0">
                    <Trans>
                      Pick the page <b>{selected.title}</b> opens on.
                    </Trans>
                  </span>
                  <button type="button" onClick={() => stopChoosing(selected.id)} className={cn(ACTION, "ml-auto font-medium text-foreground")}>
                    <Trans>Cancel</Trans>
                  </button>
                </p>
              )}
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pt-1 pb-[calc(var(--dock-room)+24px)] [scrollbar-width:thin]">
                <ContentsPages
                  label={label}
                  pages={pages}
                  aspect={aspect}
                  byPage={byPage}
                  currentPage={pageShown ?? null}
                  picking={picking}
                  canPick={(pageNumber) => sectionPagesSet.has(pageNumber)}
                  onPick={pick}
                  onOpenEntry={(id) => {
                    // A filtered-out entry shows again.
                    if (!shown.some((entry) => entry.id === id)) {
                      setSearch("")
                      setChip(null)
                    }
                    select(id)
                  }}
                />
              </div>
            </div>
          ) : (
            <div className="flex min-h-0 min-w-0 flex-col pt-3 pb-[var(--dock-room)] pl-4">
              {loading ? (
                <EntryPageSkeleton />
              ) : (
                <>
                  {selected && (
                    <EntryPage
                      label={label}
                      pages={pages}
                      entry={selected}
                      here={typeof pageShown === "number" ? (byPage.get(pageShown) ?? []) : []}
                      pageNumber={pageShown}
                      failed={sectionsFailed}
                      onRetry={onRetrySections}
                      previous={{ label: t`Previous entry`, go: at > 0 ? () => step(-1) : undefined }}
                      next={{ label: t`Next entry`, go: at < shown.length - 1 ? () => step(1) : undefined }}
                      neighbours={neighbours}
                      onSelect={(id) => select(id)}
                    />
                  )}
                  <NoPageLine entries={noPage} selectedId={selected?.id ?? null} disabled={locked} onSelect={(id) => select(id)} onChangePage={changePage} />
                  <StepLine
                    label={label}
                    stage="toc"
                    running={running}
                    unfinished={unfinished || noPage.length > 0 || !sectionPages}
                    copy={copy}
                    question={{ title: t`Build the contents again?`, body: t`This replaces the whole list, with your changes. The list you have now stays in the versions.`, confirm: t`Build again`, fromRun: true }}
                  />
                </>
              )}
            </div>
          )}
        </div>
      </OneRowShell>
    </Announcer>
  )
}

/** Who made the list, when it wasn't the AI: develop protects both, and asks before a run replaces them. */
function ListMark({ manual }: { manual: boolean }) {
  const Icon = manual ? PenLine : History
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-[13.5px] whitespace-nowrap text-muted-foreground">
      <Icon aria-hidden className="size-3.5" />
      {manual ? <Trans>Edited by you</Trans> : <Trans>From an older version</Trans>}
    </span>
  )
}
