import { useEffect, useRef, useState, type RefObject } from "react"
import { useLingui } from "@lingui/react/macro"
import { Search, X } from "lucide-react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

export function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  return !!element && (element.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName))
}

/**
 * `Go to page or find text` (left-rail design §2.3): debounced 120 ms; `Enter` opens the first match, `↓` moves into
 * the list, `Esc` clears, a second `Esc` goes back to the list. `/` focuses it from anywhere (not while typing).
 */
export function RailSearch({
  query,
  onQuery,
  matches,
  onSubmit,
  onIntoList,
  disabled,
  autoFocus,
  inputRef: externalRef,
  className,
}: {
  query: string
  onQuery: (value: string) => void
  matches: number | null
  onSubmit: () => void
  onIntoList: () => void
  disabled?: boolean
  autoFocus?: boolean
  inputRef?: RefObject<HTMLInputElement | null>
  className?: string
}) {
  const { t } = useLingui()
  const [draft, setDraft] = useState(query)
  const ownRef = useRef<HTMLInputElement>(null)
  const inputRef = externalRef ?? ownRef
  // Typed text settles for 120 ms before the list filters; a clear from outside wins at once.
  const [synced, setSynced] = useState(query)
  if (synced !== query) {
    setSynced(query)
    setDraft(query)
  }
  useEffect(() => {
    if (draft === query) return
    const timer = setTimeout(() => onQuery(draft), 120)
    return () => clearTimeout(timer)
  }, [draft, query, onQuery])

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus()
  }, [autoFocus, inputRef])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || isTyping(event.target) || event.metaKey || event.ctrlKey) return
      const input = inputRef.current
      if (!input || input.getClientRects().length === 0 || input.closest("[inert]")) return
      event.preventDefault()
      input.focus()
      input.select()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [inputRef])

  const label = t`Go to page or find text`
  const clear = () => {
    setDraft("")
    onQuery("")
    inputRef.current?.focus()
  }
  return (
    <Input
      ref={inputRef}
      type="search"
      value={draft}
      disabled={disabled}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault()
          onQuery(draft)
          onSubmit()
        } else if (event.key === "ArrowDown") {
          event.preventDefault()
          onQuery(draft)
          onIntoList()
        } else if (event.key === "Escape") {
          event.preventDefault()
          event.stopPropagation()
          if (draft) {
            setDraft("")
            onQuery("")
          } else onIntoList()
        }
      }}
      placeholder={label}
      aria-label={label}
      wrapperClassName={cn("shrink-0", className)}
      className={cn(
        "h-8 rounded-lg bg-card pl-7 text-[12.5px] shadow-xs transition-[border-color,box-shadow] duration-150 motion-reduce:transition-none [&::-webkit-search-cancel-button]:hidden",
        "focus-visible:ring-offset-0 focus-visible:border-[color-mix(in_srgb,var(--rail-hex,var(--ring))_55%,transparent)] focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_srgb,var(--rail-hex,var(--ring))_22%,transparent)]",
        matches != null ? "pr-14" : "pr-7",
      )}
      prependIcon={<Search className="size-3.5" />}
      appendIcon={
        matches != null ? (
          <span className="pointer-events-auto -mr-1 flex items-center gap-1 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150">
            <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">{matches}</span>
            <button
              type="button"
              aria-label={t`Clear search`}
              onClick={clear}
              className="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-foreground/10 hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          </span>
        ) : (
          <kbd aria-hidden className="rounded border bg-muted/60 px-1 font-mono text-[10px] leading-4 text-muted-foreground">
            /
          </kbd>
        )
      }
    />
  )
}
