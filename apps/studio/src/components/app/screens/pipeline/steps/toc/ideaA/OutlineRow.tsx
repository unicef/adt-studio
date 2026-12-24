import { useEffect, useRef, useState, type ReactNode } from "react"
import { Check, Ellipsis, ExternalLink, IndentDecrease, IndentIncrease, Link2, Plus, Trash2, TriangleAlert } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import type { TocEntry } from "@/api/client"
import { ActionMenu } from "@/components/ui/action-menu"
import { cn } from "@/lib/utils"
import { ACTION, Mark, SELECTED, STEP_INK } from "../../shared/bookpage/marks"
import { MAX_TOC_LEVEL, MIN_TOC_LEVEL } from "../tocRows"
import { ChoicePicker, type Choice } from "../../shared/bookpage/ChoicePicker"
import { showNearest } from "@/components/app/screens/pipeline/shared/showNearest"

const TOOL_CLASSNAME =
  "inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium whitespace-nowrap text-foreground hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4"
/** How far each level goes in. */
const INDENT = 26

export type SaveState = "saving" | "saved" | "failed" | undefined

export interface OutlineRowProps {
  entry: TocEntry
  /** The page it opens on; null: "No page yet"; undefined while the sections load. */
  page: number | null | undefined
  /** The pages couldn't be loaded: no mark at all. */
  pagesFailed: boolean
  selected: boolean
  locked: boolean
  save: SaveState
  /** Put the keyboard in the title when the row opens; "all" also selects it (a new entry). */
  focus: "title" | "all" | null
  onSelect: () => void
  onTitle: (title: string) => void
  onShift: (delta: number) => void
  onRemove: () => void
  onAddBelow: () => void
  onChangePage: () => void
  /** The sections of the page it opens on, when there is more than one: the entry can open at any of them. */
  places: readonly Choice<string>[]
  onPlace: (sectionId: string) => void
  /** Opens the built page the entry points to. */
  onPreview?: () => void
  onStep: (delta: number) => void
  onRetry: () => void
  onUndo?: () => void
}

function PageMark({ page, failed }: { page: number | null | undefined; failed: boolean }) {
  if (failed) return null
  if (page === undefined) return <span aria-hidden className="h-2.5 w-5 shrink-0 rounded bg-muted-foreground/20" />
  if (page === null)
    return (
      <Mark kind="check" className="shrink-0 text-[14px]">
        <Trans>No page yet</Trans>
      </Mark>
    )
  return <span className="shrink-0 text-[14.5px] text-muted-foreground tabular-nums">{page}</span>
}

/** The title of the selected entry: leaving it or Enter saves, Esc drops the typing, ↑ / ↓ go to the next entry. */
function TitleInput({ value, locked, focus, onCommit, onStep, onTyping }: { value: string; locked: boolean; focus: OutlineRowProps["focus"]; onCommit: (title: string) => void; onStep: (delta: number) => void; onTyping: (typing: boolean) => void }) {
  const { t } = useLingui()
  const [draft, setDraft] = useState(value)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!focus) return
    ref.current?.focus({ preventScroll: true })
    if (focus === "all") ref.current?.select()
  }, [focus])
  useEffect(() => {
    setDraft(value)
    onTyping(false)
    // Only when the saved title changes.
  }, [value])
  const type = (next: string) => {
    setDraft(next)
    onTyping(next !== value)
  }
  const commit = () => {
    const next = draft.trim()
    if (next && next !== value) onCommit(next)
    else type(value)
  }
  return (
    <input
      ref={ref}
      value={draft}
      disabled={locked}
      dir="auto"
      aria-label={t`Entry title`}
      onChange={(event) => type(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault()
          commit()
        } else if (event.key === "Escape" && draft !== value) {
          event.preventDefault()
          event.stopPropagation()
          type(value)
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault()
          commit()
          onStep(event.key === "ArrowDown" ? 1 : -1)
        }
      }}
      className="h-[34px] min-w-0 flex-1 rounded-lg border border-foreground/25 bg-card px-2.5 text-[15px] text-foreground outline-none focus-visible:border-[color:var(--step-ink)] focus-visible:ring-1 focus-visible:ring-[color:var(--step-ink)]"
    />
  )
}

/** The save state, in a live region that stays mounted so its changes are said. */
function SaveLine({ state, onRetry, onUndo }: { state: SaveState; onRetry: () => void; onUndo?: () => void }) {
  let line: ReactNode = null
  if (state === "failed")
    line = (
      <>
        <TriangleAlert aria-hidden className="size-3.5 text-destructive" />
        <span className="text-destructive">
          <Trans>Not saved</Trans>
        </span>
        <button type="button" onClick={onRetry} className={cn(ACTION, "ml-1.5 text-foreground")}>
          <Trans>Try again</Trans>
        </button>
      </>
    )
  else if (state === "saving") line = <Trans>Saving…</Trans>
  else if (state === "saved")
    line = (
      <>
        <Check aria-hidden className="size-3.5" />
        <Trans>Saved</Trans>
        {onUndo && (
          <button type="button" onClick={onUndo} className={cn(ACTION, "ml-1.5 text-foreground")}>
            <Trans>Undo</Trans>
          </button>
        )}
      </>
    )
  return (
    <span aria-live="polite" className="ml-auto flex items-center gap-1.5 pr-1 text-[13px] whitespace-nowrap text-muted-foreground">
      {line}
    </span>
  )
}

