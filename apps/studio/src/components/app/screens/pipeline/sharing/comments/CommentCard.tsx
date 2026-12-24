import type { ReactNode } from "react"
import { Link } from "@tanstack/react-router"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import { Check, LayoutGrid, MapPinOff, MessageCircleQuestion, RotateCcw, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { RelativeTime } from "@/components/publication-feedback/RelativeTime"
import { SELECTED } from "@/components/app/screens/pipeline/steps/shared/bookpage/marks"
import type { DashboardData, DashThread } from "@/components/pipeline/stages/publish/dashboard/dashboard-data"
import type { CommentLocation } from "@/components/pipeline/stages/publish/dashboard/FeedbackPage"
import { useCommentsMode } from "@/components/pipeline/stages/storyboard/components/feedback/use-comments-mode"
import { ReplyComposer } from "@/components/pipeline/stages/publish/dashboard/FeedbackParts"
import { formatPublishDateTime } from "@/components/pipeline/stages/publish/expiry-options"
import { cn } from "@/lib/utils"
import { QUIET } from "../link/parts"
import { Avatar } from "../readers/ReadersTab"

export interface CommentCardProps {
  data: DashboardData
  thread: DashThread
  /** Its page as the page list names it. */
  place: string
  open: boolean
  onOpen: (id: string) => void
  location: CommentLocation | undefined
  /** Resolved here a moment ago: it can still be taken back. */
  held: boolean
  failed: boolean
  drafts: Map<string, string>
  onResolve: (id: string) => void
  onUndo: (id: string) => void
  onReopen: (id: string) => void
}

/** A reader's comment. The open one has the whole conversation, the reply and what to do about it. */
export function CommentCard({ data, thread, place, open, onOpen, location, held, failed, drafts, onResolve, onUndo, onReopen }: CommentCardProps) {
  const { t, i18n } = useLingui()
  const { version, replies } = thread
  const resolved = thread.resolved || held
  return (
    <article
      data-text-row={thread.id}
      tabIndex={-1}
      aria-label={t`Comment by ${thread.authorName}`}
      className={cn("group relative flex flex-col gap-2.5 rounded-xl px-3.5 py-3.5 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", open ? SELECTED : "hover:bg-muted/60")}
    >
      {!open && (
        <button
          type="button"
          aria-label={t`Open the comment by ${thread.authorName}`}
          onClick={() => onOpen(thread.id)}
          className="absolute inset-0 z-10 cursor-pointer rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        />
      )}
      <header className="flex items-start gap-3">
        <Avatar name={thread.authorName} color={thread.authorColor} />
        <div className="flex min-w-0 flex-1 flex-col">
          <h4 dir="auto" className="truncate text-[14.5px] leading-5 font-semibold text-foreground">
            {thread.authorName}
          </h4>
          <p className="text-[12.5px] leading-[18px] text-muted-foreground" title={formatPublishDateTime(thread.createdAt, i18n.locale)}>
            {place} · <RelativeTime iso={thread.createdAt} />
            {version !== null && (
              <>
                {" · "}
                <Trans>left on version {version}</Trans>
              </>
            )}
          </p>
        </div>
        {resolved && !held && (
          <span className="flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[12px] font-medium text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
            <Check aria-hidden className="size-3" />
            <Trans>Resolved</Trans>
          </span>
        )}
      </header>

      <Spot location={location} version={version} />

      <p dir="auto" className="text-[14.5px] leading-[21px] break-words whitespace-pre-wrap text-foreground">
        {thread.body}
      </p>

      {!open && replies.length > 0 && (
        <p className="text-[12.5px] text-muted-foreground">
          <Plural value={replies.length} one="# reply" other="# replies" />
        </p>
      )}
      {open && replies.length > 0 && (
        <ol aria-label={t`Replies`} className="flex list-none flex-col gap-3 border-l-2 border-foreground/10 pl-3.5">
          {replies.map((reply) => (
            <li key={reply.id} className="flex flex-col gap-0.5">
              <p className="flex min-w-0 items-baseline gap-2">
                <span dir="auto" className="min-w-0 truncate text-[13.5px] font-semibold text-foreground">
                  {reply.authorName}
                </span>
                <RelativeTime iso={reply.createdAt} className="shrink-0 text-[12px] text-muted-foreground" />
              </p>
              <p dir="auto" className="text-[13.5px] leading-5 break-words whitespace-pre-wrap text-foreground/85">
                {reply.body}
              </p>
            </li>
          ))}
        </ol>
      )}

      {open && (
        <>
          <ReplyComposer key={thread.id} data={data} thread={thread} drafts={drafts} />
          <div className="flex flex-wrap items-center gap-2">
            {held ? (
              <span data-stays="" className="flex h-9 items-center gap-1 text-[13.5px] font-medium text-emerald-800 dark:text-emerald-300">
                <Check aria-hidden className="size-4" />
                <span role="status">
                  <Trans>Resolved</Trans>
                </span>
                <Button variant="ghost" size="sm" className={QUIET} onClick={() => onUndo(thread.id)}>
                  <Undo2 aria-hidden />
                  <Trans>Undo</Trans>
                </Button>
              </span>
            ) : thread.resolved ? (
              <Button variant="outline" size="sm" className={cn(QUIET, "h-9 px-3")} disabled={!data.link.workerReachable} onClick={() => onReopen(thread.id)}>
                <RotateCcw aria-hidden />
                <Trans>Reopen</Trans>
              </Button>
            ) : (
              <Button variant="outline" size="sm" className={cn(QUIET, "h-9 px-3")} disabled={!data.link.workerReachable} onClick={() => onResolve(thread.id)}>
                <Check aria-hidden />
                <Trans>Resolve</Trans>
              </Button>
            )}
            <FixLink label={data.link.bookLabel} thread={thread} />
            {failed && !resolved && (
              <span role="alert" className="text-[13px] font-medium text-amber-800 dark:text-amber-300">
                <Trans>That didn't resolve. Try again.</Trans>
              </span>
            )}
          </div>
        </>
      )}
    </article>
  )
}

/** The page's own screen, where what the reader means can be changed. In Storyboard the comment opens beside the page. */
function FixLink({ label, thread }: { label: string; thread: DashThread }) {
  const { open } = useCommentsMode(label)
  if (thread.quiz)
    return (
      <Button asChild variant="ghost" size="sm" className={cn(QUIET, "h-9")}>
        <Link to="/pipeline/$label/$step" params={{ label, step: "quizzes" }}>
          <MessageCircleQuestion aria-hidden />
          <Trans>Fix in Quizzes</Trans>
        </Link>
      </Button>
    )
  if (!thread.pageId) return null
  return (
    <Button asChild variant="ghost" size="sm" className={cn(QUIET, "h-9")}>
      <Link to="/pipeline/$label/pages/$pageId" params={{ label, pageId: thread.pageId }} onClick={() => open(thread.id, thread.pageSectionId)}>
        <LayoutGrid aria-hidden />
        <Trans>Fix in Storyboard</Trans>
      </Link>
    </Button>
  )
}

/** What the comment is on: the words it was pinned to, the picture, or that the spot is gone. */
function Spot({ location, version }: { location: CommentLocation | undefined; version: number | null }) {
  if (!location || location.kind === "loading" || location.kind === "unavailable") return null
  if (location.kind === "moved")
    return (
      <p className="flex items-start gap-2 text-[13px] leading-5 font-medium text-amber-800 dark:text-amber-300">
        <MapPinOff aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        {version !== null ? <Trans>This spot has moved since version {version}.</Trans> : <Trans>What this comment was on isn't on the page any more.</Trans>}
      </p>
    )
  const quote = (children: ReactNode) => (
    <p dir="auto" className="line-clamp-2 border-l-2 border-indigo-300 pl-2.5 text-[13.5px] leading-5 text-muted-foreground dark:border-indigo-400/60">
      {children}
    </p>
  )
  if (location.kind === "page") return quote(<Trans>On the page as a whole</Trans>)
  if (location.picture) return quote(location.quote ? <Trans>On the picture: {location.quote}</Trans> : <Trans>On a picture</Trans>)
  return quote(location.quote ?? <Trans>On the marked spot</Trans>)
}
