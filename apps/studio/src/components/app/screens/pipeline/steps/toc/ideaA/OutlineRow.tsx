import { useEffect, useRef, useState } from "react"
import { Check, CircleAlert, Ellipsis, IndentDecrease, IndentIncrease, Link2, PenLine, Plus, Trash2 } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import type { TocEntry } from "@/api/client"
import { ActionMenu } from "@/components/ui/action-menu"
import { cn } from "@/lib/utils"
import { HEADER_BUTTON } from "../../shared/pagebypage/PageByPageHeader"
import { MAX_TOC_LEVEL, MIN_TOC_LEVEL } from "../tocRows"

const SMALL = cn(HEADER_BUTTON, "h-7 gap-1 px-2 text-[12.5px] [&_svg]:size-3.5")
const MORE = cn(HEADER_BUTTON, "h-7 w-7 justify-center border-transparent px-0 hover:border-border")

export interface OutlineRowProps {
  entry: TocEntry
  /** The page it opens on; null: "No page yet"; undefined while the sections load. */
  page: number | null | undefined
  edited: boolean
  editing: boolean
  /** The pages view's narrow outline: page numbers without leaders, edit tools on a second line. */
  compact?: boolean
  locked: boolean
  /** This entry holds the last saved change. */
  saved: boolean
  saving: boolean
  failed: boolean
  onRetry: () => void
  onUndo?: () => void
  onEdit: () => void
  onDone: () => void
  onTitle: (title: string) => void
  onShift: (delta: number) => void
  onRemove: () => void
  onAddBelow: () => void
  onChangePage: () => void
  /** Select the title when the row opens (a new entry). */
  selectTitle?: boolean
}

/** The save state, in a polite live region that stays mounted so "Saving…" / "Saved" / "Not saved" are announced. */
function SaveLine(props: Pick<OutlineRowProps, "saved" | "saving" | "failed" | "onRetry" | "onUndo">) {
  return (
    <span aria-live="polite" className="contents">
      <SaveState {...props} />
    </span>
  )
}

function SaveState({ saved, saving, failed, onRetry, onUndo }: Pick<OutlineRowProps, "saved" | "saving" | "failed" | "onRetry" | "onUndo">) {
  if (failed)
    return (
      <span className="flex items-center gap-1.5 text-[12px] whitespace-nowrap">
        <CircleAlert aria-hidden className="size-3 text-destructive" />
        <span className="font-medium text-destructive">
          <Trans>Not saved</Trans>
        </span>
        <span aria-hidden>·</span>
        <button type="button" onClick={onRetry} className="font-medium text-foreground hover:underline">
          <Trans>Try again</Trans>
        </button>
      </span>
    )
  if (saving)
    return (
      <span className="text-[12px] whitespace-nowrap text-muted-foreground">
        <Trans>Saving…</Trans>
      </span>
    )
  if (!saved) return null
  return (
    <span className="flex items-center gap-1.5 text-[12px] whitespace-nowrap text-muted-foreground">
      <Check aria-hidden className="size-3" strokeWidth={2.6} />
      <Trans>Saved</Trans>
      {onUndo && (
        <>
          <span aria-hidden>·</span>
          <button type="button" onClick={onUndo} className="font-medium text-foreground underline underline-offset-2 hover:text-[color:var(--chrome-hex)]">
            <Trans>Undo</Trans>
          </button>
        </>
      )}
    </span>
  )
}

function PageMark({ page }: { page: number | null | undefined }) {
  if (page === undefined) return <span aria-hidden className="h-2.5 w-5 shrink-0 rounded bg-muted-foreground/20" />
  if (page === null)
    return (
      <span className="shrink-0 text-[13px] font-medium whitespace-nowrap text-[#c2410c] dark:text-[#fb923c]">
        <Trans>No page yet</Trans>
      </span>
    )
  return <span className="shrink-0 font-serif text-[15px] text-foreground tabular-nums">{page}</span>
}

/** The title box of an entry being edited: Enter or leaving saves, Esc drops the typing (then closes). */
function TitleInput({ value, locked, selectTitle, onCommit, onDone, className }: { value: string; locked: boolean; selectTitle?: boolean; onCommit: (title: string) => void; onDone: () => void; className?: string }) {
  const { t } = useLingui()
  const [draft, setDraft] = useState(value)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    ref.current?.focus()
    if (selectTitle) ref.current?.select()
  }, [selectTitle])
  useEffect(() => {
    if (document.activeElement !== ref.current) setDraft(value)
  }, [value])
  const commit = () => {
    const next = draft.trim()
    if (next && next !== value) onCommit(next)
    else setDraft(value)
  }
  return (
    <input
      ref={ref}
      value={draft}
      disabled={locked}
      aria-label={t`Entry title`}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault()
          commit()
        } else if (event.key === "Escape") {
          event.preventDefault()
          event.stopPropagation()
          if (draft !== value) setDraft(value)
          else onDone()
        }
      }}
      className={cn("min-w-0 bg-transparent font-serif text-[15.5px] text-foreground outline-none", className)}
    />
  )
}

