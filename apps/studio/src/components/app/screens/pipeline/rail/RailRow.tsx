import type { ReactNode } from "react"
import { Eye, EyeOff } from "lucide-react"
import { cn } from "@/lib/utils"
import { RailThumb } from "./RailThumb"
import { splitMatch, type RailEntry } from "./railModel"

/** Stage ink / tint (left-rail design §2.10): ink 78 % to black (dark 62 % to white), tint 8 % (dark 18 %). */
export const RAIL_INK = "text-[color-mix(in_oklab,var(--rail-hex)_78%,black)] dark:text-[color-mix(in_oklab,var(--rail-hex)_62%,white)]"
export const RAIL_SELECTED =
  // eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
  "bg-[color-mix(in_oklab,var(--rail-hex)_8%,var(--card))] outline-2 -outline-offset-2 outline-[color-mix(in_oklab,var(--rail-hex)_78%,black)] dark:bg-[color-mix(in_oklab,var(--rail-hex)_18%,var(--card))] dark:outline-[color-mix(in_oklab,var(--rail-hex)_62%,white)]"
export const AMBER_TEXT = "text-[#b45309] dark:text-[#fbbf24]"

export function Highlight({ text, needle }: { text: string; needle: string }): ReactNode {
  const parts = splitMatch(text, needle)
  if (!parts) return text
  return (
    <>
      {parts[0]}
      <mark className="rounded-[2px] bg-[color-mix(in_oklab,var(--rail-hex)_30%,transparent)] text-inherit">{parts[1]}</mark>
      {parts[2]}
    </>
  )
}

export function CountPill({ entry, selected }: { entry: RailEntry; selected: boolean }) {
  if (entry.count == null) return null
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-1.5 font-mono text-[0.85em] leading-[1.45] tabular-nums",
        selected ? "bg-[color-mix(in_oklab,var(--rail-hex)_16%,transparent)] text-foreground" : "bg-muted text-muted-foreground",
      )}
    >
      {entry.count}
    </span>
  )
}

export interface RailItemProps {
  entry: RailEntry
  selected: boolean
  focused: boolean
  needle: string
  stateWord: string | null
  name: string
  setsize: number
  posinset: number
  shotWidth: number
  onClick: () => void
}

/**
 * A group caption in the list ("To check · 2", "Other pages"): not an option, the keys step over it. In the 72 px
 * mini strip the words do not fit, so it is an eye + count ("To check") or a rule + count ("Other pages"), with the
 * words in the tooltip.
 */
export function RailCaption({ entry, mini }: { entry: RailEntry; mini: boolean }) {
  const look = entry.check === "look"
  if (mini)
    return (
      <div
        aria-hidden
        title={entry.count != null ? `${entry.title} · ${entry.count}` : entry.title}
        data-rail-caption={entry.key}
        className={cn("flex size-full items-end justify-center gap-1 px-1 pb-2 text-[11px] font-semibold select-none tabular-nums", look ? AMBER_TEXT : "text-muted-foreground")}
      >
        {look ? <Eye className="size-3.5 shrink-0" strokeWidth={2.4} /> : <span className="mb-[0.55em] h-px flex-1 bg-border" />}
        {entry.count != null && <span className="font-mono">{entry.count}</span>}
        {!look && <span className="mb-[0.55em] h-px flex-1 bg-border" />}
      </div>
    )
  return (
    <div
      aria-hidden
      data-rail-caption={entry.key}
      className={cn("flex size-full items-end gap-1.5 px-1.5 pb-1.5 text-[10.5px] font-semibold tracking-[0.06em] uppercase select-none", look ? AMBER_TEXT : "text-muted-foreground")}
    >
      <span className="truncate">{entry.title}</span>
      {entry.count != null && <span className="font-mono tabular-nums">{entry.count}</span>}
    </div>
  )
}

