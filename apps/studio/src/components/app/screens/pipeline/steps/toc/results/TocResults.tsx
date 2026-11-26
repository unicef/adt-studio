import { useCallback, useMemo, useState } from "react"
import { useNavigate } from "@tanstack/react-router"
import { BookOpen, ChevronLeft, ChevronRight, ExternalLink, Plus, Trash2 } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { getPageThumbnailUrl, type TocEntry, type TocGenerationOutput } from "@/api/client"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { cn } from "@/lib/utils"
import { DraftField } from "../../shared/list/DraftField"
import { NoMatches } from "../../shared/list/NoMatches"
import type { PageScopedItems } from "../../shared/list/scopeItemsToPages"
import { StepFilterTabs } from "../../shared/StepFilterTabs"
import { StepVersionPicker } from "../../shared/StepVersionPicker"
import type { StepProps } from "../../shared/types"
import { usePageParam } from "../../shared/usePageParam"
import type { StageSurface } from "../../shared/useStageSurface"
import { tocVersionDiff } from "../../shared/versionDiffs"
import { useBoxSelection } from "../../shared/page-inspector/useBoxSelection"
import { RowItem, StateDot } from "../../shared/results/ItemCard"
import { ResultsScreen } from "../../shared/results/ResultsScreen"
import { PageInspector } from "../../shared/results/inspector/PageInspector"
import { PageText } from "../../shared/results/inspector/PageText"
import { useResultsView } from "../../shared/results/useResultsView"
import type { InspectorNav, StageResultsDef } from "../../shared/results/types"
import { useStableMembership } from "../../glossary/results/useStableMembership"
import { TocLevelChip } from "../TocLevelChip"
import { TocSectionPicker } from "../TocSectionPicker"
import type { TocRowContext } from "../TocEntryRow"
import { levelsUsed, MAX_TOC_LEVEL, MIN_TOC_LEVEL } from "../tocRows"
import type { TocEdits } from "../useTocEdits"
import { useTocPageData } from "../page/useTocPageData"

// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const PICKER = "h-8 gap-1 rounded-lg border bg-card px-2 text-[12px]! font-semibold! text-foreground hover:bg-muted"
const ICON =
  "grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40"

