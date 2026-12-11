import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { CircleHelp, LayoutGrid, X } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { StepSearch } from "../StepSearch"
import { hintStore } from "../how-it-works/hintStore"
import { SaveTick } from "./SaveTick"

export function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  return !!element && (element.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName))
}

/** The keys of the results screens (results design §2.7), shown in the help popover. */
function KeyList() {
  /* eslint-disable lingui/no-unlocalized-strings -- key caps, printed as on the keyboard */
  const rows: Array<[string, ReactNode]> = [
    ["↑ ↓ ← →", <Trans key="move">Move between items</Trans>],
    ["Enter", <Trans key="edit">Edit the selected item</Trans>],
    ["⇧ Enter", <Trans key="open">Open its page</Trans>],
    ["⌘ Enter", <Trans key="next">Save and go to the next item</Trans>],
    ["Esc", <Trans key="back">Undo typing, then go back</Trans>],
    ["/", <Trans key="search">Search</Trans>],
  ]
  /* eslint-enable lingui/no-unlocalized-strings */
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[12px]">
      {rows.map(([key, label]) => (
        <div key={key} className="contents">
          <dt>
            <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">{key}</kbd>
          </dt>
          <dd className="text-muted-foreground">{label}</dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * The ? help: "How {stage} works" with the keys, on demand (click or `?`). RV04: the first visit no longer opens
 * it over the list or moves the focus; a one-line hint beside the button offers it instead (it never covers
 * the selection) and goes once the help was opened or the hint dismissed.
 */
function useHelp({ slug, title, body }: { slug: string; title: ReactNode; body: ReactNode }): { button: ReactNode; hint: ReactNode } {
  const { t } = useLingui()
  const [seen, setSeen] = hintStore(slug).use()
  const [open, setOpen] = useState(false)
  const hintId = useId()
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "?" && !isTyping(event.target)) {
        event.preventDefault()
        setOpen(true)
        setSeen(true)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [setSeen])
  const change = (next: boolean) => {
    setOpen(next)
    if (next) setSeen(true)
  }
  const button = (
      <Popover open={open} onOpenChange={change}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={t`How it works`}
            aria-describedby={seen ? undefined : hintId}
            className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <CircleHelp aria-hidden className="size-4" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" sideOffset={6} className="flex w-[min(420px,calc(100vw-32px))] flex-col gap-3 p-4">
          <p className="text-[13.5px] font-semibold text-foreground">{title}</p>
          <p className="text-[12.5px] leading-relaxed text-muted-foreground">{body}</p>
          <KeyList />
          <button type="button" onClick={() => change(false)} className="self-end rounded-md px-2 py-1 text-[12px] font-semibold text-foreground hover:bg-muted">
            <Trans>Got it</Trans>
          </button>
        </PopoverContent>
      </Popover>
  )
  const hint = !seen && (
        <span id={hintId} className="flex min-w-0 shrink items-center gap-1 overflow-hidden rounded-full bg-muted px-2.5 py-1 text-[11.5px] whitespace-nowrap text-muted-foreground @max-[900px]/results-head:hidden">
          <span className="truncate">
            <Trans>New here? Press ? for how it works and the keys.</Trans>
          </span>
          <button type="button" onClick={() => setSeen(true)} aria-label={t`Dismiss`} className="grid size-4 shrink-0 place-items-center rounded-full hover:bg-foreground/10">
            <X aria-hidden className="size-3" />
          </button>
        </span>
  )
  return { button, hint }
}

export interface ResultsSearch {
  value: string
  onChange: (value: string) => void
  placeholder: string
  matches?: { shown: number; total: number }
}

/**
 * Header row (36 px): title · count · ? · save tick (fixed slot) · search (`/`) · at most two add actions.
 * The page view puts **All pages** on the left and `Page n` as the title, same height.
 */
export function ResultsHeader({
  slug,
  title,
  count,
  help,
  search,
  actions,
  onAllPages,
}: {
  slug: string
  title: ReactNode
  count?: ReactNode
  help: { title: ReactNode; body: ReactNode }
  search?: ResultsSearch
  actions?: ReactNode
  /** Page view: the way back to all pages. */
  onAllPages?: () => void
}) {
  const { t } = useLingui()
  const helpUi = useHelp({ slug, title: help.title, body: help.body })
  const searchRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "/" && !isTyping(event.target)) {
        const input = searchRef.current?.querySelector("input")
        if (!input) return
        event.preventDefault()
        input.focus()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  return (
    <div className="@container/results-head flex h-9 min-w-0 items-center gap-2.5">
      {onAllPages && (
        <button
          type="button"
          onClick={onAllPages}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border bg-card px-2.5 text-[12.5px] font-semibold text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <LayoutGrid aria-hidden className="size-3.5" />
          <Trans>All pages</Trans>
        </button>
      )}
      <h1 data-step-heading="" tabIndex={-1} className="shrink-0 truncate text-[19px] font-bold tracking-tight text-foreground outline-none">
        {title}
      </h1>
      {count && <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">{count}</span>}
      {helpUi.button}
      <SaveTick />
      {helpUi.hint}
      <span className="flex-1" />
      {search && (
        <div ref={searchRef} className="contents">
          <StepSearch
            value={search.value}
            onChange={search.onChange}
            placeholder={search.placeholder}
            ariaLabel={search.placeholder || t`Search`}
            matches={search.matches}
            className={cn("w-[clamp(220px,22cqw,420px)]")}
          />
        </div>
      )}
      {actions}
    </div>
  )
}
