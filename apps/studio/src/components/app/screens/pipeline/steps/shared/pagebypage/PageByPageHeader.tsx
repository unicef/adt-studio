import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { CircleHelp, Ellipsis, Search } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { ActionMenu, type ActionMenuEntry } from "@/components/ui/action-menu"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { StepSearch } from "../StepSearch"
import { hintStore } from "../how-it-works/hintStore"
import { isTyping, type ResultsSearch } from "../results/ResultsHeader"
import { SaveTick } from "../results/SaveTick"
import { FilterChips, visibleChips, type FilterChipsProps } from "./FilterChips"
import { HeaderMeter, HeaderProgressLine, useHeaderRun, type RunWork } from "./HeaderMeter"
import { FOLD, HeaderFoldProvider, useFoldStage } from "./headerFold"
import { chipsWhileLoading, rememberHeader, rememberedHeader } from "./headerMemory"
import { StepSettingsButton } from "../StepSettingsButton"
import { bookOfPath } from "@/components/app/screens/pipeline/shared/stageMemory"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

/** A header button (results figma round 9): 32 px, 16 px icon, medium 13 px label. */
/* eslint-disable lingui/no-unlocalized-strings -- Tailwind classes, not UI text */
export const HEADER_BUTTON =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border bg-background px-3 text-[13px] font-medium whitespace-nowrap text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4"

/** The right group's buttons without their borders (the search field keeps its own). */
const QUIET_BUTTONS = "gap-1 [&_button[class*=h-8]]:border-transparent [&_button[class*=h-8]]:bg-transparent [&_button[class*=h-8]:not([class*=px-0])]:px-2.5 [&_button[class*=h-8]]:hover:bg-muted [&_button[class*=h-7]]:border-transparent [&_button[class*=h-7]]:bg-transparent"
const MENU = "min-w-[200px] rounded-[10px] p-1 [&_[role=menuitem]]:rounded-md [&_[role=menuitem]]:text-[12.5px]"
/* eslint-enable lingui/no-unlocalized-strings */

/**
 * The count's placeholder bar: as wide as the count read the last time (its text kept invisible), else 80 px, so the
 * picker and chips after it do not move when the count arrives.
 */
export function CountPlaceholder({ text }: { text: string | null }) {
  if (!text) return <span key="count-placeholder" aria-hidden className="h-2.5 w-20 self-center rounded bg-muted-foreground/20 dark:bg-muted-foreground/25" />
  return (
    <span key="count-placeholder" aria-hidden className="relative text-[14px] whitespace-nowrap tabular-nums">
      <span className="invisible">{text}</span>
      <span className="absolute inset-x-0 top-1/2 h-2.5 -translate-y-1/2 rounded bg-muted-foreground/20 dark:bg-muted-foreground/25" />
    </span>
  )
}

/** The keys of the page-by-page screens, shown in the help. */
function KeyList() {
  /* eslint-disable lingui/no-unlocalized-strings -- key caps, printed as on the keyboard */
  const rows: Array<[string, ReactNode]> = [
    ["Esc", <Trans key="esc">Undo what you typed in a box</Trans>],
    ["⌘ Enter", <Trans key="save">Save the box you are typing in</Trans>],
    ["/", <Trans key="search">Search</Trans>],
    ["?", <Trans key="help">Open this help</Trans>],
  ]
  /* eslint-enable lingui/no-unlocalized-strings */
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[12px]">
      {rows.map(([key, label]) => (
        <div key={key} className="contents">
          <dt>
            <kbd className="rounded border bg-muted px-1.5 py-0.5 text-[11px] text-foreground">{key}</kbd>
          </dt>
          <dd className="text-muted-foreground">{label}</dd>
        </div>
      ))}
    </dl>
  )
}

export interface PageByPageHeaderProps<T extends string> {
  slug: string
  title: ReactNode
  /** One count ("36 pictures"); undefined while loading (a placeholder bar), null for a header without one. */
  count?: ReactNode
  /** Right after the count (Languages' target language, Read aloud's voice language). */
  picker?: ReactNode
  chips?: FilterChipsProps<T>
  help: { title: ReactNode; body: ReactNode }
  search?: ResultsSearch
  /** Search box width (results figma: 250, Read aloud and Sign language 200). */
  searchWidth?: number
  /** The step's extra buttons, before its rerun ("Translate 4 missing"). */
  actions?: ReactNode
  /** The step's rerun button; while the step runs the meter takes its slot. */
  rerun?: ReactNode
  /** What the run going on really redoes, for the meter. */
  work?: RunWork | null
  /** After the rerun: the book-level version picker (Easy Read, Languages, Read aloud). */
  after?: ReactNode
  /** ⋯ items before "How it works". */
  menu?: ActionMenuEntry[]
  /** Over the ⋯ items: why some of them can't be used now. */
  menuNote?: ReactNode
  /** The book page look: buttons without borders and the search as an icon until it is used. */
  quiet?: boolean
}

