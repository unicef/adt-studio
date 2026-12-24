import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import { CheckCircle2, ChevronLeft, ChevronRight, CloudOff, MessagesSquare, Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { RefreshCommentsButton } from "@/components/publication-feedback/RefreshCommentsButton"
import { usePipelineState } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { showNearest } from "@/components/app/screens/pipeline/shared/showNearest"
import { BuiltPage } from "@/components/app/screens/pipeline/steps/shared/bookpage/BuiltPage"
import { PageWordList, type WordListPage } from "@/components/app/screens/pipeline/steps/shared/bookpage/PageWordList"
import { useKeepFocus } from "@/components/app/screens/pipeline/steps/shared/bookpage/useKeepFocus"
import { useRoomy } from "@/components/app/screens/pipeline/steps/shared/pagebypage/useRoomy"
import type { DashboardData, DashThread } from "@/components/pipeline/stages/publish/dashboard/dashboard-data"
import { FeedbackSortMenu } from "@/components/pipeline/stages/publish/dashboard/FeedbackParts"
import type { FeedbackView } from "@/components/pipeline/stages/publish/dashboard/feedback-view"
import { QuizCommentPreview } from "@/components/pipeline/stages/publish/dashboard/QuizCommentPreview"
import type { FeedbackWorkspace } from "@/components/pipeline/stages/publish/dashboard/use-feedback-workspace"
import { cn } from "@/lib/utils"
import { EmptyState } from "../EmptyState"
import { FOCUS } from "../link/parts"
import { CommentCard } from "./CommentCard"
import { CommentList, type CommentRow } from "./CommentList"
import { NO_PAGE, pageKeyOf, useCommentPages } from "./commentPages"
import { PagePins } from "./PagePins"

const NO_IDS: readonly string[] = []
const NO_TONES = new Map<string, never>()

/** The book page's columns (`BookPageScreen`): the page list open or folded, the page, what goes with it. */
const COLUMNS = {
  open: "grid-cols-[196px_minmax(0,1fr)_minmax(0,1.03fr)]",
  folded: "grid-cols-[62px_minmax(0,1fr)_minmax(0,1.06fr)]",
} as const

/**
 * What readers wrote, around the page it is about: the pages and how many comments wait on each, the page with the
 * readers' pins, every comment of the book under it, and the page's comments beside it.
 */
export function CommentsTab({ label, data, ws }: { label: string; data: DashboardData; ws: FeedbackWorkspace }) {
  const { t } = useLingui()
  const { pages } = usePipelineState(label)
  const { held, list, selected, setSelectedId, waitingNow, view, query } = ws
  const isWaiting = useCallback((thread: DashThread) => !thread.resolved && !held.has(thread.id), [held])
  const groups = useCommentPages(pages, data.allThreads, isWaiting)
  const titles = useMemo(() => new Map(groups.map((group) => [group.key, group.title])), [groups])
  const placeOf = useCallback((thread: DashThread) => titles.get(pageKeyOf(thread)) ?? thread.pageLabel, [titles])

  // The page stays while the person works on it: settling its last comment must not jump to another page.
  const [picked, setPicked] = useState<string | null>(null)
  const first = selected ? pageKeyOf(selected) : null
  useEffect(() => {
    if (picked === null && ws.ready && first) setPicked(first)
  }, [first, picked, ws.ready])
  const wanted = picked ?? first
  const index = Math.max(0, groups.findIndex((group) => group.key === wanted))
  const group: WordListPage | undefined = groups[index]
  const key = group?.key ?? null

  const here = useMemo(() => list.filter((thread) => pageKeyOf(thread) === key), [list, key])
  const open = selected && pageKeyOf(selected) === key ? selected : null

  const pick = useCallback(
    (id: string) => {
      const thread = data.allThreads.find((candidate) => candidate.id === id)
      if (!thread) return
      setSelectedId(id)
      setPicked(pageKeyOf(thread))
    },
    [data.allThreads, setSelectedId],
  )
  const goPage = useCallback(
    (next: string) => {
      setPicked(next)
      const top = list.find((thread) => pageKeyOf(thread) === next)
      if (top) setSelectedId(top.id)
    },
    [list, setSelectedId],
  )

  // A comment picked elsewhere comes into view on the right.
  const cards = useRef<HTMLDivElement>(null)
  const openId = open?.id ?? null
  useEffect(() => {
    if (openId) showNearest(cards.current?.querySelector(`[data-text-row="${CSS.escape(openId)}"]`))
  }, [openId])

  const roomy = useRoomy()
  const [foldChoice, setFoldChoice] = useState<{ folded: boolean; roomy: boolean } | null>(null)
  const folded = foldChoice && foldChoice.roomy === roomy ? foldChoice.folded : !roomy
  const onFold = useCallback((next: boolean) => setFoldChoice({ folded: next, roomy }), [roomy])

  const screen = useRef<HTMLDivElement>(null)
  useKeepFocus(
    screen,
    useMemo(() => here.map((thread) => thread.id), [here]),
    useMemo(() => new Set(here.filter(isWaiting).map((thread) => thread.id)), [here, isWaiting]),
  )

  const rows = useMemo<CommentRow[]>(() => list.map((thread) => ({ thread, place: placeOf(thread), settled: held.has(thread.id) })), [held, list, placeOf])
  const middle = useRef<HTMLDivElement>(null)
  const neighbours = useMemo(() => [groups[index - 1], groups[index + 1]].flatMap((near) => (near?.page?.hasRendering ? [near.key] : [])), [groups, index])

  if (data.status === "error")
    return (
      <Centered>
        <EmptyState icon={CloudOff} title={<Trans>Can't reach the comments</Trans>} body={<Trans>The sharing service isn't answering. Every comment is safe and comes back here once it does.</Trans>} />
      </Centered>
    )
  if (data.status === "loading") return <CommentsLoading />
  if (data.allThreads.length === 0)
    return (
      <Centered>
        <EmptyState
          icon={MessagesSquare}
          title={<Trans>No comments yet</Trans>}
          body={data.link.comments ? <Trans>When readers leave a comment, it lands here first.</Trans> : <Trans>Comments are off for this link. Turn them on in Link settings.</Trans>}
        >
          <div className="pt-1">
            <RefreshCommentsButton bookLabel={label} />
          </div>
        </EmptyState>
      </Centered>
    )

  const listTitle =
    list.length === 0 ? (
      query !== "" ? (
        <Trans>Nothing matches “{query}”</Trans>
      ) : view === "resolved" ? (
        <Trans>Nothing resolved yet</Trans>
      ) : (
        <Trans>Nothing waiting on you</Trans>
      )
    ) : query !== "" ? (
      <Plural value={list.length} one="# comment found" other="# comments found" />
    ) : view === "waiting" ? (
      waitingNow > 0 ? <Plural value={waitingNow} one="# comment waiting on you" other="# comments waiting on you" /> : <Trans>Nothing waiting on you</Trans>
    ) : view === "resolved" ? (
      <Plural value={list.length} one="# resolved comment" other="# resolved comments" />
    ) : (
      <Plural value={list.length} one="# comment" other="# comments" />
    )

  return (
    <div ref={screen} data-testid="sharing-comments" className={cn("grid h-full min-h-0 gap-x-5 px-6 pt-3", folded ? COLUMNS.folded : COLUMNS.open)}>
      <PageWordList
        label={label}
        pages={groups}
        active={key}
        onGo={goPage}
        folded={folded}
        onFold={onFold}
        ariaLabel={t`Pages and their comments`}
        summary={
          <>
            <Plural value={pages.length} one="# page" other="# pages" /> · <Plural value={waitingNow} one="# waiting" other="# waiting" />
          </>
        }
      />
      <div ref={middle} className="flex min-h-0 min-w-0 flex-col pb-[var(--dock-room)]">
        {group?.page ? (
          <>
            <BuiltPage label={label} page={group.page} ids={NO_IDS} tones={NO_TONES} selectedId={null} onPick={ignore} neighbours={neighbours} />
            <PagePins key={group.key} root={middle} label={label} page={group.page} threads={here} selectedId={openId} onSelect={pick} onLocate={ws.locate} />
          </>
        ) : group && group.key !== NO_PAGE ? (
          <QuizOfComments label={label} threads={data.allThreads.filter((thread) => pageKeyOf(thread) === key)} open={open} onSelect={pick} onLocate={ws.locate} />
        ) : (
          <div className="mx-2 mb-3 flex min-h-40 shrink items-center justify-center rounded-lg border border-dashed px-8 text-center text-[13.5px] text-balance text-muted-foreground">
            <Trans>These comments aren't tied to a page Studio can find.</Trans>
          </div>
        )}
        <CommentList rows={rows} title={listTitle} selectedId={openId} onPick={pick} onNext={ws.nextWaiting ? () => pick(ws.nextWaiting!.id) : null} />
      </div>
      <section aria-label={group ? t`Comments on ${group.title}` : t`Comments`} className="flex min-h-0 min-w-0 flex-col">
        <Filters label={label} ws={ws} />
        <div className="flex h-10 shrink-0 items-center gap-1 px-3.5">
          <h3 className="min-w-0 truncate text-[16px] font-semibold text-foreground">{group?.title}</h3>
          <span className="flex-1" />
          <PageButton label={t`Previous page`} to={groups[index - 1]?.key} onGo={goPage}>
            <ChevronLeft aria-hidden className="size-4" />
          </PageButton>
          <PageButton label={t`Next page`} to={groups[index + 1]?.key} onGo={goPage}>
            <ChevronRight aria-hidden className="size-4" />
          </PageButton>
        </div>
        <div ref={cards} className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain scroll-pt-2 scroll-pb-[calc(var(--dock-room)+16px)] pt-1 pr-1 pb-[calc(var(--dock-room)+16px)] [scrollbar-width:thin]">
          {here.length === 0 ? (
            <EmptyState
              icon={query !== "" ? Search : view === "waiting" ? CheckCircle2 : MessagesSquare}
              title={
                query !== "" ? (
                  <Trans>Nothing on this page matches “{query}”</Trans>
                ) : view === "waiting" ? (
                  <Trans>Nothing waiting on this page</Trans>
                ) : view === "resolved" ? (
                  <Trans>Nothing resolved on this page</Trans>
                ) : (
                  <Trans>No comments on this page</Trans>
                )
              }
              body={list.length > 0 ? <Trans>The list under the page has the other pages' comments.</Trans> : view === "waiting" && query === "" ? <Trans>When readers leave a comment, it lands here first.</Trans> : undefined}
            />
          ) : (
            here.map((thread) => (
              <CommentCard
                key={thread.id}
                data={data}
                thread={thread}
                place={placeOf(thread)}
                open={thread.id === openId}
                onOpen={pick}
                location={ws.locations.get(thread.id)}
                held={held.has(thread.id)}
                failed={ws.failed.has(thread.id)}
                drafts={ws.drafts}
                onResolve={ws.hold}
                onUndo={ws.undo}
                onReopen={(id) => void data.resolve(id, false).catch(() => undefined)}
              />
            ))
          )}
        </div>
      </section>
    </div>
  )
}

const ignore = () => {}

/** Waiting, Resolved and All; the search opens in their place, so the row keeps one line. */
function Filters({ label, ws }: { label: string; ws: FeedbackWorkspace }) {
  const { t } = useLingui()
  const [searching, setSearching] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const all = ws.stats.waiting + ws.stats.resolved
  const views: readonly [FeedbackView, ReactNode, number][] = [
    ["waiting", <Trans key="waiting">Waiting</Trans>, ws.waitingNow],
    ["resolved", <Trans key="resolved">Resolved</Trans>, all - ws.waitingNow],
    ["all", <Trans key="all">All</Trans>, all],
  ]
  const close = () => {
    ws.setQuery("")
    setSearching(false)
    requestAnimationFrame(() => button.current?.focus())
  }
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 px-3.5">
      {searching ? (
        <label className="relative flex min-w-0 flex-1 items-center">
          <Search aria-hidden className="pointer-events-none absolute left-2.5 size-4 text-muted-foreground" />
          <input
            autoFocus
            type="search"
            value={ws.query}
            onChange={(event) => ws.setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") close()
            }}
            placeholder={t`Search comments`}
            aria-label={t`Search comments`}
            className={cn("h-9 w-full rounded-lg border bg-background pr-9 pl-9 text-[13.5px] [&::-webkit-search-cancel-button]:hidden", FOCUS)}
          />
          <Button variant="ghost" size="icon" aria-label={t`Close the search`} className="absolute right-1 size-7" onClick={close}>
            <X aria-hidden className="size-4" />
          </Button>
        </label>
      ) : (
        <>
          <div role="group" aria-label={t`Which comments`} className="-ml-1 flex min-w-0 items-center gap-0.5">
            {views.map(([id, words, count]) => (
              <button
                key={id}
                type="button"
                aria-pressed={ws.view === id}
                onClick={() => ws.setView(id)}
                className={cn(
                  "flex h-8 items-center gap-1 rounded-lg px-2.5 text-[13.5px] whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none",
                  FOCUS,
                  ws.view === id ? "bg-muted font-semibold text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                {words} <span className="tabular-nums">{count}</span>
              </button>
            ))}
          </div>
          <span className="flex-1" />
          <Button ref={button} variant="ghost" size="icon" aria-label={t`Search comments`} title={t`Search comments`} className="size-8 shrink-0 text-muted-foreground" onClick={() => setSearching(true)}>
            <Search aria-hidden className="size-4" />
          </Button>
        </>
      )}
      <FeedbackSortMenu ws={ws} />
      <RefreshCommentsButton bookLabel={label} />
    </div>
  )
}

function PageButton({ label, to, onGo, children }: { label: string; to: string | undefined; onGo: (key: string) => void; children: ReactNode }) {
  return (
    <Button variant="ghost" size="icon" aria-label={label} title={label} disabled={to === undefined} className="size-8" onClick={() => to !== undefined && onGo(to)}>
      {children}
    </Button>
  )
}

/** A quiz isn't a page Storyboard builds: its words are drawn from the Quizzes step, with the pins on them. */
function QuizOfComments({ label, threads, open, onSelect, onLocate }: { label: string; threads: DashThread[]; open: DashThread | null; onSelect: (id: string) => void; onLocate: FeedbackWorkspace["locate"] }) {
  const { t } = useLingui()
  const thread = open ?? threads[0]
  if (!thread) return null
  return (
    <div role="region" aria-label={thread.pageLabel || t`A quiz`} tabIndex={0} className={cn("min-h-0 shrink overflow-y-auto overscroll-contain rounded-md px-2 pb-3 [scrollbar-width:thin]", FOCUS)}>
      <div className="rounded-lg border bg-card">
        <QuizCommentPreview key={thread.quiz?.id} bookLabel={label} thread={thread} threads={threads} onSelectThread={onSelect} onLocate={onLocate} />
      </div>
    </div>
  )
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="mx-auto flex h-full w-full max-w-[620px] flex-col justify-center px-6 pb-[var(--dock-room)]">{children}</div>
}

function CommentsLoading() {
  return (
    <div role="status" data-skeleton="sharing-comments" style={{ gridTemplateColumns: "196px 1fr 1.03fr" } as CSSProperties} className="grid h-full gap-x-5 px-6 pt-5 motion-safe:animate-pulse">
      <span className="sr-only">
        <Trans>Loading comments</Trans>
      </span>
      {[0, 1, 2].map((column) => (
        <div key={column} aria-hidden className="flex flex-col gap-4">
          {(column === 1 ? ["h-72"] : ["h-12", "h-12", "h-12", "h-12"]).map((height, row) => (
            <span key={row} className={cn("rounded-lg bg-muted", height)} />
          ))}
        </div>
      ))}
    </div>
  )
}
