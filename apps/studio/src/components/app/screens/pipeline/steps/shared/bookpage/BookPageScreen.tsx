import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { useLingui } from "@lingui/react/macro"
import type { StageName } from "@adt/types"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { useDockMinimized } from "@/components/app/screens/pipeline/shared/workspacePrefs"
import { useStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { useOutputSummary } from "@/hooks/use-outputs"
import { useResetStageAttentionCollapseAtZero } from "@/hooks/use-stage-attention-collapse"
import { cn } from "@/lib/utils"
import type { StepProps } from "../types"
import { OneRowShell, type OneRowHeaderDef } from "../pagebypage/OneRowShell"
import { usePageLink } from "../pagebypage/pageLink"
import { useRoomy } from "../pagebypage/useRoomy"
import type { StageReview } from "../review/useStageReview"
import { Announcer } from "./announce"
import { useKeepFocus } from "./useKeepFocus"
import { BuiltPage, type FrameBadge, type FrameTone } from "./BuiltPage"
import type { OutcomeKind } from "@/components/app/screens/pipeline/outcome/outcome"
import { useStageOutcome } from "@/components/app/screens/pipeline/outcome/useStageOutcome"
import { NeedYou, type NeedYouCopy, type NeedYouRow } from "./NeedYou"
import { PageWordList, type WordListPage } from "./PageWordList"

/** One item of a page: a text, a clip or a picture. */
export interface PageItem {
  key: string
  /** The id its place on the built page has. */
  placeId: string
  /** Set when it needs the person: its line in the list under the page. */
  need: Omit<NeedYouRow, "key" | "place"> | null
  /** Its frame shows on the page even when it needs nothing (pictures). */
  badge?: FrameBadge
}

/** What a step that draws a page's items itself gets (`renderPage`). */
export interface PageAt {
  group: BookPageGroup | null
  selectedKey: string | null
  select: (key: string) => void
  /** Beside the page's name: a place for the page's own controls (its version). */
  headerSlot: HTMLElement | null
}

/** What takes the built page's place (`middle`) knows about the selection. */
export interface MiddleAt {
  page: string | null
  key: string | null
  pick: (page: string, key: string) => void
}

export interface BookPageGroup extends WordListPage {
  items: readonly PageItem[]
}

export interface BookPageDef<T extends string> {
  stage: StageName
  header: OneRowHeaderDef<T>
  notice?: ReactNode
  /** null while loading. The pages with something to show, in book order (search and filters applied). */
  groups: readonly BookPageGroup[] | null
  /** Every item that needs the person, whatever the search and the filters show. */
  needs: readonly BookPageGroup[]
  /** "11 pages · 38 texts". */
  summary: ReactNode
  listLabel: string
  /** Changes with the scope (the language): the selection starts over. */
  scope: string
  /** An item outside the search or the filter was picked: they have to go. */
  onShowAll: () => void
  review: StageReview
  copy: NeedYouCopy
  /** Something here has no result yet and the review doesn't list it: the list under the page can't say all is done. */
  incomplete?: boolean
  renderItem?: (key: string, selected: boolean, select: (key: string) => void) => ReactNode
  /** In place of `renderItem`, for a step whose edits belong to a page: it is always on the screen, so it can finish the saves of pages the person left. */
  renderPage?: (at: PageAt) => ReactNode
  /** The page that shows changed. */
  onPage?: (page: string | null) => void
  /** In place of the built page and the list under it (a picture seen larger). */
  middle?: ((at: MiddleAt) => ReactNode) | null
  /** In place of the texts when nothing matches. */
  empty: ReactNode
  /** Under the page's texts: a page that has no built page ("Not on a page"). */
  noPage: ReactNode
  extra?: ReactNode
}

const UNFINISHED: ReadonlySet<OutcomeKind> = new Set<OutcomeKind>(["failed", "busy", "partial", "stopped"])

interface Selection {
  scope: string
  page: string | null
  key: string | null
  /** Where the person picked it: the other two places bring it into view. */
  from: "start" | "list" | "page" | "row"
}

/**
 * A results screen around the book page (results look A): the pages with what they need in words, the page as it was
 * built with a frame on each text that needs the person, what needs the person under it, and the page's texts beside
 * it. A text picked in one place is picked in all of them.
 */
export function BookPageScreen<T extends string>({ stepProps, def }: { stepProps: StepProps; def: BookPageDef<T> }) {
  const { t } = useLingui()
  const { label } = stepProps
  const { outcome } = useStageOutcome({ label, slug: stepProps.plugin.slug, pages: stepProps.pages, hasOutput: true, silent: true })
  const unfinished = def.incomplete === true || (!!outcome && UNFINISHED.has(outcome.kind))
  const { groups, needs, scope } = def
  const [dockMinimized] = useDockMinimized()
  const speechRunning = useStageActivity("speech").isActive
  useResetStageAttentionCollapseAtZero(label, useOutputSummary(label), speechRunning)

  const [picked, setPicked] = useState<Selection>({ scope, page: null, key: null, from: "start" })
  const selection = useMemo<Selection>(() => {
    const has = (page: string | null) => groups?.find((group) => group.key === page)
    const mine = picked.scope === scope ? picked : null
    const at = has(mine?.page ?? null)
    if (mine && at) return at.items.some((item) => item.key === mine.key) ? mine : { ...mine, key: null }
    // The start, and after a search or filter hid the page: the first text that needs the person, else the first page.
    const first = groups?.find((group) => group.items.some((item) => item.need)) ?? groups?.[0]
    return { scope, page: first?.key ?? null, key: first?.items.find((item) => item.need)?.key ?? null, from: "start" }
  }, [groups, picked, scope])

  // A page keeps its place while the person works on it: settling the last text of a list must not jump to another page.
  const settled = useRef(selection)
  settled.current = selection
  // Not before the review is in: until then, which text needs the person first isn't known.
  const { ready } = def.review
  useEffect(() => {
    if (!groups || !ready) return
    if (picked.scope !== scope || (picked.page === null && settled.current.page)) setPicked(settled.current)
  }, [groups, picked, scope, ready])

  const goPage = useCallback(
    (page: string) => {
      const group = groups?.find((candidate) => candidate.key === page)
      setPicked({ scope, page, key: group?.items.find((item) => item.need)?.key ?? null, from: "list" })
    },
    [groups, scope],
  )
  const { onPage, onShowAll } = def
  useEffect(() => onPage?.(selection.page), [onPage, selection.page])
  const pickOn = useCallback((page: string, key: string) => setPicked({ scope, page, key, from: "list" }), [scope])
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null)
  const pick = useCallback(
    (key: string, from: Selection["from"]) => {
      const shown = groups?.find((group) => group.items.some((item) => item.key === key))
      const page = shown ?? needs.find((group) => group.items.some((item) => item.key === key))
      if (!page) return
      if (!shown) onShowAll()
      setPicked({ scope, page: page.key, key, from })
    },
    [groups, needs, scope, onShowAll],
  )
  const selectRow = useCallback((key: string) => pick(key, "row"), [pick])
  const pickNeed = useCallback((key: string) => pick(key, "list"), [pick])

  const keys = useMemo(() => groups?.map((group) => group.key) ?? null, [groups])
  usePageLink(keys, goPage)

  const index = groups?.findIndex((group) => group.key === selection.page) ?? -1
  const group = groups && index >= 0 ? groups[index] : null
  const items = group?.items

  // Several items can share a place (a picture and its description): a click picks the first, the frame shows either.
  const places = useMemo(() => {
    const byPlace = new Map<string, string>()
    for (const item of items ?? []) if (!byPlace.has(item.placeId)) byPlace.set(item.placeId, item.key)
    return byPlace
  }, [items])
  const placeIds = useMemo(() => [...places.keys()], [places])
  const selectedPlace = items?.find((item) => item.key === selection.key)?.placeId ?? null
  const tones = useMemo(() => {
    const map = new Map<string, FrameTone>()
    for (const item of items ?? []) if (item.badge) map.set(item.placeId, "plain")
    for (const item of items ?? []) if (item.need) map.set(item.placeId, "attention")
    if (selectedPlace) map.set(selectedPlace, "selected")
    return map
  }, [items, selectedPlace])
  const badges = useMemo(() => new Map((items ?? []).flatMap((item) => (item.badge ? [[item.placeId, item.badge] as const] : []))), [items])
  const onPickPlace = useCallback(
    (id: string) => {
      // The place that is already selected stays on the item that was picked.
      if (id !== selectedPlace) pick(places.get(id) ?? "", "page")
    },
    [pick, places, selectedPlace],
  )

  // A text picked in the list or on the page comes into view on the right; a clicked one stays where it is.
  const rows = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (selection.from === "row") return
    const box = rows.current
    if (!box) return
    const row = selection.key ? box.querySelector<HTMLElement>(`[data-text-row="${CSS.escape(selection.key)}"]`) : null
    if (!row) {
      box.scrollTop = 0
      return
    }
    const outer = box.getBoundingClientRect()
    const inner = row.getBoundingClientRect()
    const room = outer.height - dockRoom(dockMinimized)
    if (inner.top < outer.top || inner.bottom > outer.top + room) box.scrollTop += inner.top - outer.top - Math.max(12, (room - inner.height) / 3)
  }, [selection.key, selection.page, selection.from, dockMinimized])

  const roomy = useRoomy()
  // The person's fold choice wins until the window crosses the width again.
  const [foldChoice, setFoldChoice] = useState<{ folded: boolean; roomy: boolean } | null>(null)
  const folded = foldChoice && foldChoice.roomy === roomy ? foldChoice.folded : !roomy
  const onFold = useCallback((next: boolean) => setFoldChoice({ folded: next, roomy }), [roomy])

  const needRows = useMemo<NeedYouRow[]>(
    () => needs.flatMap((page) => page.items.flatMap((item) => (item.need ? [{ key: item.key, place: page.title, ...item.need }] : []))),
    [needs],
  )
  const neighbours = useMemo(
    () => (groups && index >= 0 ? [groups[index - 1], groups[index + 1]].flatMap((near) => (near?.page?.hasRendering ? [near.key] : [])) : []),
    [groups, index],
  )
  const loading = groups === null
  const screen = useRef<HTMLDivElement>(null)
  useKeepFocus(
    screen,
    useMemo(() => items?.map((item) => item.key) ?? [], [items]),
    useMemo(() => new Set(items?.flatMap((item) => (item.need && item.need.mark.kind !== "busy" ? [item.key] : []))), [items]),
  )

  return (
    <Announcer>
    <OneRowShell stepProps={stepProps} header={{ ...def.header, count: null, quiet: true }} notice={def.notice} extra={def.extra}>
      <div
        ref={screen}
        data-book-page-screen=""
        style={{ "--dock-room": `${dockRoom(dockMinimized)}px`, ...STEP_INKS } as CSSProperties}
        className={cn("[--step-ink:var(--step-ink-on-paper)] dark:[--step-ink:color-mix(in_oklab,var(--chrome-hex)_62%,white)]", BOOK_PAGE_COLUMNS, folded ? BOOK_PAGE_LIST.folded : BOOK_PAGE_LIST.open)}
      >
        <PageWordList label={label} pages={groups} active={selection.page} onGo={goPage} summary={def.summary} ariaLabel={def.listLabel} folded={folded} onFold={onFold} />
        <div className="flex min-h-0 min-w-0 flex-col pb-[var(--dock-room)]">
          {loading ? (
            <BookPageSkeleton />
          ) : def.middle ? (
            def.middle({ page: selection.page, key: selection.key, pick: pickOn })
          ) : (
            <>
              {group?.page ? (
                <BuiltPage label={label} page={group.page as PipelinePage} ids={placeIds} tones={tones} badges={badges} selectedId={selectedPlace} onPick={onPickPlace} neighbours={neighbours} />
              ) : (
                <div className="mx-2 mb-3 flex min-h-40 shrink items-center justify-center rounded-lg border border-dashed px-8 text-center text-[13.5px] text-balance text-muted-foreground">{group ? def.noPage : null}</div>
              )}
              {def.review.ready && <NeedYou label={label} stage={def.stage} rows={needRows} selectedKey={selection.key} onPick={pickNeed} review={def.review} copy={def.copy} unfinished={unfinished} />}
            </>
          )}
        </div>
        <section aria-label={group?.title} className="flex min-h-0 min-w-0 flex-col">
          {group && (
            <header className="flex h-10 shrink-0 items-center gap-2 px-3.5">
              <h2 className="text-[16px] font-semibold text-foreground">{group.title}</h2>
              <span className="text-[14px] text-muted-foreground tabular-nums">{group.sub}</span>
              <span className="flex-1" />
              {def.renderPage && <span ref={setHeaderSlot} className="flex shrink-0 items-center" />}
              <StepButton label={t`Previous page`} disabled={index <= 0} onClick={() => goPage(groups![index - 1].key)}>
                <ChevronLeft className="size-4" />
              </StepButton>
              <StepButton label={t`Next page`} disabled={index >= groups!.length - 1} onClick={() => goPage(groups![index + 1].key)}>
                <ChevronRight className="size-4" />
              </StepButton>
            </header>
          )}
          <div ref={rows} data-page-texts="" className="min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-pt-2 scroll-pb-[calc(var(--dock-room)+24px)] pt-1 pr-1 pb-[calc(var(--dock-room)+24px)] [scrollbar-width:thin]">
            {loading ? <TextRowsSkeleton /> : !group ? def.empty : def.renderItem && group.items.map((item) => def.renderItem?.(item.key, item.key === selection.key, selectRow))}
            {def.renderPage?.({ group, selectedKey: selection.key, select: selectRow, headerSlot })}
          </div>
        </section>
      </div>
    </OneRowShell>
    </Announcer>
  )
}