/**
 * One entry of the Contents A outline (Design source 10839:4660): the title in the book's serif, indented by
 * level, a dotted leader and the page it opens on ("No page yet" when none). Clicking it opens it for editing
 * in place: the title, Outdent / Indent, "Saved · Undo" and ⋯ (Change page, Add entry below, Remove entry).
 */
export function OutlineRow(props: OutlineRowProps) {
  const { entry, page, edited, editing, compact = false, locked } = props
  const { t } = useLingui()
  const indent = (entry.level - MIN_TOC_LEVEL) * (compact ? 18 : 28)
  const strong = entry.level === MIN_TOC_LEVEL
  const tools = (
    <>
      <button type="button" className={SMALL} disabled={locked || entry.level <= MIN_TOC_LEVEL} onClick={() => props.onShift(-1)}>
        <IndentDecrease aria-hidden />
        <Trans>Outdent</Trans>
      </button>
      <button type="button" className={SMALL} disabled={locked || entry.level >= MAX_TOC_LEVEL} onClick={() => props.onShift(1)}>
        <IndentIncrease aria-hidden />
        <Trans>Indent</Trans>
      </button>
    </>
  )
  const menu = (
    <ActionMenu
      trigger={<Ellipsis aria-hidden className="size-4" />}
      triggerClassName={MORE}
      triggerAriaLabel={t`More for ${entry.title}`}
      triggerDisabled={locked}
      items={[
        { icon: Link2, label: <Trans>Change page</Trans>, onClick: props.onChangePage },
        { icon: Plus, label: <Trans>Add entry below</Trans>, onClick: props.onAddBelow },
        { separator: true },
        { icon: Trash2, danger: true, label: <Trans>Remove entry</Trans>, onClick: props.onRemove },
      ]}
    />
  )
  const save = <SaveLine saved={props.saved} saving={props.saving} failed={props.failed} onRetry={props.onRetry} onUndo={props.onUndo} />

  if (editing && compact)
    return (
      <li data-entry={entry.id} className={cn(strong && "mt-3 first:mt-0")}>
        <div className="flex flex-col gap-2 rounded-lg border border-[color:var(--chrome-hex)] p-2.5" style={{ marginLeft: indent }}>
          <div className="flex items-center gap-2">
            <TitleInput value={entry.title} locked={locked} selectTitle={props.selectTitle} onCommit={props.onTitle} onDone={props.onDone} className="h-9 flex-1 rounded-md border bg-card px-2.5" />
            <PageMark page={page} />
            {menu}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" className={cn(SMALL, "border-[color:var(--chrome-hex)] text-[color:var(--chrome-hex)]")} disabled={locked} onClick={props.onChangePage}>
              <Link2 aria-hidden />
              <Trans>Change page</Trans>
            </button>
            {tools}
            <span className="ml-auto">{save}</span>
          </div>
        </div>
      </li>
    )

  if (editing)
    return (
      <li data-entry={entry.id} className={cn(strong && "mt-4 first:mt-0")}>
        <div className="flex h-11 items-center gap-2 rounded-lg border border-[color:var(--chrome-hex)] pr-2" style={{ paddingLeft: 12 + indent }}>
          <TitleInput value={entry.title} locked={locked} selectTitle={props.selectTitle} onCommit={props.onTitle} onDone={props.onDone} className={cn("max-w-[45%] min-w-[8ch] shrink-0 [field-sizing:content]", strong && "font-semibold")} />
          {tools}
          {save}
          <span aria-hidden className="h-2.5 min-w-6 flex-1 self-center border-b border-dotted border-muted-foreground/50" />
          <PageMark page={page} />
          {menu}
        </div>
      </li>
    )

  return (
    <li data-entry={entry.id} className={cn(strong && (compact ? "mt-3 first:mt-0" : "mt-4 first:mt-0"))}>
      <button
        type="button"
        onClick={props.onEdit}
        disabled={locked}
        aria-label={page ? t`Edit ${entry.title}, page ${page}` : t`Edit ${entry.title}, no page yet`}
        className={cn(
          "group flex w-full min-w-0 items-center gap-2 rounded-lg text-left transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:hover:bg-transparent",
          compact ? "h-8 pr-1.5" : "h-[38px] pr-[44px]",
        )}
        style={{ paddingLeft: (compact ? 8 : 12) + indent }}
      >
        <span className={cn("min-w-0 truncate font-serif text-foreground", compact ? "text-[14px]" : "text-[15.5px]", strong && "font-semibold")}>{entry.title}</span>
        {edited && (
          <span className="flex shrink-0 items-center gap-1 text-[12.5px] text-muted-foreground">
            <PenLine aria-hidden className="size-3" />
            {!compact && <Trans>Edited by you</Trans>}
          </span>
        )}
        <span aria-hidden className={cn("h-2.5 min-w-6 flex-1 self-center", !compact && "border-b border-dotted border-muted-foreground/50")} />
        <PageMark page={page} />
      </button>
    </li>
  )
}