/**
 * One entry of the contents as readers see them: its title, indented by level, dots and the page it opens on. The
 * selected one is edited in its place: the title, Change page, Outdent / Indent and ⋯.
 */
export function OutlineRow(props: OutlineRowProps) {
  const { entry, page, pagesFailed, selected, locked } = props
  const { t } = useLingui()
  const [typing, setTyping] = useState(false)
  const row = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (selected) showNearest(row.current)
    else setTyping(false)
  }, [selected])
  const indent = (entry.level - MIN_TOC_LEVEL) * INDENT
  const top = entry.level === MIN_TOC_LEVEL
  const gap = top && "mt-2.5 first:mt-0"

  if (selected && !locked)
    return (
      <li ref={row} data-entry={entry.id} aria-current="true" className={cn("scroll-mt-2", gap)}>
        <div className={cn("my-1 flex flex-col gap-1.5 rounded-xl p-2.5", SELECTED)} style={{ marginLeft: indent }}>
          <div className="flex items-center gap-2.5">
            <TitleInput value={entry.title} locked={locked} focus={props.focus} onCommit={props.onTitle} onStep={props.onStep} onTyping={setTyping} />
            <PageMark page={page} failed={pagesFailed} />
            <ActionMenu
              trigger={<Ellipsis aria-hidden className="size-4" />}
              triggerClassName="grid size-8 shrink-0 place-items-center rounded-md text-foreground hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              triggerAriaLabel={t`More for ${entry.title}`}
              items={[
                { icon: Link2, label: <Trans>Change page</Trans>, onClick: props.onChangePage },
                { icon: Plus, label: <Trans>Add entry below</Trans>, onClick: props.onAddBelow },
                { icon: ExternalLink, hidden: !props.onPreview, label: <Trans>Open linked page in preview</Trans>, onClick: () => props.onPreview?.() },
                { separator: true },
                { icon: Trash2, danger: true, label: <Trans>Remove entry</Trans>, onClick: props.onRemove },
              ]}
            />
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <button type="button" className={cn(TOOL_CLASSNAME, STEP_INK, "font-semibold")} onClick={props.onChangePage}>
              <Link2 aria-hidden />
              <Trans>Change page</Trans>
            </button>
            {props.places.length > 1 && <ChoicePicker choices={props.places} value={entry.sectionId} heading={<Trans>Where on the page it opens</Trans>} ariaLabel={t`Where on the page ${entry.title} opens`} onChange={props.onPlace} triggerClassName={cn(TOOL_CLASSNAME, "min-w-0 [&_span]:max-w-[11em]")} />}
            <button type="button" className={TOOL_CLASSNAME} disabled={entry.level <= MIN_TOC_LEVEL} onClick={() => props.onShift(-1)}>
              <IndentDecrease aria-hidden />
              <Trans>Outdent</Trans>
            </button>
            <button type="button" className={TOOL_CLASSNAME} disabled={entry.level >= MAX_TOC_LEVEL} onClick={() => props.onShift(1)}>
              <IndentIncrease aria-hidden />
              <Trans>Indent</Trans>
            </button>
            <SaveLine state={typing ? undefined : props.save} onRetry={props.onRetry} onUndo={props.onUndo} />
          </div>
          {typing && (
            <p className="px-2 text-[13px] text-muted-foreground">
              <Trans>Saves when you click away · Esc undoes typing</Trans>
            </p>
          )}
        </div>
      </li>
    )

  return (
    <li ref={row} data-entry={entry.id} className={cn("scroll-mt-2", gap)}>
      <button
        type="button"
        onClick={props.onSelect}
        aria-current={selected ? "true" : undefined}
        aria-label={page ? t`${entry.title}, page ${page}` : page === null && !pagesFailed ? t`${entry.title}, no page yet` : entry.title}
        className={cn(
          "flex h-[37px] w-full min-w-0 items-center gap-2.5 rounded-lg pr-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset motion-reduce:transition-none",
          selected ? SELECTED : "hover:bg-muted/60",
        )}
        style={{ paddingLeft: 10 + indent }}
      >
        <span dir="auto" className={cn("min-w-0 truncate text-[15px] text-foreground", top && "font-bold")}>
          {entry.title}
        </span>
        <span aria-hidden className="h-2.5 min-w-6 flex-1 self-center border-b border-dotted border-muted-foreground/60" />
        <PageMark page={page} failed={pagesFailed} />
      </button>
    </li>
  )
}
