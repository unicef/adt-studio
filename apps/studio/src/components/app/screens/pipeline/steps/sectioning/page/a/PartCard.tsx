import { memo, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { ArrowRight, ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"
import { FOCUS_RING_CLASSES } from "@/components/ui/segmented-control"
import { PartKindMenu } from "../PartKindMenu"
import { StateChip } from "../parts/StateChip"
import { PartMoreMenu } from "../parts/PartDecision"
import { BlockList } from "../parts/BlockList"
import type { MoreMenuItem } from "../../../shared/page-view/DecideParts"
import type { Part, PartsPage } from "../usePartsPage"
import { usePartWords } from "../partWords"
import { extractedImageUrl } from "../../../extract/useExtractImages"
import { TREE_DRAG_TYPE } from "@/components/section-tree-editor/SectionTreeEditor"

/**
 * One part (design §4): number · kind button · In the book / Left out · `…`; what is inside and where it goes; its
 * blocks with the split seams when open (the focused part, or the only one), else one line.
 */
export const PartCard = memo(function PartCard({
  label,
  part,
  data,
  open,
  focused,
  active,
  fresh,
  suggest,
  focusSeam,
  lines,
  fold,
  kindOpen,
  menu,
  onFocus,
  onHover,
  onKindOpen,
  onSplit,
  suggestLabel,
  onSeamFocus,
  partCount,
  onMoveBlock,
  onDragBlock,
  dropEdge,
  onDropBlock,
}: {
  label: string
  part: Part
  data: PartsPage
  open: boolean
  focused: boolean
  /** Its outline is lit (pointer or focus). */
  active: boolean
  /** Made by a split just now: enters with a short fade. */
  fresh: boolean
  suggest: number | null
  focusSeam: number | null
  lines: 1 | 2
  fold: boolean
  kindOpen: boolean
  menu: MoreMenuItem[]
  onFocus: (index: number) => void
  onHover: (index: number | null) => void
  onKindOpen: (index: number | null) => void
  onSplit: (index: number, before: number) => void
  suggestLabel?: string | null
  onSeamFocus?: (index: number, before: number | null) => void
  partCount: number
  onMoveBlock: (from: number, nodeId: string, to: number) => void
  /** One of its blocks is being dragged (null: let go). */
  onDragBlock: (nodeId: string | null) => void
  /** A block of another part is being dragged: the edge it would land on. */
  dropEdge: "top" | "bottom" | null
  onDropBlock: () => void
}) {
  const { t } = useLingui()
  const words = usePartWords()
  const out = part.section.isPruned
  const [over, setOver] = useState(false)
  const landing = over ? dropEdge : null
  const textBlocks = part.blocks.filter((block) => block.pictures.length === 0).length
  const empty = !out && !part.bookPage
  return (
    <article
      data-part-card={part.index}
      data-focused={focused || undefined}
      data-drop={landing ?? undefined}
      onDragOver={(event) => {
        if (!dropEdge || !event.dataTransfer.types.includes(TREE_DRAG_TYPE)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = "move"
        setOver(true)
      }}
      onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setOver(false)}
      onDrop={(event) => {
        setOver(false)
        if (!dropEdge || !event.dataTransfer.types.includes(TREE_DRAG_TYPE)) return
        event.preventDefault()
        onDropBlock()
      }}
      onMouseEnter={() => onHover(part.index)}
      onMouseLeave={() => onHover(null)}
      onFocusCapture={() => !focused && onFocus(part.index)}
      aria-label={t`Part ${part.index + 1}: ${words.kind(part.section.sectionType)}, ${out ? words.leftOut : words.inBook}`}
      className={cn(
        "relative flex shrink-0 flex-col gap-1 rounded-[10px] border bg-card px-2.5 py-2 transition-[border-color,box-shadow] duration-150 ease-out motion-reduce:transition-none",
        out && "border-dashed",
        (focused || active) && "border-[color-mix(in_srgb,var(--chrome-hex)_55%,transparent)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--chrome-hex)_14%,transparent)]",
        fresh && "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1 motion-safe:duration-200 motion-safe:ease-out",
      )}
    >
      {landing && <span aria-hidden className={cn("pointer-events-none absolute inset-x-2 h-1 rounded-full bg-[var(--chrome-hex)]", landing === "top" ? "-top-[2.5px]" : "-bottom-[2.5px]")} />}
      <div className="flex h-7 min-w-0 items-center gap-1.5">
        <span className={cn("grid h-5 min-w-5 shrink-0 place-items-center rounded-[5px] px-1 font-mono text-[10.5px] font-bold tabular-nums", out ? "bg-muted text-muted-foreground" : "bg-[var(--chrome-hex)] text-white")}>{part.index + 1}</span>
        <PartKindMenu side="left" value={part.section.sectionType} onPick={(kind) => data.actions.setKind(part.index, kind)} prunedKinds={data.prunedKinds} disabledKinds={data.disabledKinds} open={kindOpen} onOpenChange={(next) => onKindOpen(next ? part.index : null)}>
          <button
            type="button"
            data-kind-button={part.index}
            title={t`Kind: ${words.kind(part.section.sectionType)} (${part.section.sectionType}). Change it (T).`}
            className={cn("flex h-7 min-w-0 items-center gap-1 rounded-lg border bg-card px-2 text-[12.5px] font-semibold transition-colors duration-150 hover:bg-muted data-[state=open]:bg-muted", FOCUS_RING_CLASSES)}
          >
            <span className="min-w-0 truncate">{words.kind(part.section.sectionType)}</span>
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          </button>
        </PartKindMenu>
        <span className="flex-1" />
        <StateChip out={out} onToggle={() => data.actions.toggleOut(part.index)} disabled={!!data.lock} reason={data.lock} />
        <PartMoreMenu label={t`More for part ${part.index + 1}`} items={menu} size="sm" width="w-60" />
      </div>
      <div className="flex h-[18px] min-w-0 items-center gap-2 pl-0.5 text-[11.5px] text-muted-foreground">
        <span className="min-w-0 truncate">{empty ? t`Empty: it makes no page in the book` : words.contents(part.lines, part.pictures)}</span>
        {!empty && <span className={cn("ml-auto flex shrink-0 items-center gap-1", !out && "font-medium text-foreground/80")}>
          <ArrowRight className="size-3" aria-hidden />
          {part.bookPage ? words.storyboardPage(part.bookPage) : words.notInBook}
        </span>}
      </div>
      {part.blocks.length === 0 ? null : open ? (
        <BlockList
          label={label}
          part={part}
          suggest={suggest}
          suggestLabel={suggestLabel}
          focusSeam={focusSeam}
          lines={lines}
          fold={fold}
          lock={data.lock}
          onSplit={(before) => onSplit(part.index, before)}
          onSeamFocus={onSeamFocus ? (before) => onSeamFocus(part.index, before) : undefined}
          move={partCount > 1 && !data.lock ? { partCount, onMove: (nodeId, to) => onMoveBlock(part.index, nodeId, to), onDrag: onDragBlock } : null}
          className="mt-1 border-t pt-1"
        />
      ) : (
        <button type="button" onClick={() => onFocus(part.index)} className={cn("flex h-[30px] min-w-0 items-center gap-1.5 rounded-md px-1 text-left text-[11.5px] text-muted-foreground transition-colors duration-150 hover:bg-muted/60", FOCUS_RING_CLASSES)}>
          {textBlocks === 0 && part.pictures > 0 && !part.first ? (
            <>
              <span className="grid size-[22px] shrink-0 place-items-center overflow-hidden rounded-[4px] border bg-muted">
                <img src={extractedImageUrl(label, part.pictureIds[0])} alt="" loading="lazy" className="max-h-full max-w-full object-contain" />
              </span>
              <span className="shrink-0 font-medium text-foreground/80">{words.pictures(part.pictures)}</span>
            </>
          ) : (
            <>
              <span className="shrink-0 font-medium text-foreground/80">{t`${plural(textBlocks || part.blocks.length, { one: "# block", other: "# blocks" })}`}</span>
              <span aria-hidden>·</span>
              <span className="min-w-0 truncate">{part.first || "—"}</span>
            </>
          )}
        </button>
      )}
    </article>
  )
})
