import { useEffect, useRef, type ReactNode } from "react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { ArrowRight, Check, Loader2, WifiOff } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { RelativeTime } from "@/components/publication-feedback/RelativeTime"
import { isPlacedPin, usePageComments, type PageCommentsValue, type PagePin } from "@/components/app/screens/pipeline/canvas/comments/PageComments"
import { cn } from "@/lib/utils"
import { CommentPlace } from "./CommentPlace"
import { AuthorDot, PinPlace } from "./commentParts"

const rowId = (threadId: string) => `comment-row-${threadId}`

/** The Comments tab: what the readers of the shared book said about the page on the canvas. */
export function CommentsPanel({ pageName }: { pageName: string | null }) {
  const comments = usePageComments()
  const selectedId = comments?.selected?.thread.root.id ?? null
  // Back from a comment, the focus returns to its row.
  const last = useRef<string | null>(null)
  useEffect(() => {
    if (selectedId) last.current = selectedId
    else if (last.current) {
      const row = document.getElementById(rowId(last.current))
      last.current = null
      if (row && (document.activeElement === document.body || !document.activeElement)) row.focus()
    }
  }, [selectedId])
  if (!comments) return null
  return (
    <CommentPlace comments={comments}>
      <PageList comments={comments} pageName={pageName} />
    </CommentPlace>
  )
}

function PageList({ comments, pageName }: { comments: PageCommentsValue; pageName: string | null }) {
  const { t } = useLingui()
  const { pins, waiting, next } = comments
  const withPin = pins.filter((pin) => isPlacedPin(pin) || pin.reason === "measuring")
  const loose = pins.filter((pin) => !withPin.includes(pin))
  const nextPage = next?.pageNumber
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {pageName && (
        <div className="flex shrink-0 items-baseline gap-2 px-4 pt-2.5 pb-1.5">
          <h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold">{pageName}</h2>
          {waiting > 0 && <span className="shrink-0 text-[12.5px] text-muted-foreground tabular-nums">{t`${plural(waiting, { one: "# waiting", other: "# waiting" })}`}</span>}
        </div>
      )}
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col px-2 pb-4">
          {comments.loading ? (
            <p role="status" className="flex items-center gap-2 px-2 py-2 text-[12.5px] text-muted-foreground">
              <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" />
              <Trans>Loading the comments…</Trans>
            </p>
          ) : comments.failed ? (
            <p role="status" className="mx-2 mt-1 flex items-center gap-2.5 rounded-xl border border-amber-300 p-3 text-[13px] font-semibold dark:border-amber-500/40">
              <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                <WifiOff className="size-3.5" />
              </span>
              <Trans>Can't reach the comments right now</Trans>
            </p>
          ) : !pageName ? (
            <p className="px-2 py-2 text-[12.5px] leading-relaxed text-muted-foreground">
              <Trans>Comments on quizzes are in Sharing.</Trans>
            </p>
          ) : pins.length === 0 ? (
            <p className="px-2 py-1 text-[12.5px] text-muted-foreground">
              <Trans>Nothing waiting on this page.</Trans>
            </p>
          ) : (
            <>
              <Rows pins={withPin} comments={comments} />
              {loose.length > 0 && (
                <div className={cn(withPin.length > 0 && "mt-3 border-t pt-3")}>
                  <h3 className="px-2 pb-1 text-[12px] font-medium text-muted-foreground">
                    <Trans>Without a pin</Trans>
                  </h3>
                  <Rows pins={loose} comments={comments} />
                </div>
              )}
            </>
          )}
        </div>
      </ScrollArea>
      {next && (
        <div className="flex shrink-0 items-center gap-2 border-t px-4 py-2.5">
          <span className="min-w-0 flex-1 text-[12.5px] text-muted-foreground">
            <Trans>Next with comments: page {nextPage}</Trans>
          </span>
          <Button variant="quiet" size="compact" aria-label={t`Go to page ${nextPage}`} onClick={() => comments.goToPage(next.pageId)}>
            <ArrowRight aria-hidden />
            <Trans>Go</Trans>
          </Button>
        </div>
      )}
    </div>
  )
}

function Rows({ pins, comments }: { pins: PagePin[]; comments: PageCommentsValue }): ReactNode {
  if (pins.length === 0) return null
  return (
    <ul className="flex flex-col gap-1">
      {pins.map((pin) => {
        const { root } = pin.thread
        const resolved = pin.thread.resolved || comments.held.isHeld(root.id)
        return (
          <li key={root.id}>
            <button
              type="button"
              id={rowId(root.id)}
              onClick={() => comments.select(root.id)}
              className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <AuthorDot name={root.author_name} color={root.author_color} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-[13px] leading-[1.45]">
                <span className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 truncate font-semibold">{root.author_name}</span>
                  {resolved ? (
                    <span className="flex shrink-0 items-center gap-1 text-[12px] font-medium text-emerald-700 dark:text-emerald-300">
                      <Check aria-hidden className="size-3" />
                      <Trans>Resolved</Trans>
                    </span>
                  ) : (
                    <RelativeTime iso={root.created_at} className="shrink-0 text-[12px] text-muted-foreground" />
                  )}
                </span>
                <PinPlace pin={pin} className="line-clamp-2" />
                <span className="line-clamp-4 break-words whitespace-pre-wrap">{root.body}</span>
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
