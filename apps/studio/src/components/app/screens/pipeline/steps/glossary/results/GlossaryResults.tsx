import { useCallback, useMemo, useState, type ReactNode } from "react"
import { MoreHorizontal, Plus } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { getPageThumbnailUrl, type GlossaryOutput } from "@/api/client"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { AddGlossaryDialog } from "@/components/pipeline/stages/glossary/AddGlossaryDialog"
import type { TermOccurrence } from "@/components/pipeline/stages/glossary/lib/occurrences"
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
import { glossaryVersionDiff } from "../../shared/versionDiffs"
import { useBoxSelection } from "../../shared/page-inspector/useBoxSelection"
import { RowItem, StateDot } from "../../shared/results/ItemCard"
import { ResultsScreen } from "../../shared/results/ResultsScreen"
import { PageInspector } from "../../shared/results/inspector/PageInspector"
import { useResultsView } from "../../shared/results/useResultsView"
import type { InspectorNav, StageResultsDef } from "../../shared/results/types"
import { GlossaryEditor } from "../GlossaryEditor"
import type { GlossaryRowContext } from "../GlossaryTermRow"
import { SourceMark } from "../GlossaryRowSummary"
import { SortMenu, type GlossarySort } from "../SortMenu"
import { TermStateButton } from "../TermStateButton"
import { buildGlossaryList } from "../glossaryList"
import type { GlossaryRow } from "../glossaryRows"
import type { GlossaryEdits } from "../useGlossaryEdits"
import { GlossaryCompactTerm } from "../page/GlossaryCompactTerm"
import { HighlightedText } from "../page/HighlightedText"
import { splitByTerms } from "../page/termMatches"
import { useGlossaryPageData } from "../page/useGlossaryPageData"
import { useGlossary } from "@/hooks/use-glossary"
import { useStableMembership } from "./useStableMembership"

type WordFilter = "all" | "in" | "out" | "mine"

 
const PANE = "flex size-full min-h-0 flex-col overflow-hidden rounded-xl border bg-card"
// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const PANE_BODY = "min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 [scrollbar-width:thin]"
// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const PICKER = "h-8 gap-1 rounded-lg border bg-card px-2 text-[12px]! font-semibold! text-foreground hover:bg-muted"
const QUIET =
  "inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"

/** One icon action on a row that works without selecting it (leave out / bring back / remove own word). */
function RowAction({ children }: { children: ReactNode }) {
  return (
    <span className="contents" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
      {children}
    </span>
  )
}

/** A's pane for the selected word: everything the word has, saving on its own. */
function WordPane({ row, ctx }: { row: GlossaryRow; ctx: GlossaryRowContext }) {
  return (
    <section aria-label={row.word} className={PANE}>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
        <SourceMark row={row} hex={ctx.hex} />
        <h2 className={cn("min-w-0 truncate text-[15px] font-semibold text-foreground", row.pruned && "line-through decoration-foreground/60")}>{row.word}</h2>
        {row.emojis.length > 0 && <span aria-hidden className="text-[15px] tracking-[2px]">{row.emojis.join("")}</span>}
        {row.pruned && (
          <span className="rounded-full border border-dashed px-1.5 py-px text-[11px] text-muted-foreground">
            <Trans>Left out of the book</Trans>
          </span>
        )}
        <span className="flex-1" />
        <TermStateButton row={row} locked={ctx.locked} onPrune={(pruned) => ctx.onPrune(row._key, pruned)} onRemove={() => ctx.onRemove(row._key)} />
      </header>
      <div className={PANE_BODY}>
        <GlossaryEditor
          key={row._key}
          label={ctx.label}
          row={row}
          textId={ctx.textIdOf(row)}
          video={ctx.videoOf(row)}
          videos={ctx.videos}
          occurrence={ctx.occurrenceOf(row)}
          occurrencePages={ctx.pagesOf(row)}
          locked={ctx.locked}
          videoBlockedReason={ctx.videoBlockedReason}
          onText={(patch) => ctx.onText(row._key, patch)}
          onPicture={(imageId) => ctx.onPicture(row._key, imageId)}
          onOpenPage={ctx.onOpenPage}
        />
      </div>
    </section>
  )
}

