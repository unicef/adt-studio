import { memo, useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { Check, ChevronDown, ChevronRight, LoaderCircle } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import type { OutputStatus, StageName } from "@adt/types"
import { useStageAttentionCollapsed } from "@/hooks/use-stage-attention-collapse"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { StageReview } from "../review/useStageReview"
import { useAnnounce } from "./announce"
import { ACTION, FILLED, Mark, SELECTED, type MarkKind } from "./marks"
import { showNearest } from "@/components/app/screens/pipeline/shared/showNearest"

export interface NeedYouRow {
  key: string
  /** "Page 4". */
  place: string
  text: string
  mark: { kind: MarkKind; words: string }
}

/** The step's own words for the list under the page. */
export interface NeedYouCopy {
  /** "5 texts need you". */
  title: string
  /** "Translating 4 texts…". */
  updating: (count: number) => string
  /** "4 texts were translated." */
  updated: (count: number) => string
  /** "Replace your edit with a new translation?" */
  replaceTitle: (count: number) => string
  /** The step's word for making it again ("Translate again"). */
  again: string
  /** In place of "Nothing left to check" when a text type is picked. */
  settled?: string
  /** An item's words in the replace question, where the review doesn't carry them. */
  nameOf?: (output: OutputStatus) => string | undefined
}

/** What a check the person asked for says and offers in the list under the page. */
export interface NeedYouCheck {
  /** In place of the list's own title; without it, the check only adds its line. */
  title?: string
  /** All was found right: the title gets the tick, and there is nothing to open. */
  settled?: boolean
  note?: string
  /** While it runs: 0 to 100, or null when it doesn't say how far it is. */
  progress?: number | null
  /** In place of `issues`, for a step that has its own word and order for the next one ("Next missing"). */
  next?: { label: string; after: (key: string | null) => string | undefined }
  /** The rows the check found something in, for "Next issue". */
  issues?: readonly string[]
  /** "Review again"; `main` when it is what the person came for. */
  again?: { label: string; run: () => void; disabled: boolean; main?: boolean }
}

const HEAD = 52
const ROW = 34
const HEAD_BUTTON = "h-[34px] rounded-lg px-3 text-[13.5px] font-semibold"

/**
 * What needs the person, under the page: how many texts, Update (it leaves the person's own edits alone), Keep, and
 * every text with its reason. It folds to its first line and stays folded for this book and step, like develop's box.
 */
export function NeedYou({
  label,
  stage,
  rows,
  selectedKey,
  onPick,
  review,
  copy,
  check,
  unfinished,
}: {
  label: string
  stage: StageName | "sign-language"
  rows: readonly NeedYouRow[]
  selectedKey: string | null
  onPick: (key: string) => void
  review: StageReview
  copy: NeedYouCopy
  check?: NeedYouCheck
  /** The last run failed or stopped, or something has no result that can be listed here yet: an empty list doesn't mean all is well. */
  unfinished: boolean
}) {
  const { t } = useLingui()
  const listId = useId()
  // Sign language isn't a stage the pipeline runs, so its fold isn't kept with the others: it lasts while the screen is open.
  const isStage = stage !== "sign-language"
  const kept = useStageAttentionCollapsed(label, isStage ? stage : undefined)
  const here = useState(false)
  const [folded, setFolded] = isStage ? kept : here
  const [confirming, setConfirming] = useState(false)
  const { plan, done, updating, disabled } = review
  const updates = plan.update.length > 0 ? review.updates : 0
  const edits = plan.replace.length
  const { keeps } = review
  // Older books don't say who wrote a text: those are protected too, but they aren't "your edits".
  const mine = plan.replace.some((output) => output.manual)
  const replaceTitle = mine ? copy.replaceTitle(edits) : edits > 1 ? t`Replace these texts?` : t`Replace this text?`
  const asking = confirming && edits > 0 && updates === 0 && !updating
  const open = !folded
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (open && selectedKey) showNearest(list.current?.querySelector(`[data-need="${CSS.escape(selectedKey)}"]`))
  }, [open, selectedKey])
  // Another page can take more room once it is in, and the list gets shorter: the picked row stays in sight.
  const picked = useRef(selectedKey)
  picked.current = selectedKey
  useEffect(() => {
    const box = list.current
    if (!open || !box || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => {
      if (picked.current) showNearest(box.querySelector(`[data-need="${CSS.escape(picked.current)}"]`))
    })
    observer.observe(box)
    return () => observer.disconnect()
  }, [open])

  // One stop for the Tab key: the row the arrows went to, else the picked one, else the first.
  const [stop, setStop] = useState<string | null>(null)
  const has = (key: string | null) => key !== null && rows.some((row) => row.key === key)
  const tabKey = has(stop) ? stop : has(selectedKey) ? selectedKey : (rows[0]?.key ?? null)
  const pickRow = useCallback(
    (key: string) => {
      setStop(null)
      onPick(key)
    },
    [onPick],
  )
  const onArrow = (event: KeyboardEvent<HTMLUListElement>) => {
    const at = rows.findIndex((row) => row.key === (event.target as HTMLElement).closest<HTMLElement>("[data-need]")?.dataset.need)
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key]
    if (to === undefined || at < 0) return
    event.preventDefault()
    const row = rows[to]
    if (!row) return
    setStop(row.key)
    list.current?.querySelector<HTMLElement>(`[data-need="${CSS.escape(row.key)}"] button`)?.focus()
  }

  // A check that runs, failed or is out of date says so here even when no text is listed.
  const settled = rows.length === 0 && !updating && (!check?.title || check.settled === true)
  const nothing = unfinished ? null : (copy.settled ?? t`Nothing left to check`)
  const title = updating ? copy.updating(review.writing) : (check?.title ?? (settled ? nothing : copy.title))
  // What the list says when it opens is read with the page; after that, its changes are said.
  const first = useRef(title)
  useAnnounce(title === first.current ? null : title)
  if (title !== first.current) first.current = null
  const failure = t`Some items could not be updated. The list has been refreshed; completed changes are kept.`
  useAnnounce(review.error ? failure : null, "assertive")

  const error = review.error && (
    <p className="pt-1 pl-[21px] text-[13px] text-destructive">
      {failure} {review.error.message}
    </p>
  )

  if (settled) {
    if (!title) return error ? <NeedShell>{error}</NeedShell> : null
    return (
      <NeedShell>
        <SettledTitle action={check?.again && <CheckAgain {...check.again} />}>{title}</SettledTitle>
        {check?.note && <p className="pb-1.5 pl-6 text-[13px] text-muted-foreground">{check.note}</p>}
        {error}
      </NeedShell>
    )
  }

  const note = updating
    ? edits > 0
      ? t`Your own edits are left alone. You can keep working.`
      : t`You can keep working.`
    : done && done.action !== "keep"
      ? edits > 0
        ? `${copy.updated(done.count)} ${t`Your own edits were kept.`}`
        : copy.updated(done.count)
      : review.isRunning
        ? t`A run is going. You can answer these when it finishes.`
        : review.dirty
          ? t`Save or cancel your draft first.`
          : null
  const reviewing = check?.progress !== undefined
  const issues = check?.issues ?? []
  const nextIssue = issues[(issues.indexOf(selectedKey ?? "") + 1) % issues.length]
  const next = check?.next ? check.next.after(selectedKey) : nextIssue !== selectedKey ? nextIssue : undefined
  const nextLabel = check?.next?.label ?? t`Next issue`
  // Beside Update and Keep there is no room left for the title: then "Next issue" goes to the review's own line.
  const crowded = updates > 0 || keeps > 0 || edits > 0
  const natural = HEAD + rows.length * ROW + (note ? 26 : 0) + (check?.note ? 26 : 0) + (reviewing ? 26 : 0) + 8
  return (
    <NeedShell
      // The page gives up room first; the list keeps about three rows in a small window and six in a large one.
      style={open && !asking ? { minHeight: `min(${natural}px, clamp(${HEAD + 3 * ROW}px, calc(93% - 360px), 330px))` } : undefined}
    >
      <div className="flex h-[52px] shrink-0 items-center gap-1.5">
        <button
          type="button"
          data-need-title=""
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setFolded(open)}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {open ? <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" /> : <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
          <span className="line-clamp-2 text-[15px] leading-5 font-semibold text-foreground">{title}</span>
          {(updating || reviewing) && !open && <LoaderCircle aria-hidden className="size-3.5 shrink-0 text-muted-foreground motion-safe:animate-spin" />}
        </button>
        {!updating && (
          <>
            {updates > 0 && (
              <Button size="sm" variant="outline" className={HEAD_BUTTON} disabled={disabled} title={t`Leaves your own edits alone.`} onClick={() => review.run("update")}>
                <Trans>Update {updates}</Trans>
              </Button>
            )}
            {keeps > 0 && (
              <Button size="sm" variant="ghost" className={HEAD_BUTTON} disabled={disabled || asking} onClick={() => review.run("keep")}>
                {keeps < rows.length ? <Trans>Keep {keeps} as is</Trans> : keeps > 1 ? <Trans>Keep all as is</Trans> : <Trans>Keep as is</Trans>}
              </Button>
            )}
            {updates === 0 && edits > 0 && (
              <Button size="sm" variant="ghost" className={HEAD_BUTTON} disabled={disabled || asking} aria-expanded={asking} onClick={() => {
                setConfirming(true)
                setFolded(false)
              }}>
                {!mine ? `${copy.again}…` : edits > 1 ? <Trans>Replace edits…</Trans> : <Trans>Replace edit…</Trans>}
              </Button>
            )}
            {next && !crowded && (
              <Button size="sm" variant="outline" className={HEAD_BUTTON} onClick={() => pickRow(next)}>
                {nextLabel}
              </Button>
            )}
            {check?.again && <CheckAgain {...check.again} />}
          </>
        )}
      </div>
      <div id={listId} hidden={!open} className={cn("min-h-0 flex-col", open && "flex")}>
        {reviewing && <CheckProgress percent={check?.progress ?? null} />}
        {check?.note && (
          <div className="flex shrink-0 flex-wrap gap-x-3 pb-1.5 pl-[22px] text-[13px] text-muted-foreground">
            <p>{check.note}</p>
            {next && crowded && !updating && (
              <button type="button" className={cn(ACTION, "text-foreground")} onClick={() => pickRow(next)}>
                {nextLabel}
              </button>
            )}
          </div>
        )}
        {note && <p className="shrink-0 pb-1.5 pl-[22px] text-[13px] text-muted-foreground">{note}</p>}
        {asking ? (
          <div role="group" aria-label={replaceTitle} className="flex min-h-0 flex-col gap-2 rounded-xl bg-muted p-3.5 text-[13.5px]">
            <p className="font-semibold text-foreground">{replaceTitle}</p>
            <p className="text-foreground">
              {!mine ? (
                edits > 1 ? (
                  <Trans>This replaces the texts below and updates what was made from them, such as their audio.</Trans>
                ) : (
                  <Trans>This replaces the text below and updates what was made from it, such as its audio.</Trans>
                )
              ) : edits > 1 ? (
                <Trans>This replaces the edits below and updates what was made from them, such as their audio.</Trans>
              ) : (
                <Trans>This replaces the edit below and updates what was made from it, such as its audio.</Trans>
              )}
            </p>
            <ul className="max-h-28 min-h-0 overflow-y-auto text-muted-foreground">
              {plan.replace.map((output) => (
                <li key={`${output.identity.kind}:${output.identity.id}`} className="truncate">
                  {output.text || output.sourceText || copy.nameOf?.(output) || output.identity.id}
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                className={FILLED}
                disabled={disabled}
                onClick={() => {
                  setConfirming(false)
                  review.run("replace")
                }}
              >
                {copy.again}
              </button>
              <button type="button" className={cn(ACTION, "px-2 font-medium text-foreground")} onClick={() => setConfirming(false)}>
                <Trans>Cancel</Trans>
              </button>
            </div>
          </div>
        ) : (
          <ul ref={list} onKeyDown={onArrow} style={{ "--place": `${Math.max(...rows.map((row) => row.place.length), 7)}ch` } as React.CSSProperties} className="-mx-0.5 min-h-0 overflow-y-auto overscroll-contain px-0.5 pb-1 [scrollbar-width:thin]">
            {rows.map((row) => (
              <NeedRow key={row.key} row={row} selected={row.key === selectedKey} tabbable={row.key === tabKey} onPick={pickRow} />
            ))}
          </ul>
        )}
        {error}
      </div>
    </NeedShell>
  )
}

function CheckAgain({ label, run, disabled, main = false }: NonNullable<NeedYouCheck["again"]>) {
  return (
    <Button size="sm" variant={main ? "outline" : "ghost"} className={HEAD_BUTTON} disabled={disabled} onClick={run}>
      {label}
    </Button>
  )
}

function CheckProgress({ percent }: { percent: number | null }) {
  const { t, i18n } = useLingui()
  const done = percent === null ? null : Math.round(Math.min(100, Math.max(0, percent)))
  return (
    <div className="flex h-[26px] shrink-0 items-center gap-2.5 pl-[22px]">
      <div role="progressbar" aria-label={t`Review progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={done ?? undefined} className="h-1 flex-1 overflow-hidden rounded-full bg-[color-mix(in_oklab,var(--chrome-hex)_12%,var(--card))] dark:bg-[color-mix(in_oklab,var(--chrome-hex)_28%,var(--card))]">
        <div style={{ width: `${done ?? 30}%` }} className={cn("h-full rounded-full bg-[color:var(--chrome-hex)] transition-[width] duration-300 motion-reduce:transition-none", done === null && "motion-safe:animate-pulse")} />
      </div>
      {done !== null && <span className="text-[13px] text-muted-foreground tabular-nums">{new Intl.NumberFormat(i18n.locale, { style: "percent" }).format(done / 100)}</span>}
    </div>
  )
}

/** Its own component, so picking a text redraws two lines and not a whole book's. */
export const NeedRow = memo(function NeedRow({ row, selected, tabbable, onPick }: { row: NeedYouRow; selected: boolean; tabbable: boolean; onPick: (key: string) => void }) {
  return (
    <li data-need={row.key} className="[contain-intrinsic-size:auto_34px] [content-visibility:auto]">
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        tabIndex={tabbable ? 0 : -1}
        onClick={() => onPick(row.key)}
        className={cn(
          "flex h-[34px] w-full items-center gap-3 rounded-lg px-2 text-left text-[13.5px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
          selected ? SELECTED : "hover:bg-muted",
        )}
      >
        {/* As wide as the longest place in this language: the page number is never cut. */}
        <span className="min-w-[var(--place)] shrink-0 whitespace-nowrap text-muted-foreground tabular-nums">{row.place}</span>
        <span dir="auto" className="min-w-0 flex-1 truncate text-foreground">
          {row.text}
        </span>
        <Mark kind={row.mark.kind} className="shrink-0 text-[13px]">
          {row.mark.words}
        </Mark>
      </button>
    </li>
  )
})

export function NeedShell({ children, style }: { children: ReactNode; style?: React.CSSProperties }) {
  const { t } = useLingui()
  return (
    // It gives up room long before the page above it does.
    <section aria-label={t`What needs you`} data-need-you="" style={style} className="mx-0 flex shrink-[1000] flex-col border-t px-2 pt-1.5">
      {children}
    </section>
  )
}

/** "Nothing left to check". */
export function SettledTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div data-need-title="" tabIndex={-1} className="flex h-[52px] items-center gap-2 rounded text-[15px] font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Check aria-hidden className="size-4 text-emerald-600 dark:text-emerald-400" strokeWidth={2.4} />
      {action ? <span className="min-w-0 flex-1">{children}</span> : children}
      {action}
    </div>
  )
}
