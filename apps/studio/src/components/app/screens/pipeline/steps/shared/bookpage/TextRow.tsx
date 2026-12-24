import { useEffect, useRef, useState, type ReactNode } from "react"
import { Check, LoaderCircle, PenLine, TriangleAlert } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { useAutoSaveDraft } from "../pagebypage/useAutoSaveDraft"
import { useAnnounce } from "./announce"
import { ACTION, FILLED, SELECTED } from "./marks"

export type SaveState = "saving" | "saved" | "failed" | undefined

export interface TextRowProps {
  rowKey: string
  /** What the row is, for screen readers ("Text 3 of 7"). */
  name: string
  selected: boolean
  onSelect: (key: string) => void
  /** Both texts are short: side by side on one line. */
  short?: boolean
  /** The quiet line over the text: what it was made from. */
  source: ReactNode
  children: ReactNode
  /** Beside the texts: a picture's small copy. */
  lead?: ReactNode
  /** Under the text; the row is only as tall as what it shows. */
  footer?: ReactNode
}

/**
 * One text of the page, without a box: what it was made from in grey over the text itself, and under it what the text
 * needs. The selected one has the step's pale background. A click picks it when the click has ended, so a line that
 * leaves another row never moves this one's buttons away from the pointer.
 */
export function TextRow({ rowKey, name, selected, onSelect, short = false, lead, source, children, footer }: TextRowProps) {
  const pressing = useRef(false)
  const body = (
    <>
      <div className={cn(short ? "grid grid-cols-2 items-baseline gap-x-6" : "flex flex-col gap-1")}>
        <div dir="auto" className="min-w-0 text-[13.5px] leading-5 whitespace-pre-line text-muted-foreground">
          {source}
        </div>
        <div className="min-w-0">{children}</div>
      </div>
      {footer}
    </>
  )
  return (
    <article
      data-text-row={rowKey}
      data-selected={selected ? "" : undefined}
      // `useKeepFocus` puts the keyboard here when the button it was on goes away.
      tabIndex={-1}
      aria-label={name}
      aria-current={selected ? "true" : undefined}
      onPointerDownCapture={() => {
        pressing.current = true
        window.addEventListener("pointerup", () => setTimeout(() => (pressing.current = false)), { once: true })
      }}
      onFocusCapture={() => {
        if (!pressing.current) onSelect(rowKey)
      }}
      onClick={() => onSelect(rowKey)}
      className={cn("rounded-xl px-3.5 transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset motion-reduce:transition-none", short ? "py-1.5" : "py-3", selected && SELECTED)}
    >
      {lead ? (
        <div className="flex items-start gap-4">
          {lead}
          <div className="min-w-0 flex-1">{body}</div>
        </div>
      ) : (
        body
      )}
    </article>
  )
}

/** The text itself, edited in place: it looks like text and grows with it. */
export function PlainText({
  value,
  onCommit,
  onFocusChange,
  onChangedChange,
  ariaLabel,
  placeholder,
  disabled = false,
  disabledReason,
  lang,
  large = false,
}: {
  value: string
  onCommit: (next: string) => void
  onFocusChange?: (focused: boolean) => void
  /** Whether the box holds something that isn't saved yet. */
  onChangedChange?: (changed: boolean) => void
  ariaLabel: string
  placeholder?: string
  disabled?: boolean
  disabledReason?: string
  lang?: string
  /** The one text of its column (a word's meaning). */
  large?: boolean
}) {
  const { focused, changed, box } = useAutoSaveDraft(value, onCommit)
  const report = useRef(onFocusChange)
  report.current = onFocusChange
  const before = useRef(false)
  useEffect(() => {
    if (before.current === focused) return
    before.current = focused
    report.current?.(focused)
  }, [focused])
  const reportChanged = useRef(onChangedChange)
  reportChanged.current = onChangedChange
  useEffect(() => reportChanged.current?.(changed), [changed])
  return (
    <textarea
      {...box}
      rows={1}
      lang={lang}
      dir="auto"
      spellCheck
      aria-label={ariaLabel}
      placeholder={placeholder}
      disabled={disabled}
      title={disabled ? disabledReason : undefined}
      className={cn(
        "-mx-1 block field-sizing-content w-[calc(100%+8px)] resize-none rounded-md bg-transparent px-1 text-foreground placeholder:text-muted-foreground hover:bg-foreground/[0.035] focus:bg-transparent focus:ring-2 focus:ring-ring focus:outline-none disabled:cursor-default disabled:hover:bg-transparent",
        large ? "text-[17px] leading-[26px]" : "text-[16px] leading-6",
      )}
    />
  )
}