/** "What readers see": the contents menu as readers get it, with the selected entry highlighted. */
function ReaderMenu({ entries, hex, selectedId }: { entries: readonly TocEntry[]; hex: string; selectedId?: string | null }) {
  return (
    <div aria-hidden className="flex flex-col gap-2 rounded-xl border bg-card p-4">
      <p className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
        <Trans>What readers see</Trans>
      </p>
      <div className="rounded-lg border bg-background p-3">
        <div className="flex items-center gap-2 border-b pb-2">
          <BookOpen className="size-3.5" style={{ color: hex }} />
          <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
            <Trans>Contents</Trans>
          </span>
        </div>
        <ul className="mt-2 flex flex-col gap-0.5">
          {entries.map((entry) => (
            <li
              key={entry.id}
              className={cn("flex items-center gap-2 rounded px-1 py-1", entry.id === selectedId && "bg-[color-mix(in_oklab,var(--chrome-hex)_14%,transparent)]")}
              style={{ paddingInlineStart: 4 + (entry.level - 1) * 14 }}
            >
              <span className="size-1 shrink-0 rounded-full" style={{ background: hex, opacity: entry.level === 1 ? 1 : 0.5 }} />
              <span className={cn("truncate", entry.level === 1 ? "text-[0.92em] font-medium text-foreground" : "text-[0.85em] text-muted-foreground", entry.id === selectedId && "font-semibold text-foreground")}>
                {entry.title || <Trans>Untitled entry</Trans>}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/** The level of an entry: chip with outdent / indent. Saves at once. */
function LevelControl({ entry, ctx }: { entry: TocEntry; ctx: TocRowContext }) {
  const { t } = useLingui()
  return (
    <span className="flex shrink-0 items-center gap-0.5">
      <button type="button" aria-label={t`Outdent`} disabled={ctx.locked || entry.level <= MIN_TOC_LEVEL} onClick={() => ctx.onShift(entry.id, -1)} className={ICON}>
        <ChevronLeft aria-hidden className="size-3.5" />
      </button>
      <TocLevelChip level={entry.level} hex={ctx.hex} />
      <button type="button" aria-label={t`Indent`} disabled={ctx.locked || entry.level >= MAX_TOC_LEVEL} onClick={() => ctx.onShift(entry.id, 1)} className={ICON}>
        <ChevronRight aria-hidden className="size-3.5" />
      </button>
    </span>
  )
}

/** A's pane: title, level, section, and "What readers see" with the entry highlighted. */
function EntryPane({ entry, ctx, entries }: { entry: TocEntry; ctx: TocRowContext; entries: readonly TocEntry[] }) {
  const { t } = useLingui()
  const page = ctx.pageOf(entry)
  return (
    <section aria-label={entry.title || t`Untitled entry`} className="flex size-full min-h-0 flex-col overflow-hidden rounded-xl border bg-card">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
        <TocLevelChip level={entry.level} hex={ctx.hex} />
        <h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold text-foreground">{entry.title || <Trans>Untitled entry</Trans>}</h2>
        {page && ctx.onOpenPage && (
          <button type="button" onClick={() => ctx.onOpenPage?.(page.pageId)} className="h-8 shrink-0 rounded-lg border px-2.5 text-[12px] font-semibold text-foreground hover:bg-muted">
            <Trans>Open page {page.pageNumber}</Trans>
          </button>
        )}
        {entry.sectionId && (
          <button type="button" aria-label={t`Open linked page in preview`} onClick={() => ctx.onPreview(entry.sectionId)} className={ICON}>
            <ExternalLink aria-hidden className="size-3.5" />
          </button>
        )}
        <button type="button" aria-label={t`Remove entry`} disabled={ctx.locked} onClick={() => ctx.onRemove(entry.id)} className={cn(ICON, "hover:bg-destructive/10 hover:text-destructive")}>
          <Trash2 aria-hidden className="size-3.5" />
        </button>
      </header>
      <div className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 [scrollbar-width:thin]">
        <div className="grid gap-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(260px,40%)]">
          <div className="flex min-w-0 flex-col gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                <Trans>Title</Trans>
              </span>
              <DraftField key={entry.id} value={entry.title} disabled={ctx.locked} ariaLabel={t`Entry title`} placeholder={t`Untitled entry`} onCommit={(title) => ctx.onPatch(entry.id, { title })} />
            </label>
            <div className="flex flex-col gap-1">
              <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                <Trans>Level</Trans>
              </span>
              <LevelControl entry={entry} ctx={ctx} />
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                <Trans>Section</Trans>
              </span>
              <TocSectionPicker
                value={entry.sectionId}
                sections={ctx.sections}
                hex={ctx.hex}
                disabled={ctx.locked}
                loadFailed={ctx.sectionsFailed}
                onRetry={ctx.onRetrySections}
                onChange={(sectionId, href) => ctx.onPatch(entry.id, { sectionId, href })}
              />
            </div>
          </div>
          <ReaderMenu entries={entries} hex={ctx.hex} selectedId={entry.id} />
        </div>
      </div>
    </section>
  )
}

/** B: an open row — the title is open in the row, with its level and section beside it. */
function EntryOpenRow({ entry, ctx }: { entry: TocEntry; ctx: TocRowContext }) {
  const { t } = useLingui()
  return (
    <div className="flex size-full items-center gap-2 rounded-[10px] border bg-card px-2" style={{ paddingInlineStart: 8 + (Math.max(entry.level, MIN_TOC_LEVEL) - 1) * 20 }}>
      <StateDot dot={ctx.isEdited(entry) ? "edited" : null} />
      <LevelControl entry={entry} ctx={ctx} />
      <div className="min-w-0 flex-1">
        <DraftField value={entry.title} disabled={ctx.locked} ariaLabel={t`Entry title`} placeholder={t`Untitled entry`} onCommit={(title) => ctx.onPatch(entry.id, { title })} />
      </div>
      <TocSectionPicker
        value={entry.sectionId}
        sections={ctx.sections}
        hex={ctx.hex}
        disabled={ctx.locked}
        loadFailed={ctx.sectionsFailed}
        onRetry={ctx.onRetrySections}
        onChange={(sectionId, href) => ctx.onPatch(entry.id, { sectionId, href })}
      />
      <button type="button" aria-label={t`Remove entry`} disabled={ctx.locked} onClick={() => ctx.onRemove(entry.id)} className={cn(ICON, "hover:bg-destructive/10 hover:text-destructive")}>
        <Trash2 aria-hidden className="size-3.5" />
      </button>
    </div>
  )
}

/** The page view of a page entries point to: the page and those entries. */
function TocPageInspector({ label, pageId, size, nav, entries, ctx }: { label: string; pageId: string; size: "peek" | "full"; nav: InspectorNav; entries: TocEntry[]; ctx: TocRowContext }) {
  const { t } = useLingui()
  const data = useTocPageData(label, pageId, null, null)
  const selection = useBoxSelection()
  const page = data.page
  const status = data.query.isError && !page ? "error" : !page ? "loading" : "ready"
  return (
    <PageInspector
      size={size}
      pageId={pageId}
      pageNumber={page?.pageNumber ?? 0}
      status={status}
      refreshFailed={!!page && data.query.isRefetchError}
      onRetry={() => void data.query.refetch()}
      errorDetails={data.query.error?.message ?? null}
      preview={{ src: data.pageSrc, lowSrc: data.lowSrc, size: data.pageSize, boxes: [], selection }}
      skeletonCount={entries.length}
      countChip={t`${plural(entries.length, { one: "# entry", other: "# entries" })}`}
      onPrev={nav.onPrev}
      onNext={nav.onNext}
      nothingHere={page && entries.length === 0 ? { title: <Trans>No entries point here</Trans>, body: <Trans>No contents entry links to this page.</Trans> } : null}
      sections={
        page
          ? [
              {
                key: "entries",
                title: <Trans>Entries that point here</Trans>,
                count: entries.length,
                content: (
                  <div className="flex flex-col gap-2">
                    {entries.map((entry) => (
                      <div key={entry.id} className="flex flex-col gap-2 rounded-xl border p-3">
                        <DraftField value={entry.title} disabled={ctx.locked} ariaLabel={t`Entry title`} placeholder={t`Untitled entry`} onCommit={(title) => ctx.onPatch(entry.id, { title })} />
                        <LevelControl entry={entry} ctx={ctx} />
                      </div>
                    ))}
                  </div>
                ),
              },
              { key: "text", title: <Trans>Page text</Trans>, content: <PageText page={page} /> },
            ]
          : []
      }
    />
  )
}

/**
 * Table of contents in lab `resultsview` a (indented rows + the entry pane with "What readers see") or b
 * (rows with the title open, the reader menu beside them from 1700 px): auto-save with the header tick.
 */
export function TocResults({
  stepProps,
  surface,
  loading,
  edits,
  doc,
  ctx,
  scoped,
}: {
  stepProps: StepProps
  surface: StageSurface
  loading: boolean
  edits: TocEdits
  doc: TocGenerationOutput | null | undefined
  ctx: TocRowContext
  scoped: PageScopedItems<{ pageId: string; pageNumber: number }, TocEntry>
}) {
  const { label, plugin } = stepProps
  const { t } = useLingui()
  const view = useResultsView()
  const navigate = useNavigate()
  const { openPage } = usePageParam(label, plugin.slug)
  const [search, setSearch] = useState("")
  const [level, setLevel] = useState("")
  const [scope, setScope] = useState<string | null>(null)
  const entries = edits.items
  const deskCtx = useMemo<TocRowContext>(() => ({ ...ctx, onOpenPage: openPage, onRemove: edits.remove }), [ctx, openPage, edits.remove])

  const levels = useMemo(() => levelsUsed(entries), [entries])
  const scopedKeys = useMemo(() => (scope ? new Set(scoped.itemsOn(scope).map((entry) => entry.id)) : null), [scope, scoped])
  const needle = search.trim().toLocaleLowerCase()
  const matches = useCallback(
    (entry: TocEntry) => (level === "" || String(entry.level) === level) && (!scopedKeys || scopedKeys.has(entry.id)) && (!needle || entry.title.toLocaleLowerCase().includes(needle)),
    [level, scopedKeys, needle],
  )
  const keyOf = useCallback((entry: TocEntry) => entry.id, [])
  const shown = useStableMembership(entries, keyOf, matches, `${level}|${scope}|${needle}`)
  const total = entries.length
  const filtering = level !== "" || !!needle || !!scope
  const scopePage = scope ? scoped.navPages.find((page) => page.pageId === scope) : null
  const versionDiff = useMemo(() => tocVersionDiff(t), [t])

  const addEntry = () => {
    const last = entries[entries.length - 1]
    const id = edits.addAfter(last?.id ?? null, last?.level ?? MIN_TOC_LEVEL)
    setSearch("")
    setLevel("")
    setScope(null)
    void navigate({ to: "/pipeline/$label/$step", params: { label, step: plugin.slug }, search: (prev) => ({ ...prev, sel: id }), replace: true })
  }

  const def: StageResultsDef<TocEntry> = {
    slug: plugin.slug,
    hex: plugin.hex,
    layout: "rows",
    title: getStageLabelI18n("toc"),
    count: filtering ? t`${shown.length} of ${plural(total, { one: "# entry", other: "# entries" })}` : t`${plural(total, { one: "# entry", other: "# entries" })}`,
    help: {
      title: t`How the table of contents works`,
      body: t`These titles become the book's navigation menu. Rename them, change their level, link each one to a section, or add your own. Every change saves on its own as a new version.`,
    },
    search: { value: search, onChange: setSearch, placeholder: t`Search entries…`, matches: needle ? { shown: shown.length, total } : undefined },
    actions: (
      <button
        type="button"
        onClick={addEntry}
        disabled={ctx.locked}
        className="flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] border bg-card px-3 text-[12.5px] font-semibold text-foreground shadow-sm transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
      >
        <Plus aria-hidden className="size-3.5" />
        <Trans>Add entry</Trans>
      </button>
    ),
    status: {
      finished: {
        fact: t`${plural(total, { one: "# entry", other: "# entries" })}`,
        hint: t`Rename entries and set their level.`,
        again: { label: <Trans>Build again</Trans>, run: surface.retry.run, disabled: !surface.retry.canRun },
      },
      outcome: { retry: surface.retry, onOpenPage: openPage },
    },
    toolbarLeft: (
      <StepFilterTabs
        options={[{ value: "", label: t`All`, count: total }, ...levels.map((value) => ({ value: String(value), label: t`Level ${value}`, count: entries.filter((entry) => entry.level === value).length }))]}
        value={level}
        onChange={setLevel}
        ariaLabel={t`Show levels`}
        accent={plugin.hex}
      />
    ),
    toolbarRight: (
      <StepVersionPicker label={label} step="toc-generation" currentVersion={doc?.version ?? null} isSaving={edits.saving} dirty={edits.dirty} onRestored={edits.discard} diff={versionDiff} triggerClassName={PICKER} />
    ),
    goToPage: {
      pages: scoped.navPages,
      onJump: (page) => setScope(page.pageId),
      scope: scopePage ? { pageNumber: scopePage.pageNumber } : null,
      onClearScope: () => setScope(null),
    },
    items: loading ? null : shown,
    skeletonCount: Math.max(6, total || 8),
    total,
    keyOf,
    pageOf: (entry) => ctx.pageOf(entry)?.pageId ?? null,
    ariaLabel: t`Contents entries`,
    rowEm: 3.7,
    cardRowEm: 3.7,
    renderItem: (entry, { selected }) => {
      const page = ctx.pageOf(entry)
      const section = ctx.sections.find((option) => option.sectionId === entry.sectionId)
      return (
        <div className="size-full" style={{ paddingInlineStart: (Math.max(entry.level, MIN_TOC_LEVEL) - 1) * 18 }}>
          <RowItem
            selected={selected}
            dot={ctx.isEdited(entry) ? "edited" : null}
            lead={<TocLevelChip level={entry.level} hex={plugin.hex} />}
            text={<span className="font-medium text-foreground">{entry.title || t`Untitled entry`}</span>}
            meta={
              section ? (
                <span className="max-w-[12em] truncate">{section.label}</span>
              ) : page ? (
                <span className="rounded-full border px-1.5 font-mono tabular-nums">{t`p${page.pageNumber}`}</span>
              ) : (
                <span className="text-[#b45309] dark:text-[#fbbf24]">
                  <Trans>Not linked</Trans>
                </span>
              )
            }
          />
        </div>
      )
    },
    renderSkeleton: () => <RowItem skeleton />,
    renderCard: (entry) => <EntryOpenRow entry={entry} ctx={deskCtx} />,
    renderPane: (entry) => <EntryPane entry={entry} ctx={deskCtx} entries={entries} />,
    inspector: (pageId, size, nav) => <TocPageInspector label={label} pageId={pageId} size={size} nav={nav} entries={scoped.itemsOn(pageId)} ctx={deskCtx} />,
    railPages: scoped.navPages,
    railThumb: (pageId) => getPageThumbnailUrl(label, pageId, 120),
    onRemove: (key) => {
      if (!ctx.locked) edits.remove(key)
    },
    sideCard: view === "b" ? <ReaderMenu entries={entries} hex={plugin.hex} /> : undefined,
    noMatches: (
      <NoMatches
        query={search}
        noun={t`entries`}
        total={total}
        filtered={level !== "" || !!scope}
        reason={level !== "" ? t`No entries at this level.` : undefined}
        onClear={() => {
          setSearch("")
          setLevel("")
          setScope(null)
        }}
      />
    ),
    endLine:
      !loading && shown.length > 0 ? (
        <span>
          {t`${plural(total, { one: "# entry", other: "# entries" })}`} ·{" "}
          <button type="button" onClick={addEntry} disabled={ctx.locked} className="font-semibold text-foreground underline-offset-2 hover:underline disabled:opacity-50">
            <Trans>Add entry</Trans>
          </button>
        </span>
      ) : undefined,
    save: { saving: edits.saving, saveError: edits.saveError, lastChange: edits.lastChange, retry: () => void edits.save() },
    extra: surface.dialogs,
  }

  return <ResultsScreen stepProps={stepProps} def={def} />
}