/** B: an open word card — the meaning is open; other forms, emoji, picture and video are behind More. */
function WordCard({ row, ctx }: { row: GlossaryRow; ctx: GlossaryRowContext }) {
  const { t } = useLingui()
  const occurrence = ctx.occurrenceOf(row)
  const pages = ctx.pagesOf(row)
  return (
    <article className={cn("flex size-full flex-col gap-2 overflow-hidden rounded-xl border bg-card p-3", row.pruned && "border-dashed bg-transparent")}>
      <header className="flex min-w-0 items-center gap-1.5">
        <SourceMark row={row} hex={ctx.hex} />
        <span className={cn("min-w-0 truncate font-semibold text-foreground", row.pruned && "line-through decoration-foreground/60")}>{row.word}</span>
        {row.emojis.length > 0 && <span aria-hidden className="shrink-0 tracking-[2px]">{row.emojis.join("")}</span>}
        <StateDot dot={ctx.isEdited(row) ? "edited" : null} />
        <span className="flex-1" />
        <TermStateButton row={row} locked={ctx.locked} onPrune={(pruned) => ctx.onPrune(row._key, pruned)} onRemove={() => ctx.onRemove(row._key)} />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]">
        <DraftField
          multiline
          value={row.definition}
          disabled={ctx.locked}
          ariaLabel={t`Meaning of ${row.word}`}
          placeholder={t`Add a meaning…`}
          onCommit={(definition) => ctx.onText(row._key, { definition })}
        />
      </div>
      <footer className="flex min-w-0 items-center gap-1">
        <span className="shrink-0 font-mono text-[0.8em] text-muted-foreground tabular-nums">{t`${occurrence?.count ?? 0}×`}</span>
        <span className="flex min-w-0 flex-1 gap-1 overflow-hidden">
          {pages.slice(0, 4).map((page) => (
            <button
              key={page.pageId}
              type="button"
              onClick={() => ctx.onOpenPage(page.pageId)}
              aria-label={t`Open page ${page.pageNumber}`}
              className="inline-flex h-5 shrink-0 items-center rounded-full border px-1.5 font-mono text-[10.5px] text-foreground tabular-nums hover:bg-muted"
            >
              {t`p${page.pageNumber}`}
            </button>
          ))}
        </span>
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className={QUIET}>
              <MoreHorizontal aria-hidden className="size-3.5" />
              <Trans>More</Trans>
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="max-h-[60vh] w-[min(560px,calc(100vw-32px))] overflow-y-auto p-4">
            <GlossaryEditor
              label={ctx.label}
              row={row}
              textId={ctx.textIdOf(row)}
              video={ctx.videoOf(row)}
              videos={ctx.videos}
              occurrence={occurrence}
              occurrencePages={pages}
              locked={ctx.locked}
              videoBlockedReason={ctx.videoBlockedReason}
              onText={(patch) => ctx.onText(row._key, patch)}
              onPicture={(imageId) => ctx.onPicture(row._key, imageId)}
              onOpenPage={ctx.onOpenPage}
            />
          </PopoverContent>
        </Popover>
      </footer>
    </article>
  )
}