/** The line under a text. */
export function StateLine({ children, className }: { children?: ReactNode; className?: string }) {
  return <div className={cn("flex min-h-6 flex-wrap items-center gap-x-4 gap-y-1 pt-1.5 text-[13.5px] leading-5 text-muted-foreground", className)}>{children}</div>
}

/** How the save of a typed text went; null when there is nothing to say. */
export function SaveLine({ state, onUndo, onRetry }: { state: SaveState; onUndo?: () => void; onRetry?: () => void }) {
  const { t } = useLingui()
  useAnnounce(state === "saved" ? t`Saved` : null)
  useAnnounce(state === "failed" ? t`Not saved` : null, "assertive")
  if (!state) return null
  if (state === "saving")
    return (
      <StateLine>
        <BusyWords>
          <Trans>Saving…</Trans>
        </BusyWords>
      </StateLine>
    )
  if (state === "failed")
    return (
      <StateLine>
        <span className="inline-flex items-center gap-1.5 text-destructive">
          <TriangleAlert aria-hidden className="size-3.5" />
          <Trans>Not saved</Trans>
        </span>
        {onRetry && (
          <button type="button" data-stays="" className={cn(ACTION, "text-foreground")} onClick={onRetry}>
            <Trans>Try again</Trans>
          </button>
        )}
      </StateLine>
    )
  return (
    <StateLine>
      <span className="inline-flex items-center gap-1.5">
        <Check aria-hidden className="size-3.5" />
        <Trans>Saved</Trans>
      </span>
      {onUndo && (
        <button type="button" data-stays="" className={cn(ACTION, "text-foreground")} onClick={onUndo}>
          <Trans>Undo</Trans>
        </button>
      )}
    </StateLine>
  )
}

/** Someone else changed the same text meanwhile (develop's save conflict, for one text): nothing is saved until one side is picked. */
export function ConflictLine({ latest, onResolve }: { latest: string; onResolve: (choice: "draft" | "latest") => void }) {
  const { t } = useLingui()
  useAnnounce(t`Conflicting changes detected`, "assertive")
  return (
    <StateLine>
      <span className="inline-flex items-center gap-1.5 text-destructive">
        <TriangleAlert aria-hidden className="size-3.5" />
        <Trans>Conflicting changes detected</Trans>
      </span>
      <button type="button" data-stays="" className={cn(ACTION, "text-foreground")} onClick={() => onResolve("draft")}>
        <Trans>Keep my changes</Trans>
      </button>
      <button type="button" data-stays="" className={cn(ACTION, "text-foreground")} title={latest} onClick={() => onResolve("latest")}>
        <Trans>Load latest saved values</Trans>
      </button>
    </StateLine>
  )
}

export function BusyWords({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <LoaderCircle aria-hidden className="size-3.5 motion-safe:animate-spin" />
      {children}
    </span>
  )
}

export function EditedWords() {
  return (
    <span className="inline-flex items-center gap-1.5">
      <PenLine aria-hidden className="size-3.5" />
      <Trans>Edited by you</Trans>
    </span>
  )
}

/** Asks before the person's own edit is written over; the button says what the step does ("Translate again"). */
export function ReplaceEdit({ mine, title: own, body, again, disabled, onReplace, onCancel }: { /** The person wrote it (older books don't always say who did). */ mine: boolean; title?: string; body: string; again: string; disabled?: boolean; onReplace: () => void; onCancel: () => void }) {
  const { t } = useLingui()
  const title = own ?? (mine ? t`Replace your edit?` : t`Replace this text?`)
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => first.current?.focus(), [])
  return (
    <div
      role="group"
      aria-label={title}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return
        event.stopPropagation()
        onCancel()
      }}
      className="mt-2 flex flex-col gap-1 rounded-xl border border-transparent bg-card p-3.5 text-[13.5px] dark:border-border"
    >
      <p className="font-semibold text-foreground">{title}</p>
      <p className="text-foreground">{body}</p>
      <div className="flex items-center gap-2 pt-1.5">
        <button ref={first} type="button" className={FILLED} disabled={disabled} onClick={onReplace}>
          {again}
        </button>
        <button type="button" className={cn(ACTION, "px-2 font-medium text-foreground")} onClick={onCancel}>
          <Trans>Cancel</Trans>
        </button>
      </div>
    </div>
  )
}

/** Keeps the hint's line under the selected text once it was typed in, so leaving the box moves nothing below it. */
export function useTypedHere(selected: boolean) {
  const [focused, setFocused] = useState(false)
  const [typed, setTyped] = useState(false)
  useEffect(() => {
    if (focused) setTyped(true)
    else if (!selected) setTyped(false)
  }, [focused, selected])
  return { focused, setFocused, holdLine: focused || (typed && selected) }
}
