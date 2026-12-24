import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Check, ChevronDown, ChevronLeft, ChevronUp, CircleCheck, Loader2, RotateCcw, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Textarea } from "@/components/ui/textarea"
import { RelativeTime } from "@/components/publication-feedback/RelativeTime"
import type { PageCommentsValue, PagePin } from "@/components/app/screens/pipeline/canvas/comments/PageComments"
import { AuthorDot, PinPlace } from "./commentParts"

// eslint-disable-next-line lingui/no-unlocalized-strings -- key names, not user text
const SEND_KEY = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl"

const STEP_BUTTON =
  "grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
const LINK_BUTTON =
  "rounded px-1 font-semibold text-[color-mix(in_srgb,var(--chrome-hex)_85%,var(--foreground))] underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:text-[color-mix(in_srgb,var(--chrome-hex)_45%,var(--foreground))]"

/** One comment: who, when, what it is on, the answers, answering it, and Resolve. It doesn't know where it is shown (`CommentPlace`). */
export function CommentReader({ pin, comments }: { pin: PagePin; comments: PageCommentsValue }) {
  const { t } = useLingui()
  const { thread } = pin
  const { root } = thread
  const rootRef = useRef<HTMLDivElement>(null)
  const replies = thread.replies.filter((entry) => entry.deleted_at === null)
  const position = comments.index + 1
  const total = comments.pins.length
  const close = () => {
    // Focus leaves with this view; the list takes it back to the comment's row.
    ;(document.activeElement as HTMLElement | null)?.blur()
    comments.select(null)
  }

  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true })
  }, [])

  return (
    <div
      ref={rootRef}
      role="group"
      tabIndex={-1}
      aria-label={t`Comment from ${root.author_name}`}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return
        event.stopPropagation()
        close()
      }}
      className="flex min-h-0 flex-1 flex-col outline-none"
    >
      <div className="flex shrink-0 items-center gap-1 px-2.5 pt-1.5 pb-1">
        <button type="button" onClick={close} className="flex h-7 min-w-0 items-center gap-1.5 rounded-md pr-2 pl-1 text-[13px] font-semibold transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <ChevronLeft aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">
            <Trans>All on this page</Trans>
          </span>
        </button>
        <span className="flex-1" />
        {total > 1 && (
          <>
            <button type="button" aria-label={t`Previous comment`} title={t`Previous comment`} onClick={() => comments.step(-1)} className={STEP_BUTTON}>
              <ChevronUp aria-hidden className="size-4" />
            </button>
            <span className="text-[12px] whitespace-nowrap text-muted-foreground tabular-nums">
              <Trans>
                {position} of {total}
              </Trans>
            </span>
            <button type="button" aria-label={t`Next comment`} title={t`Next comment`} onClick={() => comments.step(1)} className={STEP_BUTTON}>
              <ChevronDown aria-hidden className="size-4" />
            </button>
          </>
        )}
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-3 px-4 pt-2 pb-5 text-[13.5px] leading-relaxed">
          <div className="flex items-center gap-2.5">
            <AuthorDot name={root.author_name} color={root.author_color} />
            <div className="flex min-w-0 flex-col leading-snug">
              <span className="truncate text-[13px] font-semibold">{root.author_name}</span>
              <span className="text-[12px] text-muted-foreground">
                <RelativeTime iso={root.created_at} />
                {pin.stale && (
                  <>
                    {" · "}
                    <Trans>Left on version {thread.version}</Trans>
                  </>
                )}
              </span>
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <PinPlace pin={pin} />
            <p className="break-words whitespace-pre-wrap">{root.body}</p>
          </div>

          <div className="flex flex-col gap-3 border-t pt-3">
            {replies.length > 0 && (
              <ol className="flex flex-col gap-3">
                {replies.map((entry) => (
                  <li key={entry.id} className="flex items-start gap-2.5">
                    <AuthorDot name={entry.author_name} color={entry.author_color} />
                    <div className="min-w-0 flex-1 text-[13px] leading-[1.45]">
                      <div className="flex items-baseline gap-2">
                        <span className="min-w-0 flex-1 truncate font-semibold">{entry.author_name}</span>
                        <RelativeTime iso={entry.created_at} className="shrink-0 text-[12px] text-muted-foreground" />
                      </div>
                      <p className="break-words whitespace-pre-wrap">{entry.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
            <ReplyBox key={root.id} pin={pin} onSend={comments.reply} drafts={comments.drafts} />
          </div>

          <div className="border-t pt-3">
            <KeepFocus>
              <ResolveRow pin={pin} comments={comments} />
            </KeepFocus>
          </div>
        </div>
      </ScrollArea>
    </div>
  )
}

function ReplyBox({ pin, onSend, drafts }: { pin: PagePin; onSend: PageCommentsValue["reply"]; drafts: PageCommentsValue["drafts"] }) {
  const { t } = useLingui()
  const { id } = pin.thread.root
  const [body, setBody] = useState(() => drafts.get(id) ?? "")
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)
  const author = pin.thread.root.author_name
  const send = async () => {
    const text = body.trim()
    if (text === "" || sending) return
    setSending(true)
    setFailed(false)
    try {
      await onSend(pin.thread, text)
      drafts.delete(id)
      setBody("")
    } catch {
      setFailed(true)
    } finally {
      setSending(false)
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <Textarea
        value={body}
        rows={2}
        readOnly={sending}
        placeholder={t`Reply to ${author}…`}
        aria-label={t`Reply to ${author}`}
        onChange={(event) => {
          setBody(event.target.value)
          drafts.set(id, event.target.value)
          setFailed(false)
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return
          event.preventDefault()
          void send()
        }}
        className="min-h-0 resize-none rounded-lg bg-card text-[13px] leading-snug [field-sizing:content] max-h-40"
      />
      <div className="flex items-center gap-2">
        {failed ? (
          <span role="alert" className="min-w-0 flex-1 text-[12px] text-destructive">
            <Trans>That reply didn't send.</Trans>
          </span>
        ) : (
          <span className="min-w-0 flex-1 text-[12px] text-muted-foreground">
            <Trans>{SEND_KEY} Enter to send</Trans>
          </span>
        )}
        <Button
          size="sm"
          className="h-8 rounded-lg bg-[var(--chrome-hex)] px-3 text-[13px] font-semibold text-white hover:bg-[color-mix(in_srgb,var(--chrome-hex)_88%,black)]"
          disabled={body.trim() === "" || sending}
          onClick={() => void send()}
        >
          {sending && <Loader2 aria-hidden className="motion-safe:animate-spin" />}
          {failed ? <Trans>Try again</Trans> : <Trans>Reply</Trans>}
        </Button>
      </div>
    </div>
  )
}

/** Each answer takes its own button away (Resolve, Undo, Reopen, Try again): the keyboard goes to the one that comes in its place. */
function KeepFocus({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const inside = useRef(false)
  // After every draw: a button that was taken away leaves the focus on the page's body, and says no blur.
  useLayoutEffect(() => {
    if (inside.current && document.activeElement === document.body) box.current?.querySelector("button")?.focus()
  })
  return (
    <div ref={box} onFocus={() => (inside.current = true)} onBlur={() => (inside.current = false)}>
      {children}
    </div>
  )
}

function ResolveRow({ pin, comments }: { pin: PagePin; comments: PageCommentsValue }) {
  const { thread } = pin
  const { id } = thread.root
  const { held } = comments
  if (held.isHeld(id))
    return (
      <div className="flex h-9 items-center gap-2 rounded-lg border px-3 text-[13px]">
        <CircleCheck aria-hidden className="size-4 text-emerald-600 dark:text-emerald-400" />
        <span role="status" className="flex-1 font-semibold">
          <Trans>Resolved</Trans>
        </span>
        <button type="button" onClick={() => held.undo(id)} className={LINK_BUTTON}>
          <Trans>Undo</Trans>
        </button>
      </div>
    )
  if (thread.resolved)
    return (
      <Button variant="quiet" size="compact" className="w-full" onClick={() => comments.reopen(id)}>
        <RotateCcw aria-hidden />
        <Trans>Reopen</Trans>
      </Button>
    )
  if (held.failed.has(id))
    return (
      <div role="alert" className="flex h-9 items-center gap-2 rounded-lg border px-3 text-[13px]">
        <TriangleAlert aria-hidden className="size-4 text-destructive" />
        <span className="flex-1 font-semibold">
          <Trans>Didn't resolve.</Trans>
        </span>
        <button type="button" onClick={() => held.hold(id)} className={LINK_BUTTON}>
          <Trans>Try again</Trans>
        </button>
      </div>
    )
  return (
    <Button variant="quiet" size="compact" className="w-full" onClick={() => held.hold(id)}>
      <Check aria-hidden />
      <Trans>Resolve</Trans>
    </Button>
  )
}