/** The page view of a word page: the page with its words marked, and the words on it. */
function GlossaryPageInspector({ label, pageId, size, nav, rows, ctx }: { label: string; pageId: string; size: "peek" | "full"; nav: InspectorNav; rows: GlossaryRow[]; ctx: GlossaryRowContext }) {
  const { t } = useLingui()
  const data = useGlossaryPageData(label, pageId, null, null)
  const selection = useBoxSelection()
  const [hover, setHover] = useState<string | null>(null)
  const page = data.page
  const text = page?.text?.trim() ?? ""
  const hits = useMemo(() => {
    const counts = new Map<string, number>()
    for (const segment of splitByTerms(text, rows)) if (segment.key) counts.set(segment.key, (counts.get(segment.key) ?? 0) + 1)
    return counts
  }, [text, rows])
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
      skeletonCount={rows.length}
      countChip={t`${plural(rows.length, { one: "# word", other: "# words" })}`}
      onPrev={nav.onPrev}
      onNext={nav.onNext}
      onOpenPage={nav.onOpenPage}
      nothingHere={
        page && rows.length === 0
          ? { title: <Trans>This page has no words</Trans>, body: <Trans>None of the glossary's words appear on this page.</Trans> }
          : null
      }
      sections={
        page
          ? [
              {
                key: "words",
                title: <Trans>Words on this page</Trans>,
                count: rows.length,
                content: (
                  <div className="flex flex-col gap-2">
                    {rows.map((row) => (
                      <GlossaryCompactTerm
                        key={row._key}
                        row={row}
                        hex={ctx.hex}
                        hits={hits.get(row._key) ?? 0}
                        edited={ctx.isEdited(row)}
                        locked={ctx.locked}
                        active={row._key === hover}
                        selected={false}
                        onHover={setHover}
                        onText={ctx.onText}
                        onPrune={ctx.onPrune}
                        onRemove={ctx.onRemove}
                        onEdit={() => {}}
                      />
                    ))}
                  </div>
                ),
              },
              {
                key: "text",
                title: <Trans>Page text</Trans>,
                content: text ? (
                  <HighlightedText text={text} rows={rows} activeKey={hover} onHover={setHover} onSelect={setHover} className="text-[1em] leading-[1.65] whitespace-pre-wrap text-foreground/90" />
                ) : (
                  <p className="text-muted-foreground">
                    <Trans>This page has no text.</Trans>
                  </p>
                ),
              },
            ]
          : []
      }
    />
  )
}

/**
 * Glossary in lab `resultsview` a (rows + the word pane) or b (open word cards): one status row, auto-save
 * with the header tick, left-out words stay in place (dashed) with In the book / Left out filters.
 */