/**
 * The page-by-page header (results figma round 9): one 48 px row. Left: title, one count, an optional
 * picker, a thin divider and the filter chips. Right: search, the step's actions and ⋯ (which holds "How it
 * works"; the `?` key opens it too). No status line, no tabs, no Next: the step bar moves the user on.
 */
export function PageByPageHeader<T extends string>({ slug, title, count, picker, chips, help, search, searchWidth = 250, actions, rerun, work, after, menu = [], menuNote, quiet = false }: PageByPageHeaderProps<T>) {
  const { t } = useLingui()
  const [, setSeen] = hintStore(slug).use()
  const [helpOpen, setHelpOpen] = useState(false)
  const searchRef = useRef<HTMLDivElement>(null)
  const rowRef = useRef<HTMLDivElement>(null)
  const leftRef = useRef<HTMLDivElement>(null)
  const rightRef = useRef<HTMLDivElement>(null)
  const fold = useFoldStage(rowRef, leftRef, rightRef, slug)
  const searchFolded = quiet || fold >= FOLD.search
  // The folded search opens over the chips; it stays open while it holds a query.
  const [searchOpen, setSearchOpen] = useState(false)
  const searchShown = !searchFolded || searchOpen || !!search?.value
  const focusSearch = useRef(false)
  useEffect(() => {
    if (!focusSearch.current || !searchShown) return
    focusSearch.current = false
    searchRef.current?.querySelector("input")?.focus()
  }, [searchShown, searchOpen])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTyping(event.target)) return
      if (event.key === "?") {
        event.preventDefault()
        setHelpOpen(true)
        setSeen(true)
      } else if (event.key === "/") {
        const input = searchRef.current?.querySelector("input")
        event.preventDefault()
        if (input) input.focus()
        else {
          focusSearch.current = true
          setSearchOpen(true)
        }
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [setSeen])
  // While the step loads: the chips and the count's width it showed last time, so nothing leaves or moves on arrival.
  const [book] = useState(() => bookOfPath(window.location.pathname))
  const [memory] = useState(() => rememberedHeader(book, slug))
  const countRef = useRef<HTMLSpanElement>(null)
  const shownChips = chips && { ...chips, options: chipsWhileLoading(chips.options, chips.value, memory?.chips ?? null) }
  const settled = count !== undefined && !chips?.options.some((option) => option.count === undefined)
  const chipValues = chips && settled ? visibleChips(chips).map((option) => option.value).join("\n") : ""
  useEffect(() => {
    if (settled) rememberHeader(book, slug, { count: countRef.current?.textContent ?? "", chips: chipValues ? chipValues.split("\n") : [] })
  }, [settled, book, slug, chipValues, count])
  const showChips = !!shownChips && visibleChips(shownChips).length > 0
  // The open search can cover the chips: the one that is on then shows beside it, or nothing says that a filter is on.
  const active = chips?.options.find((option) => option.value === chips.value)
  const [chipCovered, setChipCovered] = useState(false)
  useLayoutEffect(() => {
    const chip = leftRef.current?.querySelector('[aria-pressed="true"]')?.getBoundingClientRect()
    const field = searchFolded ? searchRef.current?.querySelector("[data-search-field]")?.getBoundingClientRect() : null
    setChipCovered(!!chip && !!field && chip.right > field.left - 6)
  })
  const run = useHeaderRun(slug)
  const items: ActionMenuEntry[] = [
    ...menu,
    ...(menu.length > 0 ? [{ separator: true } as const] : []),
    {
      icon: CircleHelp,
      label: <Trans>How it works</Trans>,
      // After the menu has closed and given the focus back to ⋯.
      onClick: () =>
        requestAnimationFrame(() => {
          setHelpOpen(true)
          setSeen(true)
        }),
    },
  ]
  return (
    <HeaderFoldProvider value={fold}>
    <div ref={rowRef} data-header-fold={fold} className="relative flex h-12 min-w-0 items-start justify-between gap-6 border-b pb-2">
      <div ref={leftRef} className="flex h-10 min-w-0 items-center gap-3">
        <div className="flex shrink-0 items-baseline gap-2">
          <h1 data-step-heading="" tabIndex={-1} className="text-[20px] leading-7 font-semibold tracking-tight whitespace-nowrap text-foreground outline-none">
            {title}
          </h1>
          {count === null ? null : count === undefined ? (
            <CountPlaceholder text={memory?.count || null} />
          ) : (
            // Its own node: the count replaces its placeholder bar in place instead of the bar's node moving.
            <span key="count" ref={countRef} className="text-[14px] whitespace-nowrap text-muted-foreground tabular-nums">{count}</span>
          )}
        </div>
        {picker}
        {showChips && (
          <>
            <span aria-hidden className="h-5 w-px shrink-0 bg-border" />
            <FilterChips {...shownChips} />
          </>
        )}
      </div>
      <div ref={rightRef} className={cn("flex h-10 shrink-0 items-center", quiet ? QUIET_BUTTONS : "gap-2")}>
        <SaveTick errorsOnly />
        {search &&
          (searchShown ? (
            <div
              ref={searchRef}
              className={searchFolded ? "relative h-8 w-8 shrink-0" : "contents"}
              onKeyDown={(event) => {
                if (event.key === "Escape" && searchFolded && !search.value) setSearchOpen(false)
              }}
              onBlur={(event) => {
                if (searchFolded && !search.value && !event.currentTarget.contains(event.relatedTarget as Node | null)) setSearchOpen(false)
              }}
            >
              {chipCovered && active && chips && (
                <div
                  // The quiet header takes the borders of its buttons away; this chip keeps the one that says it is on.
                  className="absolute top-0 z-10 flex h-8 items-center rounded-md [&_button]:border-foreground! bg-[color:var(--pbp-surface,var(--background))] shadow-[0_0_0_6px_var(--pbp-surface,var(--background))]"
                  style={{ right: Math.max(searchWidth, 250) + 6 }}
                >
                  <FilterChips {...chips} options={[active]} />
                </div>
              )}
              <StepSearch
                size="sm"
                value={search.value}
                onChange={search.onChange}
                placeholder={search.placeholder}
                ariaLabel={search.placeholder || t`Search`}
                matches={search.matches}
                // Folded: the field opens leftwards over the chips, on the header's own background.
                className={searchFolded ? "absolute top-0 right-0 z-10 rounded-md bg-[color:var(--pbp-surface,var(--background))] shadow-[0_0_0_6px_var(--pbp-surface,var(--background))]" : undefined}
                style={{ width: searchFolded ? Math.max(searchWidth, 250) : searchWidth }}
              />
            </div>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={search.placeholder || t`Search`}
                  onClick={() => {
                    focusSearch.current = true
                    setSearchOpen(true)
                  }}
                  className={cn(HEADER_BUTTON, "w-8 justify-center px-0")}
                >
                  <Search aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{search.placeholder || t`Search`}</TooltipContent>
            </Tooltip>
          ))}
        <StepSettingsButton look="row" />
        {actions}
        {run ? <HeaderMeter progress={run} work={work} compact={fold >= FOLD.main} /> : rerun}
        {after}
        <Popover open={helpOpen} onOpenChange={setHelpOpen}>
          <PopoverAnchor asChild>
            <span className="flex">
              <ActionMenu
                trigger={<Ellipsis aria-hidden className="size-4" />}
                triggerAriaLabel={t`More actions`}
                triggerClassName={cn(HEADER_BUTTON, "w-[34px] justify-center px-0")}
                menuClassName={MENU}
                note={menuNote}
                items={items}
              />
            </span>
          </PopoverAnchor>
          <PopoverContent
            align="end"
            sideOffset={6}
            // The ⋯ menu gives the focus back to its button as the help opens; that is not "leaving" the help.
            onFocusOutside={(event) => event.preventDefault()}
            className="flex w-[min(420px,calc(100vw-32px))] flex-col gap-3 p-4"
          >
            <p className="text-[13.5px] font-semibold text-foreground">{help.title}</p>
            <p className="text-[12.5px] leading-relaxed text-muted-foreground">{help.body}</p>
            <KeyList />
            <button type="button" onClick={() => setHelpOpen(false)} className="self-end rounded-md px-2 py-1 text-[12px] font-semibold text-foreground hover:bg-muted">
              <Trans>Got it</Trans>
            </button>
          </PopoverContent>
        </Popover>
      </div>
      {run && <HeaderProgressLine progress={run} />}
    </div>
    </HeaderFoldProvider>
  )
}
