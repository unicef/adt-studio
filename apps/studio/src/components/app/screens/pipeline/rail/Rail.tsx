import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { Grid2x2, Layers, PanelLeftClose, PanelLeftOpen, Search } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { createPersistentStore } from "@/hooks/create-persistent-store"
import { useVariant } from "@/components/app/lab/variants"
import { cn } from "@/lib/utils"
import { RailCell } from "./RailCell"
import { RailFilterLine, type RailFilterOption } from "./RailFilterLine"
import { RailList, type RailListLayout } from "./RailList"
import { RailPreviewCard, type RailPreview } from "./RailPreviewCard"
import { RailMiniRow, RailRow } from "./RailRow"
import { RailSearch } from "./RailSearch"
import { RailSkeletonRows } from "./RailSkeleton"
import { FILTER_ORDER, filterMatch, matchesNeedle, type RailEntry, type RailFilterKey } from "./railModel"
import { MINI_ROW, MINI_THUMB, ROW_GAP, fitCells, fitRow, rowHeight, shotWidthFor, thumbBox } from "./railSizes"
import { useRailLayout } from "./useRailWidth"
import { useRailState } from "./useRailState"
import { useRailWords } from "./railWords"

const columnsStore = createPersistentStore<1 | 2 | 3 | null>("adt.rail.columns", null, (value): value is 1 | 2 | 3 | null => value === null || value === 1 || value === 2 || value === 3)

/** Set by the shell's overlay (narrow window): this copy of the rail is the full rail, whatever the layout says. */
export const RailOverlayContext = createContext<{ full: boolean; onPicked?: () => void }>({ full: false })

export interface RailProps {
  /** shell: full height beside the content (Storyboard, today's stage layout). embedded: inside the Review desk page view. */
  form: "shell" | "embedded"
  label: string
  /** Keys the rail's query and filter (per book + stage, for the session). */
  slug: string
  /** Head title ("Pictures by page") and the listbox's name. */
  title: string
  hex: string
  /** `null` while loading: the chrome is drawn, the list is skeleton rows of the exact row box. */
  entries: readonly RailEntry[] | null
  /** How many skeleton rows (the book's page count when known). */
  expectedCount?: number
  selectedKey: string | null
  onSelect: (key: string) => void
  /** Enter: open now and move focus to the page. Defaults to `onSelect`. */
  onEnter?: (key: string) => void
  /** Rest after an arrow move before the page opens (150; Storyboard 250); `null` = Enter only. */
  commitDelayMs?: number | null
  /** The state filters this rail offers, besides All (and Left out, always). */
  filters?: readonly RailFilterKey[]
  /** The book's page shape: one thumbnail box for the whole book. */
  ratio: number
  /** Replaces the title in the head (Storyboard: Pages | Layers). */
  tabs?: ReactNode
  /** Replaces search, filter line and list in the same box (Storyboard's Layers). */
  panel?: ReactNode
  /** Strip head button that opens the full rail on the panel (Storyboard: Layers). */
  onOpenPanel?: () => void
  renderPreview?: (entry: RailEntry) => RailPreview | null
  /** Embedded form: Esc in the list goes back to all pages. */
  onEscape?: () => void
  /** Embedded form: the header's search text (the header field drives the rail; marks the match). */
  externalQuery?: string
  /** Embedded form: clears the header's search (the empty state's Clear search). */
  onClearExternalQuery?: () => void
  /** The words of Storyboard ("Building…", "Not built"). */
  storyboard?: boolean
  /** Words for the live region when a page's state ends ("Page 9 rebuilt"). */
  doneMessage?: (entry: RailEntry) => string
  className?: string
}

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const measure = () => setSize({ width: node.clientWidth, height: node.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return [ref, size] as const
}

/** Live region (§2.9): after search / filter settles (400 ms), and when a page's state ends; at most one a second. */
function useLiveMessage() {
  const [message, setMessage] = useState("")
  const last = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const say = useCallback((text: string, delay = 0) => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const wait = Math.max(0, 1000 - (performance.now() - last.current))
      timer.current = setTimeout(() => {
        last.current = performance.now()
        setMessage(text)
      }, wait)
    }, delay)
  }, [])
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])
  return [message, say] as const
}

const HEAD_BUTTON =
  "grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"

/**
 * The one left rail (left-rail design §8.1): Storyboard's pages and every stage's page or item list, in two forms
 * and, by lab `railview`, two looks (a ★ Index rail rows / 72 px strip, b Contact sheet). Head, search and the
 * filter line are drawn from the first frame in every state; rows never change height.
 */