/** A ★: thumbnail, name line (name · flags · edited dot · count), state words or text, text (§3.1). */
export function RailRow({ entry, selected, focused, needle, stateWord, name, setsize, posinset, shotWidth, onClick }: RailItemProps) {
  const hasThumb = entry.kind === "page" || !!entry.quiz || !!entry.thumb
  const amber = entry.state === "failed" || entry.state === "stale"
  return (
    <div
      role="option"
      id={`rail-opt-${entry.key}`}
      data-rail-key={entry.key}
      aria-selected={selected}
      aria-setsize={setsize}
      aria-posinset={posinset}
      aria-label={name}
      tabIndex={focused ? 0 : -1}
      onClick={onClick}
      className={cn(
        "flex size-full cursor-default items-center gap-2.5 rounded-[9px] px-2 text-left select-none transition-opacity duration-150",
        entry.dim && !selected && "opacity-[0.42] hover:opacity-80 focus-visible:opacity-100",
        "focus-visible:ring-2 focus-visible:ring-[color-mix(in_oklab,var(--rail-hex)_55%,transparent)]",
        selected ? RAIL_SELECTED : "outline-none hover:bg-muted",
      )}
    >
      {hasThumb && <RailThumb entry={entry} shotWidth={shotWidth} />}
      <span aria-hidden className={cn("flex min-w-0 flex-1 flex-col gap-0.5", !entry.text && !stateWord && "justify-center")}>
        <span className="flex min-w-0 items-center gap-1.5 text-[length:var(--rail-name)] leading-tight">
          {entry.leftOut && <EyeOff className="size-[1em] shrink-0 text-muted-foreground" />}
          <span className={cn("min-w-0 flex-1 truncate font-[650] text-foreground", selected && RAIL_INK, entry.leftOut && "text-muted-foreground line-through")}>{entry.title}</span>
          {entry.flags?.map((flag) => <flag.icon key={flag.label} aria-hidden className="size-3 shrink-0 text-muted-foreground" />)}
          {entry.meta && <span className="flex shrink-0 items-center gap-0.5 text-[0.85em] text-muted-foreground tabular-nums">{entry.meta}</span>}
          {entry.edited && <span className="size-[7px] shrink-0 rounded-full bg-[var(--rail-hex)]" />}
          <CountPill entry={entry} selected={selected} />
        </span>
        {stateWord && (
          <span className={cn("truncate text-[length:var(--rail-text)] leading-snug font-semibold", amber ? AMBER_TEXT : entry.state === "running" ? RAIL_INK : "text-muted-foreground")}>{stateWord}</span>
        )}
        {entry.text && (
          <span className={cn("text-[length:var(--rail-text)] leading-snug text-muted-foreground", stateWord || entry.sub ? "line-clamp-1" : "line-clamp-2", selected && "text-foreground/75")}>
            <Highlight text={entry.text} needle={needle} />
          </span>
        )}
        {entry.sub && <span className="truncate font-mono text-[0.8em] text-[length:var(--rail-text)] text-muted-foreground">{entry.sub}</span>}
      </span>
    </div>
  )
}

/** A's strip (72 px): thumbnail with the page number under it, the same marks, the same listbox. */
export function RailMiniRow({ entry, selected, focused, name, setsize, posinset, shotWidth, onClick }: RailItemProps) {
  return (
    <div
      role="option"
      id={`rail-opt-${entry.key}`}
      data-rail-key={entry.key}
      aria-selected={selected}
      aria-setsize={setsize}
      aria-posinset={posinset}
      aria-label={name}
      tabIndex={focused ? 0 : -1}
      onClick={onClick}
      className={cn(
        "flex size-full cursor-default flex-col items-center justify-center gap-1 rounded-[9px] select-none transition-opacity duration-150",
        entry.dim && !selected && "opacity-[0.42] hover:opacity-80 focus-visible:opacity-100",
        "focus-visible:ring-2 focus-visible:ring-[color-mix(in_oklab,var(--rail-hex)_55%,transparent)]",
        selected ? RAIL_SELECTED : "outline-none hover:bg-muted",
      )}
    >
      <RailThumb entry={entry} shotWidth={shotWidth} strip />
      <span aria-hidden className={cn("font-mono text-[10.5px] leading-none font-semibold text-muted-foreground tabular-nums", selected && RAIL_INK, entry.leftOut && "line-through")}>
        {entry.pageNumber ?? entry.title.slice(0, 4)}
      </span>
    </div>
  )
}
