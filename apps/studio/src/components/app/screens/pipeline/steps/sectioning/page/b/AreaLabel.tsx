import { useLingui } from "@lingui/react/macro"
import { Check, ChevronDown, EyeOff, Scissors } from "lucide-react"
import { FOCUS_RING_CLASSES } from "@/components/ui/segmented-control"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { PartKindMenu } from "../PartKindMenu"
import { BlockList } from "../parts/BlockList"
import { PartMoreMenu } from "../parts/PartDecision"
import type { MoreMenuItem } from "../../../shared/page-view/DecideParts"
import type { Part, PartsPage } from "../usePartsPage"
import { usePartWords } from "../partWords"
import { partColour } from "../types"

const BAR_BUTTON = cn(
  "flex h-6 min-w-0 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-semibold transition-colors duration-150 hover:bg-muted active:scale-[0.97] disabled:opacity-55 data-[state=open]:bg-muted motion-reduce:transition-none",
  FOCUS_RING_CLASSES,
)

/**
 * A part's label bar (design §5, 28 px): number · kind ▾ · its state ("Left out" / "In the book") then the action
 * that changes it ("Put in" / "Leave out"), so the two are never confused (SF20) · ✂ (its blocks, to pick the split) ·
 * Join ▾ when there is a part to join on this page, else `…` (joins across pages are named in the menu). Colour goes by part number and the number is always there, so colour is never
 * the only cue.
 */
export function AreaLabel({
  label,
  part,
  data,
  compact,
  kindOpen,
  onKindOpen,
  splitOpen,
  onSplitOpen,
  focusSeam,
  onSplit,
  onSeamFocus,
  suggestLabel,
  canJoinHere,
  menu,
  onFocus,
  className,
}: {
  label: string
  part: Part
  data: PartsPage
  compact: boolean
  kindOpen: boolean
  onKindOpen: (open: boolean) => void
  splitOpen: boolean
  onSplitOpen: (open: boolean) => void
  focusSeam: number | null
  onSplit: (before: number) => void
  onSeamFocus: (before: number | null) => void
  suggestLabel: string | null
  /** Another part on this page to join with; else the menu's trigger is `…`. */
  canJoinHere: boolean
  menu: MoreMenuItem[]
  onFocus: () => void
  className?: string
}) {
  const { t } = useLingui()
  const words = usePartWords()
  const out = part.section.isPruned
  return (
    <span
      data-area-label={part.index}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation()
        onFocus()
      }}
      className={cn("pointer-events-auto flex h-7 max-w-[calc(100%-8px)] items-center gap-0.5 rounded-lg border bg-card/95 py-0.5 pr-0.5 pl-1 text-foreground shadow-md backdrop-blur-sm", className)}
    >
      <span className={cn("grid h-5 min-w-5 shrink-0 place-items-center rounded-[5px] px-1 font-mono text-[10.5px] font-bold text-white tabular-nums", out && "bg-zinc-500")} style={out ? undefined : { background: partColour(part.index) }}>
        {part.index + 1}
      </span>
      <PartKindMenu value={part.section.sectionType} onPick={(kind) => data.actions.setKind(part.index, kind)} prunedKinds={data.prunedKinds} disabledKinds={data.disabledKinds} open={kindOpen} onOpenChange={onKindOpen}>
        <button type="button" className={cn(BAR_BUTTON, "max-w-[180px]")} title={t`Kind: ${words.kind(part.section.sectionType)} (${part.section.sectionType}). Change it (T).`} data-kind-button={part.index}>
          <span className="truncate">{words.kind(part.section.sectionType)}</span>
          <ChevronDown className="size-3 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      </PartKindMenu>
      {!compact && (
        <span className={cn("flex h-6 shrink-0 items-center gap-1 px-1 text-[11px] font-medium", out ? "text-muted-foreground" : "text-emerald-700 dark:text-emerald-300")} data-part-state={out ? "out" : "in"}>
          {out ? <EyeOff className="size-3" aria-hidden /> : <Check className="size-3" strokeWidth={3} aria-hidden />}
          {out ? words.leftOut : words.inBook}
          <span aria-hidden className="text-muted-foreground">·</span>
        </span>
      )}
      <button
        type="button"
        onClick={() => data.actions.toggleOut(part.index)}
        disabled={!!data.lock}
        title={data.lock ?? (out ? t`Left out. Put it in the book (L).` : t`In the book. Leave it out (L).`)}
        data-state-chip={out ? "out" : "in"}
        className={cn(BAR_BUTTON, "text-[var(--chrome-hex)]")}
      >
        {out ? t`Put in` : t`Leave out`}
      </button>
      {part.blocks.length > 1 && (
        <Popover open={splitOpen} onOpenChange={onSplitOpen}>
          <PopoverTrigger asChild>
            <button type="button" className={BAR_BUTTON} disabled={!!data.lock} title={data.lock ?? t`Split this part (S)`} aria-label={t`Split part ${part.index + 1}`} data-split-open={part.index}>
              <Scissors className="size-3.5" aria-hidden />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="max-h-[min(60vh,440px)] w-[420px] overflow-y-auto p-2"
            // The focus goes to the keyed (or suggested) seam: ↑ ↓ move it, Enter splits, Esc closes (SF13).
            onOpenAutoFocus={(event) => {
              event.preventDefault()
              const content = event.currentTarget as HTMLElement
              requestAnimationFrame(() => content.querySelector<HTMLElement>("[data-split-seam][tabindex='0']")?.focus())
            }}
          >
            <p className="px-1 pb-1 text-[12px] font-semibold">{t`Pick where to split part ${part.index + 1}`}</p>
            <BlockList
              label={label}
              part={part}
              suggest={part.seam}
              suggestLabel={suggestLabel}
              focusSeam={focusSeam}
              onSeamFocus={onSeamFocus}
              lock={data.lock}
              onSplit={(before) => {
                onSplitOpen(false)
                onSplit(before)
              }}
            />
          </PopoverContent>
        </Popover>
      )}
      {compact || !canJoinHere ? (
        <PartMoreMenu label={t`More for part ${part.index + 1}`} items={menu} size="sm" width="w-60" />
      ) : (
        <PartMoreMenu
          label={t`Join and more for part ${part.index + 1}`}
          items={menu}
          width="w-60"
          trigger={
            <button type="button" className={BAR_BUTTON} aria-label={t`Join and more for part ${part.index + 1}`}>
              {t`Join`}
              <ChevronDown className="size-3 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          }
        />
      )}
    </span>
  )
}