export function GlossaryResults({
  stepProps,
  surface,
  loading,
  edits,
  doc,
  ctx,
  scoped,
  occurrences,
}: {
  stepProps: StepProps
  surface: StageSurface
  loading: boolean
  edits: GlossaryEdits
  doc: GlossaryOutput | null | undefined
  ctx: GlossaryRowContext
  scoped: PageScopedItems<{ pageId: string; pageNumber: number }, GlossaryRow>
  occurrences: ReadonlyMap<string, TermOccurrence>
}) {
  const { label, plugin } = stepProps
  // A first run's words so far (not saved yet): the status line says more arrive as batches finish.
  const live = useGlossary(label).data?.live === true
  const { t } = useLingui()
  const view = useResultsView()
  const { openPage } = usePageParam(label, plugin.slug)
  const rows = edits.items
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState<WordFilter>("all")
  const [sort, setSort] = useState<GlossarySort>("book")
  const [scope, setScope] = useState<string | null>(null)
  const [showAdd, setShowAdd] = useState(false)

  // Gap 6: with auto-save nothing stays dirty; the sign video waits only for a save in flight.
  const deskCtx = useMemo<GlossaryRowContext>(
    () => ({ ...ctx, onOpenPage: openPage, videoBlockedReason: ctx.locked ? ctx.videoBlockedReason : edits.saving ? t`Wait for the save to finish.` : undefined }),
    [ctx, openPage, edits.saving, t],
  )

  const ordered = useMemo(() => buildGlossaryList(rows, occurrences, "inline", { search: "", filter: "all", mineOnly: false, sort }).main, [rows, occurrences, sort])
  const scopedKeys = useMemo(() => (scope ? new Set(scoped.itemsOn(scope).map((row) => row._key)) : null), [scope, scoped])
  const query = search.trim().toLocaleLowerCase()
  const matches = useCallback(
    (row: GlossaryRow) =>
      (filter === "all" || (filter === "in" ? !row.pruned : filter === "out" ? !!row.pruned : row.source === "manual")) &&
      (!scopedKeys || scopedKeys.has(row._key)) &&
      (!query || [row.word, row.definition, ...row.variations, ...row.emojis].join(" ").toLocaleLowerCase().includes(query)),
    [filter, scopedKeys, query],
  )
  const keyOf = useCallback((row: GlossaryRow) => row._key, [])
  const shown = useStableMembership(ordered, keyOf, matches, `${filter}|${scope}|${query}|${sort}`)

  const counts = useMemo(() => {
    const out = rows.filter((row) => row.pruned).length
    return { all: rows.length, in: rows.length - out, out, mine: rows.filter((row) => row.source === "manual").length }
  }, [rows])
  const filtering = filter !== "all" || !!query || !!scope
  const scopePage = scope ? scoped.navPages.find((page) => page.pageId === scope) : null
  const versionDiff = useMemo(() => glossaryVersionDiff(t), [t])
  const firstPage = (row: GlossaryRow) => ctx.pagesOf(row)[0] ?? null

  const addTerm = (item: Parameters<GlossaryEdits["addTerm"]>[0]) => {
    edits.addTerm(item)
    setSearch("")
    setFilter("all")
    setScope(null)
  }

  const def: StageResultsDef<GlossaryRow> = {
    slug: plugin.slug,
    hex: plugin.hex,
    layout: view === "b" ? "tiles" : "rows",
    title: getStageLabelI18n("glossary"),
    count: filtering ? t`${shown.length} of ${plural(counts.all, { one: "# word", other: "# words" })}` : t`${plural(counts.all, { one: "# word", other: "# words" })}`,
    help: {
      title: t`How the glossary works`,
      body: t`AI picked these words from the book. Edit a meaning, its emojis or picture, add your own words, or leave out the ones your readers already know. Left-out words stay out of the book and out of future runs. Every change saves on its own as a new version.`,
    },
    search: { value: search, onChange: setSearch, placeholder: t`Search words…`, matches: query ? { shown: shown.length, total: counts.all } : undefined },
    actions: (
      <button
        type="button"
        onClick={() => setShowAdd(true)}
        disabled={ctx.locked}
        className="flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] border bg-card px-3 text-[12.5px] font-semibold text-foreground shadow-sm transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
      >
        <Plus aria-hidden className="size-3.5" />
        <Trans>Add word</Trans>
      </button>
    ),
    status: {
      streams: live,
      finished: {
        fact: t`${plural(counts.in, { one: "# word explained", other: "# words explained" })}`,
        hint: t`Leave out any word your readers already know.`,
        again: { label: <Trans>Find words again</Trans>, run: surface.retry.run, disabled: !surface.retry.canRun },
      },
      outcome: { retry: surface.retry, onOpenPage: openPage },
    },
    toolbarLeft: (
      <StepFilterTabs
        options={[
          { value: "all" as const, label: t`All`, count: counts.all },
          { value: "in" as const, label: t`In the book`, count: counts.in },
          { value: "out" as const, label: t`Left out`, count: counts.out },
          { value: "mine" as const, label: t`Added by you`, count: counts.mine },
        ]}
        value={filter}
        onChange={setFilter}
        ariaLabel={t`Show words`}
        accent={plugin.hex}
      />
    ),
    toolbarRight: (
      <>
        <SortMenu value={sort} onChange={setSort} />
        <StepVersionPicker label={label} step="glossary" currentVersion={live ? null : (doc?.version ?? null)} isSaving={edits.saving} dirty={edits.dirty} onRestored={edits.discard} diff={versionDiff} triggerClassName={PICKER} />
      </>
    ),
    goToPage: {
      pages: scoped.navPages,
      onJump: (page) => setScope(page.pageId),
      scope: scopePage ? { pageNumber: scopePage.pageNumber } : null,
      onClearScope: () => setScope(null),
    },
    items: loading ? null : shown,
    skeletonCount: Math.max(8, rows.length || 12),
    keyOf,
    pageOf: (row) => firstPage(row)?.pageId ?? null,
    ariaLabel: t`Words`,
    rowEm: 3.7,
    renderItem: (row, { selected }) => {
      const occurrence = ctx.occurrenceOf(row)
      const page = firstPage(row)
      return (
        <RowItem
          selected={selected}
          leftOut={row.pruned === true}
          dot={ctx.isEdited(row) ? "edited" : null}
          lead={
            <>
              {row.word}
              {row.emojis.length > 0 && <span aria-hidden className="ml-1.5 font-normal tracking-[2px]">{row.emojis.join("")}</span>}
            </>
          }
          text={row.definition}
          meta={
            <>
              <span className="font-mono tabular-nums">{t`${occurrence?.count ?? 0}×`}</span>
              {page && <span className="rounded-full border px-1.5 font-mono text-[0.85em] tabular-nums">{t`p${page.pageNumber}`}</span>}
            </>
          }
          action={
            <RowAction>
              <TermStateButton row={row} locked={ctx.locked} onPrune={(pruned) => ctx.onPrune(row._key, pruned)} onRemove={() => ctx.onRemove(row._key)} />
            </RowAction>
          }
        />
      )
    },
    renderSkeleton: () => <RowItem skeleton />,
    cardGrid: { min: 280, max: 520, heightOf: (_width, fontSize) => Math.round(13 * fontSize) },
    renderCard: (row) => <WordCard row={row} ctx={deskCtx} />,
    renderCardSkeleton: () => <div aria-hidden className="size-full rounded-xl border bg-card motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]" />,
    renderPane: (row) => <WordPane row={row} ctx={deskCtx} />,
    inspector: (pageId, size, nav) => <GlossaryPageInspector label={label} pageId={pageId} size={size} nav={nav} rows={scoped.itemsOn(pageId)} ctx={deskCtx} />,
    railPages: scoped.navPages,
    railThumb: (pageId) => getPageThumbnailUrl(label, pageId, 120),
    onRemove: (key) => {
      const row = rows.find((candidate) => candidate._key === key)
      if (!row || ctx.locked) return
      if (row.source === "manual") ctx.onRemove(key)
      else ctx.onPrune(key, !row.pruned)
    },
    noMatches: (
      <NoMatches
        query={search}
        noun={t`words`}
        total={counts.all}
        filtered={filter !== "all" || !!scope}
        reason={
          filter === "mine"
            ? t`You haven't added any words.`
            : filter === "out"
              ? t`No words are left out. Words you leave out stay out of the book and show up here.`
              : filter === "in"
                ? t`Every word is left out of the book.`
                : undefined
        }
        onClear={() => {
          setSearch("")
          setFilter("all")
          setScope(null)
        }}
      />
    ),
    endLine:
      !loading && shown.length > 0 ? (
        <span>
          {t`${plural(counts.all, { one: "# word", other: "# words" })}`} ·{" "}
          <button type="button" onClick={() => setShowAdd(true)} className="font-semibold text-foreground underline-offset-2 hover:underline">
            <Trans>Add word</Trans>
          </button>
        </span>
      ) : undefined,
    save: { saving: edits.saving, saveError: edits.saveError, lastChange: edits.lastChange, retry: () => void edits.save() },
    extra: surface.dialogs,
  }

  return (
    <>
      <ResultsScreen stepProps={stepProps} def={def} />
      <AddGlossaryDialog open={showAdd} onOpenChange={setShowAdd} bookLabel={label} existingItems={rows} onAdd={addTerm} />
    </>
  )
}

