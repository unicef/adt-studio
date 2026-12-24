import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from "react"
import { useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { AlignLeft, ArrowDownToLine, ArrowUpToLine, ChevronRight, GripVertical, Hash, Heading, Image as ImageIcon, List, Quote, Scissors, SquareDashed, Table } from "lucide-react"
import { cn } from "@/lib/utils"
import { FOCUS_RING_CLASSES } from "@/components/ui/segmented-control"
import { TREE_DRAG_TYPE } from "@/components/section-tree-editor/SectionTreeEditor"
import { PartMoreMenu } from "./PartDecision"
import { extractedImageUrl } from "../../../extract/useExtractImages"
import type { BlockKind, PartBlock } from "../partModel"
import { usePartWords } from "../partWords"
import type { Part } from "../usePartsPage"

const ICON: Record<BlockKind, typeof AlignLeft> = {
  text: AlignLeft,
  heading: Heading,
  verse: Quote,
  list: List,
  table: Table,
  box: SquareDashed,
  picture: ImageIcon,
  "picture-text": ImageIcon,
  "page-number": Hash,
}

const FOCUS_VISIBLE = ":focus-visible" // eslint-disable-line lingui/no-unlocalized-strings -- CSS selector

type Row = { type: "block"; block: PartBlock } | { type: "fold"; blocks: PartBlock[] }

/** Moving a block to another part of the page: dragged there, or from the menu of its row. */
export interface BlockMove {
  partCount: number
  onMove: (nodeId: string, toPart: number) => void
  onDrag: (nodeId: string | null) => void
}

/** Consecutive plain text blocks fold into one row when the column is short (design §4, 1024). */
function rowsOf(blocks: PartBlock[], fold: boolean, keep: number | null): Row[] {
  if (!fold) return blocks.map((block) => ({ type: "block", block }))
  const rows: Row[] = []
  let run: PartBlock[] = []
  const flush = () => {
    if (run.length >= 3) rows.push({ type: "fold", blocks: run })
    else run.forEach((block) => rows.push({ type: "block", block }))
    run = []
  }
  for (const block of blocks) {
    // The suggested seam's neighbours stay visible.
    const plain = block.kind === "text" && block.pictures.length === 0 && block.index !== keep && block.index !== (keep ?? -9) - 1
    if (plain) run.push(block)
    else {
      flush()
      rows.push({ type: "block", block })
    }
  }
  flush()
  return rows
}

/**
 * A part's blocks, one row each (design §4): icon, block word, first line, "n lines", a thumbnail for pictures.
 * Between two rows the split seam: pointing at it shows "Split here", a click splits before that block. The likely
 * seam (`suggest`) is shown without pointing, in words. The seams are one tab stop (the suggested or keyed one); ↑ ↓
 * move between them, Enter splits (SF13, SF14).
 */
export function BlockList({
  label,
  part,
  suggest = null,
  focusSeam = null,
  lines = 1,
  fold = false,
  lock,
  onSplit,
  onHoverBlock,
  suggestLabel,
  onSeamFocus,
  move = null,
  className,
}: {
  label: string
  part: Part
  /** The seam to show without hover (a to-check page): split before this block. */
  suggest?: number | null
  /** The seam the keys are on (S, ↑ ↓). */
  focusSeam?: number | null
  /** Lines of each block's text: its first line (1, 2) or all of it ("all", 2560+ where the column has the room). */
  lines?: 1 | 2 | "all"
  fold?: boolean
  lock: string | null
  onSplit: (beforeIndex: number) => void
  onHoverBlock?: (block: PartBlock | null) => void
  /** The suggested seam's words when it does the whole fix ("Split here: put the title page in the book"). */
  suggestLabel?: string | null
  /** A seam took the keyboard focus (or it left the list: null), so the keys follow it. */
  onSeamFocus?: (before: number | null) => void
  move?: BlockMove | null
  className?: string
}) {
  const { t } = useLingui()
  const words = usePartWords()
  const [openFold, setOpenFold] = useState(false)
  const list = useRef<HTMLOListElement>(null)
  const rows = rowsOf(part.blocks, fold && !openFold, focusSeam ?? suggest)
  const suggestWords = (() => {
    if (suggest == null) return null
    if (suggestLabel) return suggestLabel
    const next = part.blocks[suggest]
    return next && next.pictures.length > 0 ? t`Split here: the picture becomes its own part` : t`Split here: the text after becomes its own part`
  })()
  // One tab stop for all the seams: the keyed one, else the suggested one, else the first.
  const tabStop = focusSeam ?? suggest ?? 1
  // The keys put a seam on (S, ↑ ↓): the focus follows it, so Enter splits there and a screen reader says where.
  useEffect(() => {
    if (focusSeam == null) return
    const button = list.current?.querySelector<HTMLButtonElement>(`[data-split-seam="${focusSeam}"]`)
    if (button && document.activeElement !== button) button.focus()
  }, [focusSeam])
  const moveSeam = (event: KeyboardEvent<HTMLOListElement>) => {
    if (event.defaultPrevented || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return
    const seams = [...(list.current?.querySelectorAll<HTMLButtonElement>("[data-split-seam]") ?? [])]
    const at = seams.indexOf(document.activeElement as HTMLButtonElement)
    if (at < 0) return
    event.preventDefault()
    seams[event.key === "ArrowDown" ? Math.min(seams.length - 1, at + 1) : Math.max(0, at - 1)]?.focus()
  }
  // Only a keyboard focus turns a seam on: a pointer press must not grow the row under the pointer before the click.
  const seamFocus = (before: number) => (event: React.FocusEvent<HTMLButtonElement>) => {
    if (event.currentTarget.matches(FOCUS_VISIBLE)) onSeamFocus?.(before)
  }

  const seam = (before: number) => {
    if (before <= 0 || before >= part.blocks.length) return null
    const suggested = before === suggest
    const focused = before === focusSeam
    const shown = suggested || focused
    // One element whether it shows or hides, so the keyboard focus stays on it when the keys turn it on.
    return (
      <span className={cn("relative block shrink-0", shown ? "h-6" : "h-0")}>
        <button
          type="button"
          onClick={() => onSplit(before)}
          onFocus={seamFocus(before)}
          disabled={!!lock}
          title={lock ?? (shown ? undefined : t`Split before this block`)}
          aria-label={shown ? undefined : t`Split here, before block ${before + 1}`}
          tabIndex={before === tabStop ? 0 : -1}
          data-split-seam={before}
          data-suggested={suggested || undefined}
          className={cn(
            "group/seam absolute flex items-center disabled:opacity-55",
            FOCUS_RING_CLASSES,
            shown
              ? "inset-0 gap-2 rounded-md px-1 text-[12px] font-semibold text-[var(--chrome-hex)] transition-colors duration-150 hover:bg-[color-mix(in_srgb,var(--chrome-hex)_8%,transparent)]"
              : "inset-x-0 -top-[5px] z-10 h-[10px] gap-1.5 px-1 opacity-0 transition-opacity duration-150 hover:opacity-100 focus-visible:opacity-100 disabled:pointer-events-none",
            focused && "bg-[color-mix(in_srgb,var(--chrome-hex)_8%,transparent)]",
          )}
        >
          {shown ? (
            <>
              <span aria-hidden className="h-0 w-4 border-t-[1.5px] border-dashed border-current" />
              <Scissors className="size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 truncate">{suggested && suggestWords ? suggestWords : t`Split here`}</span>
              <span aria-hidden className="h-0 min-w-4 flex-1 border-t-[1.5px] border-dashed border-current" />
            </>
          ) : (
            <>
              <span aria-hidden className="h-0 flex-1 border-t-[1.5px] border-dashed border-[var(--chrome-hex)]" />
              <span className="flex h-5 items-center gap-1 rounded-full bg-[var(--chrome-hex)] px-2 text-[11px] font-semibold text-white shadow-sm">
                <Scissors className="size-3" aria-hidden />
                {t`Split here`}
              </span>
              <span aria-hidden className="h-0 flex-1 border-t-[1.5px] border-dashed border-[var(--chrome-hex)]" />
            </>
          )}
        </button>
      </span>
    )
  }

  const moveItems = (nodeId: string) => [
    ...(move && part.index > 0 ? [{ label: t`Move to part before`, icon: <ArrowUpToLine className="size-3.5" aria-hidden />, onClick: () => move.onMove(nodeId, part.index - 1) }] : []),
    ...(move && part.index < move.partCount - 1 ? [{ label: t`Move to part after`, icon: <ArrowDownToLine className="size-3.5" aria-hidden />, onClick: () => move.onMove(nodeId, part.index + 1) }] : []),
  ]

  return (
    <ol
      ref={list}
      className={cn("flex flex-col", className)}
      aria-label={t`Blocks of part ${part.index + 1}`}
      onMouseLeave={() => onHoverBlock?.(null)}
      onKeyDown={moveSeam}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onSeamFocus?.(null)
      }}
    >
      {rows.map((row) => {
        if (row.type === "fold") {
          const first = row.blocks[0]
          return (
            <Fragment key={`fold-${first.index}`}>
              {seam(first.index)}
              <li>
                <button type="button" onClick={() => setOpenFold(true)} className={cn("flex h-[26px] w-full items-center gap-2 rounded-md px-1 text-left text-[12px] transition-colors duration-150 hover:bg-muted", FOCUS_RING_CLASSES)}>
                  <AlignLeft className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1 truncate font-medium">{t`${plural(row.blocks.length, { one: "# block of text", other: "# blocks of text" })}`}</span>
                  <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{words.linesShort(row.blocks.reduce((sum, block) => sum + block.lines, 0))}</span>
                  <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                </button>
              </li>
            </Fragment>
          )
        }
        const block = row.block
        const Icon = ICON[block.kind]
        return (
          <Fragment key={block.nodeId}>
            {seam(block.index)}
            <li
              className={cn("group/row flex gap-2 rounded-md px-1 text-[12px] transition-colors duration-150 hover:bg-muted/60", lines === "all" ? "items-start py-1 [&>svg]:mt-0.5" : "items-center", lines === 2 ? "min-h-[40px] py-1" : lines === 1 && "h-[26px]", block.isPruned && "opacity-55", move && "cursor-grab active:cursor-grabbing")}
              onMouseEnter={() => onHoverBlock?.(block)}
              data-block={block.index}
              draggable={!!move}
              title={move ? t`Drag to another part` : undefined}
              onDragStart={(event) => {
                if (!move) return
                event.dataTransfer.effectAllowed = "move"
                event.dataTransfer.setData(TREE_DRAG_TYPE, block.nodeId)
                // A re-render during dragstart can replace the row and end the drag (as in develop's tree).
                setTimeout(() => move.onDrag(block.nodeId), 0)
              }}
              onDragEnd={() => setTimeout(() => move?.onDrag(null), 0)}
            >
              {move && <GripVertical className="hidden size-3.5 shrink-0 text-muted-foreground group-hover/row:block" aria-hidden />}
              <Icon className={cn("size-3.5 shrink-0 text-muted-foreground", move && "group-hover/row:hidden")} aria-hidden />
              <span className="w-[84px] shrink-0 truncate text-[11.5px] text-muted-foreground max-[1179px]:w-[74px]">{words.block(block.kind)}</span>
              <span className={cn("min-w-0 flex-1", lines === "all" ? "leading-4" : lines === 2 ? "line-clamp-2 leading-4" : "truncate")}>{(lines === "all" ? block.text : block.first) || "—"}</span>
              {block.lines > 0 && <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{words.linesShort(block.lines)}</span>}
              {block.pictures[0] && (
                <span className="grid h-[30px] w-[22px] shrink-0 place-items-center overflow-hidden rounded-[4px] border bg-muted">
                  <img src={extractedImageUrl(label, block.pictures[0])} alt="" loading="lazy" className="max-h-full max-w-full object-contain" />
                </span>
              )}
              {move && (
                <span className="flex shrink-0 opacity-0 transition-opacity duration-150 group-hover/row:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100" data-block-menu="">
                  <PartMoreMenu label={t`Move block ${block.index + 1}`} items={moveItems(block.nodeId)} size="sm" width="w-56" />
                </span>
              )}
            </li>
          </Fragment>
        )
      })}
    </ol>
  )
}