export function Rail(props: RailProps) {
  const {
    form,
    label,
    slug,
    title,
    hex,
    entries,
    expectedCount,
    selectedKey,
    onSelect,
    onEnter,
    commitDelayMs = 150,
    filters = ["failed"],
    ratio,
    tabs,
    panel,
    onOpenPanel,
    renderPreview,
    onEscape,
    externalQuery,
    onClearExternalQuery,
    storyboard = false,
    doneMessage,
    className,
  } = props
  const { t } = useLingui()
  const railview = useVariant("railview")
  const mode: "a" | "b" = railview === "b" ? "b" : "a"
  const overlayCtx = useContext(RailOverlayContext)
  const layout = useRailLayout(mode)
  const mini = mode === "a" && layout.mini && !overlayCtx.full
  const embedded = form === "embedded"
  const state = useRailState(label, slug)
  const { stateWord, name, filterLabels } = useRailWords(storyboard)
  const [listRef, listSize] = useSize<HTMLDivElement>()
  const [rootRef, rootSize] = useSize<HTMLElement>()
  const searchRef = useRef<HTMLInputElement>(null)
  const loading = entries === null
  const all = useMemo(() => entries ?? [], [entries])
  const needle = (embedded ? externalQuery ?? "" : state.query).trim().toLowerCase()

  // ── filter + search, with stable membership (a page you are on stays until the filter changes) ──
  const filterKey = embedded ? state.filter : `${state.filter}|${needle}`
  const members = useRef<{ key: string; keys: Set<string> }>({ key: "", keys: new Set() })
  const shown = useMemo(() => {
    if (members.current.key !== filterKey) members.current = { key: filterKey, keys: new Set() }
    const keys = members.current.keys
    const match = filterMatch(state.filter)
    return all.filter((entry) => {
      const hit = match(entry) && (embedded || matchesNeedle(entry, needle))
      if (hit) keys.add(entry.key)
      return keys.has(entry.key)
    })
  }, [all, filterKey, state.filter, needle, embedded])
  const pageTotal = all.filter((entry) => entry.kind === "page").length || all.length
  const shownPages = shown.filter((entry) => entry.kind === "page").length || shown.length

  const filterOptions = useMemo<RailFilterOption[]>(() => {
    const keys = FILTER_ORDER.filter((key) => key === "all" || key === "leftOut" || filters.includes(key) || (key !== "edited" && all.some(filterMatch(key)) && key !== "running"))
    return keys.map((key) => ({ key, label: filterLabels[key], count: key === "all" ? pageTotal : all.filter(filterMatch(key)).length }))
  }, [filters, all, filterLabels, pageTotal])

  // ── live region ──
  const [message, say] = useLiveMessage()
  const filtered = state.filter !== "all" || !!needle
  useEffect(() => {
    if (!filtered || loading) return
    say(t`${shownPages} of ${plural(pageTotal, { one: "# page", other: "# pages" })}`, 400)
  }, [filtered, shownPages, pageTotal, loading, say, t])
  const previous = useRef(new Map<string, RailEntry["state"]>())
  useEffect(() => {
    const before = previous.current
    const next = new Map<string, RailEntry["state"]>()
    for (const entry of all) {
      next.set(entry.key, entry.state)
      if (before.get(entry.key) === "running" && entry.state !== "running" && entry.state !== "failed") {
        say(doneMessage ? doneMessage(entry) : storyboard ? t`${entry.title} rebuilt` : t`${entry.title} done`)
      }
    }
    previous.current = next
  }, [all, say, doneMessage, storyboard, t])

  // ── sizes ──
  const tier = layout.tier
  const landscape = ratio > 1.05
  const hasThumbs = all.some((entry) => entry.kind === "page" || !!entry.quiz) || (loading && slugHasThumbs(slug))
  const base = thumbBox(tier, landscape)
  const scale = mode === "a" && !mini && hasThumbs ? fitRow(all.length || expectedCount || 0, listSize.height, base.h) : 1
  const columnsPick = columnsStore.use()
  const railWidth = rootSize.width || layout.width
  const cells = mode === "b" ? fitCells(all.length || expectedCount || 0, railWidth, listSize.height, ratio, columnsPick[0]) : null
  let listLayout: RailListLayout = "rows"
  let thumb = { w: Math.round(base.w * scale), h: Math.round(base.h * scale) }
  let row = hasThumbs ? rowHeight(thumb.h) : Math.round(tier.name * 1.3 + tier.text * 1.4 + 22)
  if (mini) {
    listLayout = "strip"
    thumb = landscape ? MINI_THUMB.landscape : MINI_THUMB.portrait
    row = MINI_ROW
  } else if (cells && hasThumbs) {
    listLayout = "grid"
    thumb = { w: cells.cellWidth, h: cells.thumbHeight }
    row = cells.cellHeight
  }
  const pitch = row + (listLayout === "grid" ? 8 : ROW_GAP)
  const shotWidth = shotWidthFor(thumb.w, typeof window === "undefined" ? 1 : window.devicePixelRatio)
  const padX = mini ? 6 : 10

  const style = {
    "--rail-hex": hex,
    "--rt-w": `${thumb.w}px`,
    "--rt-h": `${thumb.h}px`,
    "--rail-name": `${tier.name}px`,
    "--rail-text": `${tier.text}px`,
  } as CSSProperties

  // ── preview card (hover 350 ms rest, leaves after 140 ms; Space on the focused row; never while scrolling) ──
  const [preview, setPreview] = useState<{ key: string; rect: DOMRect; leaving: boolean } | null>(null)
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scrolledAt = useRef(0)
  const inCard = useRef(false)
  const cardRef = useRef<HTMLDivElement | null>(null)
  const closePreview = useCallback(() => {
    setPreview((current) => (current ? { ...current, leaving: true } : null))
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
    hoverTimer.current = setTimeout(() => setPreview(null), 140)
  }, [])
  const onHover = useCallback(
    (key: string | null, element: HTMLElement | null) => {
      if (hoverTimer.current) clearTimeout(hoverTimer.current)
      if (!key || !element) {
        hoverTimer.current = setTimeout(() => {
          if (!inCard.current) closePreview()
        }, 140)
        return
      }
      hoverTimer.current = setTimeout(() => {
        if (performance.now() - scrolledAt.current < 250) return
        setPreview({ key, rect: element.getBoundingClientRect(), leaving: false })
      }, 350)
    },
    [closePreview],
  )
  const onPreviewKey = useCallback((key: string, element: HTMLElement) => {
    setPreview((current) => (current && current.key === key && !current.leaving ? null : { key, rect: element.getBoundingClientRect(), leaving: false }))
  }, [])
  useEffect(() => () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
  }, [])
  const previewEntry = preview ? all.find((entry) => entry.key === preview.key) ?? null : null

  // LR01: opening a page (click, Enter, the arrows' rest) closes the preview card.
  const pick = useCallback(
    (key: string) => {
      setPreview(null)
      onSelect(key)
      overlayCtx.onPicked?.()
    },
    [onSelect, overlayCtx],
  )
  const enter = useCallback(
    (key: string) => {
      setPreview(null)
      ;(onEnter ?? onSelect)(key)
      overlayCtx.onPicked?.()
    },
    [onEnter, onSelect, overlayCtx],
  )
  const intoList = () => {
    const target = listRef.current?.querySelector<HTMLElement>('[data-rail-key][tabindex="0"]') ?? listRef.current?.querySelector<HTMLElement>("[data-rail-key]")
    target?.focus()
  }

  // ── head ──
  const collapseButton =
    mode === "a" ? (
      mini ? (
        <button type="button" data-panel-toggle="rail-show" onClick={layout.expand} aria-label={t`Show the page list`} title={t`Show the page list`} className={HEAD_BUTTON}>
          <PanelLeftOpen className="size-4" />
        </button>
      ) : overlayCtx.full ? (
        <button type="button" onClick={overlayCtx.onPicked} aria-label={t`Hide the page list`} title={t`Hide the page list`} className={HEAD_BUTTON}>
          <PanelLeftClose className="size-4" />
        </button>
      ) : (
        <button type="button" data-panel-toggle="rail-hide" onClick={layout.collapse} aria-label={t`Hide the page list`} title={t`Hide the page list`} className={HEAD_BUTTON}>
          <PanelLeftClose className="size-4" />
        </button>
      )
    ) : (
      <button type="button" data-panel-toggle="rail-hide" onClick={layout.collapse} aria-label={t`Hide the page list`} title={t`Hide the page list`} className={HEAD_BUTTON}>
        <PanelLeftClose className="size-4" />
      </button>
    )
  const countNode = loading ? (
    <span aria-hidden className="h-2.5 w-4 rounded bg-muted-foreground/20" />
  ) : (
    <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{pageTotal}</span>
  )
  const columnsButton =
    mode === "b" && !embedded ? (
      <button
        type="button"
        onClick={() => columnsPick[1](((cells?.columns ?? 1) % 3) + 1 as 1 | 2 | 3)}
        aria-label={t`Thumbnail size`}
        title={t`Thumbnail size`}
        className={HEAD_BUTTON}
      >
        <Grid2x2 className="size-3.5" />
      </button>
    ) : null

  let head: ReactNode
  if (mini) {
    head = (
      <div className="flex shrink-0 flex-col items-center gap-1 py-2">
        {collapseButton}
        {embedded ? (
          <button
            type="button"
            aria-label={t`Go to page or find text`}
            title={t`Go to page or find text`}
            onClick={() => document.querySelector<HTMLInputElement>("[data-results-search] input, [data-step-search] input")?.focus()}
            className={HEAD_BUTTON}
          >
            <Search className="size-4" />
          </button>
        ) : (
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" aria-label={t`Go to page or find text`} title={t`Go to page or find text`} className={HEAD_BUTTON}>
                <Search className="size-4" />
              </button>
            </PopoverTrigger>
            <PopoverContent side="right" align="start" sideOffset={8} className="w-[280px] p-2">
              <RailSearch
                autoFocus
                query={state.query}
                onQuery={state.setQuery}
                matches={needle ? shownPages : null}
                onSubmit={() => shown[0] && pick(shown[0].key)}
                onIntoList={intoList}
              />
            </PopoverContent>
          </Popover>
        )}
        {onOpenPanel && (
          <button
            type="button"
            aria-label={t`Layers`}
            title={t`Layers`}
            onClick={() => {
              onOpenPanel()
              layout.expand()
            }}
            className={HEAD_BUTTON}
          >
            <Layers className="size-4" />
          </button>
        )}
      </div>
    )
  } else if (embedded) {
    head = (
      <div className="flex h-9 shrink-0 items-center gap-1 px-1.5">
        {collapseButton}
        <RailFilterLine className="min-w-0 flex-1" options={filterOptions} value={state.filter} onChange={state.setFilter} narrow={railWidth < 300} loading={loading} />
      </div>
    )
  } else {
    head = (
      <>
        <div data-chrome="railhead" className="flex h-11 shrink-0 items-center gap-1.5 px-2.5">
          {collapseButton}
          {tabs ?? (
            <>
              <h2 className="min-w-0 truncate pl-1 text-[13px] font-semibold text-foreground">{title}</h2>
              {countNode}
            </>
          )}
          <span className="flex-1" />
          {columnsButton}
        </div>
        {!panel && (
          <>
            <div className="px-2.5 pt-0 pb-2">
              <RailSearch
                inputRef={searchRef}
                query={state.query}
                onQuery={state.setQuery}
                matches={needle ? shownPages : null}
                onSubmit={() => shown[0] && pick(shown[0].key)}
                onIntoList={intoList}
                disabled={loading}
              />
            </div>
            <RailFilterLine className="mb-1.5 px-2" options={filterOptions} value={state.filter} onChange={state.setFilter} narrow={railWidth < 300} loading={loading} />
          </>
        )}
      </>
    )
  }

  // ── list / empty / skeleton ──
  const allPagesButton = (
    <button type="button" onClick={() => state.setFilter("all")} className="font-semibold text-foreground underline-offset-2 hover:underline">
      <Trans>Show all</Trans>
    </button>
  )
  // Item lists (languages, checks) have no page count to state.
  const endLine = mini || !hasThumbs ? null : (
    <p className="flex h-9 items-center justify-center gap-1.5 text-[11.5px] text-muted-foreground">
      {filtered ? (
        <>
          <span>{t`${shownPages} of ${plural(pageTotal, { one: "# page", other: "# pages" })}`}</span>
          {state.filter !== "all" && (
            <>
              <span aria-hidden>·</span>
              {allPagesButton}
            </>
          )}
        </>
      ) : (
        <span>{t`${plural(pageTotal, { one: "# page", other: "# pages" })}`}</span>
      )}
    </p>
  )

  let body: ReactNode
  if (loading) {
    const fit = Math.ceil((listSize.height || 600) / pitch) + 1
    body = <RailSkeletonRows count={expectedCount ?? fit * (cells?.columns ?? 1)} pitch={pitch} rowHeight={row} layout={listLayout} columns={cells?.columns} padX={padX} />
  } else if (shown.length === 0 && (needle || state.filter !== "all")) {
    body = (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-4 text-center">
        {mini ? null : needle && (!embedded || state.filter === "all") ? (
          <>
            <p className="text-[12.5px] font-semibold text-foreground">{t`No pages match “${needle}”`}</p>
            <p className="text-[11.5px] text-muted-foreground">
              <Trans>Try a page number or another word.</Trans>
            </p>
            <button type="button" onClick={() => (embedded ? onClearExternalQuery?.() : state.setQuery(""))} className="mt-1 h-7 rounded-md border bg-card px-2.5 text-[12px] font-semibold hover:bg-muted">
              <Trans>Clear search</Trans>
            </button>
          </>
        ) : (
          <>
            <p className="text-[12.5px] font-semibold text-foreground">
              {state.filter === "stale" ? <Trans>No pages are out of date</Trans> : state.filter === "failed" ? <Trans>No pages failed</Trans> : <Trans>No pages match this filter</Trans>}
            </p>
            {state.filter === "stale" && (
              <p className="text-[11.5px] text-muted-foreground">
                <Trans>Every page is built from the latest parts.</Trans>
              </p>
            )}
            <button type="button" onClick={() => state.setFilter("all")} className="mt-1 h-7 rounded-md border bg-card px-2.5 text-[12px] font-semibold hover:bg-muted">
              <Trans>Show all pages</Trans>
            </button>
          </>
        )}
      </div>
    )
  } else {
    body = (
      <div
        className="absolute inset-0"
        onKeyDownCapture={(event) => {
          // LR01 / LR02: Esc on a row with the card open closes the card and keeps the focus (it never leaves the page view).
          if (event.key === "Escape" && preview && !preview.leaving) {
            event.preventDefault()
            event.stopPropagation()
            setPreview(null)
            return
          }
          if (event.key === "Tab" && !event.shiftKey && preview && !preview.leaving) {
            const first = cardRef.current?.querySelector<HTMLElement>("button:not([disabled])")
            if (first) {
              event.preventDefault()
              first.focus()
            }
          }
        }}
        onBlur={(event) => {
          // LR01: focus leaving the list (not into the card) closes the card.
          const next = event.relatedTarget as Node | null
          if (!preview || (next && (event.currentTarget.contains(next) || cardRef.current?.contains(next)))) return
          setPreview(null)
        }}
      >
        <RailList
          entries={shown}
          layout={listLayout}
          columns={cells?.columns}
          pitch={pitch}
          rowHeight={row}
          selectedKey={selectedKey}
          onSelect={pick}
          onEnter={enter}
          commitDelayMs={commitDelayMs}
          onPreview={renderPreview || hasThumbs ? onPreviewKey : undefined}
          onHover={onHover}
          onEscape={onEscape}
          onScroll={() => {
            scrolledAt.current = performance.now()
            if (preview && !preview.leaving) closePreview()
          }}
          ariaLabel={title}
          track={mode === "a" && !mini}
          padX={padX}
          endLine={endLine}
          renderItem={(entry, { selected, focused, index }) => {
            const itemProps = {
              entry,
              selected,
              focused,
              needle,
              stateWord: stateWord(entry),
              name: name(entry),
              setsize: shown.length,
              posinset: index + 1,
              shotWidth,
              onClick: () => pick(entry.key),
            }
            if (listLayout === "strip") return <RailMiniRow {...itemProps} />
            if (listLayout === "grid") return <RailCell {...itemProps} columns={cells?.columns ?? 1} />
            return <RailRow {...itemProps} />
          }}
        />
      </div>
    )
  }

  return (
    <nav
      ref={rootRef}
      aria-label={t`Pages`}
      data-rail-form={form}
      data-rail-mode={mini ? "mini" : mode}
      style={style}
      className={cn("flex size-full min-h-0 min-w-0 flex-col", className)}
    >
      {head}
      <div ref={listRef} className={cn("relative min-h-0 flex-1", panel && !mini && "hidden")}>
        {body}
      </div>
      {panel && !mini && <div className="flex min-h-0 flex-1 flex-col">{panel}</div>}
      <p aria-live="polite" className="sr-only">
        {message}
      </p>
      {preview && previewEntry && (
        <RailPreviewCard
          entry={previewEntry}
          anchor={preview.rect}
          stateWord={stateWord(previewEntry)}
          ratio={ratio}
          preview={renderPreview?.(previewEntry)}
          leaving={preview.leaving}
          cardRef={cardRef}
          onPointerEnter={() => {
            inCard.current = true
            if (hoverTimer.current) clearTimeout(hoverTimer.current)
          }}
          onPointerLeave={() => {
            inCard.current = false
            closePreview()
          }}
          onClose={() => {
            setPreview(null)
            listRef.current?.querySelector<HTMLElement>(`[data-rail-key="${CSS.escape(previewEntry.key)}"]`)?.focus()
          }}
        />
      )}
    </nav>
  )
}

/** Stages whose rail rows are pages (thumbnails); the others list items (languages, checks, videos). */
const THUMB_SLUGS = new Set(["storyboard", "extract", "sectioning", "captions", "glossary", "quizzes", "toc", "easy-read"])
export function slugHasThumbs(slug: string): boolean {
  return THUMB_SLUGS.has(slug)
}