/** The room the floating step bar takes at the bottom of each column. */
function dockRoom(minimized: boolean): number {
  return minimized ? 28 : 78
}

/* eslint-disable lingui/no-unlocalized-strings -- Tailwind classes and CSS, not UI text */
/** The step's colour as text: on the book's paper (always light) and, with the theme, on the screen. */
const STEP_INKS = { "--step-ink-on-paper": "color-mix(in oklab, var(--chrome-hex) 86%, black)" }
const BOOK_PAGE_COLUMNS = "grid h-full min-h-0 gap-x-5 pt-3"
/** The page list (open or folded), the page, its texts. */
const BOOK_PAGE_LIST = {
  open: "grid-cols-[196px_minmax(0,1fr)_minmax(0,1.03fr)]",
  folded: "grid-cols-[62px_minmax(0,1fr)_minmax(0,1.06fr)]",
} as const
/* eslint-enable lingui/no-unlocalized-strings */

function StepButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-8 place-items-center rounded-md text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-35"
    >
      {children}
    </button>
  )
}

function BookPageSkeleton() {
  return (
    <div aria-hidden data-skeleton="book-page" className="mx-2 flex aspect-[4/3] w-auto flex-col gap-3 rounded-[4px] border bg-card p-6">
      <span className="h-3 w-2/5 rounded bg-muted-foreground/15" />
      <span className="min-h-0 flex-1 rounded bg-muted" />
      <span className="h-2.5 w-3/4 rounded bg-muted" />
    </div>
  )
}

export function TextRowsSkeleton() {
  return Array.from({ length: 5 }, (_, index) => (
    <div key={index} aria-hidden className="flex flex-col gap-2.5 px-3.5 py-3">
      <span className="h-2.5 w-3/5 rounded bg-muted" />
      <span className="h-3.5 w-4/5 rounded bg-muted-foreground/15" />
    </div>
  ))
}

/** The screen before its step's data (boot and step loader): the same three columns. */
export function BookPageColumnsSkeleton() {
  const { t } = useLingui()
  const folded = !useRoomy()
  return (
    <div style={{ "--dock-room": "0px" } as CSSProperties} className={cn(BOOK_PAGE_COLUMNS, folded ? BOOK_PAGE_LIST.folded : BOOK_PAGE_LIST.open)}>
      <PageWordList label="" pages={null} active={null} onGo={() => {}} summary={null} ariaLabel={t`Loading…`} folded={folded} onFold={() => {}} />
      <div className="min-w-0">
        <BookPageSkeleton />
      </div>
      <div className="min-w-0 pt-11">
        <TextRowsSkeleton />
      </div>
    </div>
  )
}
