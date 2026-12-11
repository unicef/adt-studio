import { useEffect, useRef, useState, type ReactNode } from "react"
import { Check, CircleAlert } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"

export interface AutoSaveTextProps {
  value: string
  /** Called on blur when the text changed; the step saves it as a new version. */
  onCommit: (next: string) => void
  ariaLabel: string
  placeholder?: string
  disabled?: boolean
  disabledReason?: string
  /** This box holds the last saved change: "✓ Saved · Undo" shows under it. */
  saved?: boolean
  saving?: boolean
  /** The save of this box failed: "Not saved · Try again" shows under it (it wins over Saving… and Saved). */
  failed?: boolean
  onRetry?: () => void
  onUndo?: () => void
  /** Box height (fixed, so cards never change size while you type; the box scrolls). */
  heightClass?: string
  /** Shown under the box while it has the focus. */
  hint?: string
  /** Tinted box (Languages' "Not translated yet", Read aloud's changed speech text). */
  tone?: "default" | "missing"
  className?: string
  id?: string
  /** The text's language (translations), for spelling and screen readers. */
  lang?: string
  /** A short fact about the text kept on the line under the box (after "Saved · Undo" when shown). */
  note?: ReactNode
  /** Buttons at the end of that line (Read aloud's clip actions); the line is then 32 px tall. */
  lineEnd?: ReactNode
  /** A button inside the box, at its top right (Languages' Translate on a missing text). */
  inset?: ReactNode
  /** Extra classes for the box itself (padding, text size). */
  boxClassName?: string
}

/**
 * An always-editable text box (page-by-page results): no Edit / Done, no Save. Leaving the box saves (a new
 * version); "✓ Saved · Undo" then shows under it. Esc drops the typing; when nothing was typed it lets Esc
 * through (the zoom view closes). ⌘/Ctrl+Enter saves by leaving the box. The line under the box has a fixed
 * height, so the hint and the saved state never move anything.
 */
export function AutoSaveText({
  value,
  onCommit,
  ariaLabel,
  placeholder,
  disabled = false,
  disabledReason,
  saved = false,
  saving = false,
  failed = false,
  onRetry,
  onUndo,
  heightClass = "h-[104px]",
  hint,
  tone = "default",
  className,
  id,
  lang,
  note,
  lineEnd,
  inset,
  boxClassName,
}: AutoSaveTextProps) {
  const { t } = useLingui()
  const [draft, setDraft] = useState(value)
  const [focused, setFocused] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  // The saved text changes (another box, a rerun, Undo): follow it unless the person is typing here.
  useEffect(() => {
    if (!focused) setDraft(value)
  }, [value, focused])
  const dirty = draft !== value
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <div className="relative min-w-0">
      <textarea
        ref={ref}
        id={id}
        lang={lang}
        dir="auto"
        value={draft}
        aria-label={ariaLabel}
        placeholder={placeholder}
        disabled={disabled}
        title={disabled ? disabledReason : undefined}
        spellCheck
        onChange={(event) => setDraft(event.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false)
          if (draft !== value) onCommit(draft)
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && dirty) {
            event.preventDefault()
            event.stopPropagation()
            setDraft(value)
            return
          }
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            ref.current?.blur()
          }
        }}
        className={cn(
          heightClass,
          "w-full resize-none overflow-y-auto rounded-lg border px-3 py-2 text-[13.5px] leading-[1.55] text-foreground [scrollbar-width:thin]",
          "transition-[border-color,box-shadow] duration-150 ease-out motion-reduce:transition-none",
          "placeholder:text-muted-foreground/80 focus:border-[color:var(--chrome-hex)] focus:ring-2 focus:ring-[color-mix(in_oklab,var(--chrome-hex)_22%,transparent)] focus:outline-none",
          "disabled:cursor-not-allowed disabled:opacity-60",
          tone === "missing" ? "border-dashed border-[#f59e0b]/60 bg-[#fffbeb] dark:bg-[#422006]/40" : "bg-card",
          inset && "pr-32",
          boxClassName,
        )}
      />
      {inset && <div className="absolute top-1.5 right-1.5">{inset}</div>}
      </div>
      <div className={cn("flex min-w-0 items-center gap-2", lineEnd ? "h-8" : "h-[18px]")}>
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[11.5px] text-muted-foreground" aria-live="polite">
          {focused ? (
            <span className="truncate">{hint ?? t`Saves when you leave the box · Esc undoes typing`}</span>
          ) : failed ? (
            <>
              <CircleAlert aria-hidden className="size-3 text-destructive" strokeWidth={2.4} />
              <span className="font-medium text-destructive">
                <Trans>Not saved</Trans>
              </span>
              {onRetry && (
                <>
                  <span aria-hidden>·</span>
                  <button
                    type="button"
                    onClick={onRetry}
                    className="rounded font-medium text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <Trans>Try again</Trans>
                  </button>
                </>
              )}
            </>
          ) : saving && saved ? (
            <span>
              <Trans>Saving…</Trans>
            </span>
          ) : saved ? (
            <>
              <Check aria-hidden className="size-3 text-[color:var(--chrome-hex)]" strokeWidth={2.6} />
              <span>
                <Trans>Saved</Trans>
              </span>
              {onUndo && (
                <>
                  <span aria-hidden>·</span>
                  <button
                    type="button"
                    onClick={onUndo}
                    className="rounded font-medium text-[color:var(--chrome-hex)] hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <Trans>Undo</Trans>
                  </button>
                </>
              )}
              {note && (
                <>
                  <span aria-hidden>·</span>
                  <span className="flex min-w-0 items-center gap-1.5 truncate">{note}</span>
                </>
              )}
            </>
          ) : note ? (
            <span className="flex min-w-0 items-center gap-1.5 truncate">{note}</span>
          ) : null}
        </div>
        {lineEnd}
      </div>
    </div>
  )
}
