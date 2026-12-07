import { useEffect, useRef, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine"
import { draggable, dropTargetForElements, monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter"
import { reorder } from "@atlaskit/pragmatic-drag-and-drop/reorder"
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react"
import { resolveToolbarOrder, type ReaderToolbarItem } from "@adt/types"
import { cn } from "@/lib/utils"
import type { ReaderUiDraft } from "../hooks/use-reader-ui-draft"
import { destinationIndex } from "./LayoutDnd/layout-drag"
import { Field } from "./LayoutControls"

const DRAG_TYPE = "reader-toolbar-item"
type Edge = "top" | "bottom"

function isToolbarDrag(data: Record<string | symbol, unknown>): data is { type: typeof DRAG_TYPE; index: number } {
  return data.type === DRAG_TYPE && typeof data.index === "number"
}

function useToolbarLabels(): Record<ReaderToolbarItem, string> {
  const { t } = useLingui()
  return {
    glossary: t`Glossary`,
    audio: t`Text to speech`,
    "sign-language": t`Sign language`,
    language: t`Language`,
    settings: t`Settings`,
  }
}

function OrderRow({ index, label, count, onMove }: { index: number; label: string; count: number; onMove: (from: number, to: number) => void }) {
  const { t } = useLingui()
  const ref = useRef<HTMLLIElement>(null)
  const [edge, setEdge] = useState<Edge | null>(null)
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const edgeAt = (clientY: number): Edge => {
      const rect = element.getBoundingClientRect()
      return clientY < rect.top + rect.height / 2 ? "top" : "bottom"
    }
    return combine(
      draggable({
        element,
        getInitialData: () => ({ type: DRAG_TYPE, index }),
        onDragStart: () => setDragging(true),
        onDrop: () => setDragging(false),
      }),
      dropTargetForElements({
        element,
        canDrop: ({ source }) => isToolbarDrag(source.data),
        getData: ({ input }) => ({ index, edge: edgeAt(input.clientY) }),
        onDrag: ({ self, source }) => setEdge(isToolbarDrag(source.data) && source.data.index !== index ? (self.data.edge as Edge) : null),
        onDragLeave: () => setEdge(null),
        onDrop: () => setEdge(null),
      }),
    )
  }, [index])

  return (
    <li
      ref={ref}
      className={cn("relative flex cursor-grab items-center gap-2 rounded-md border bg-background px-2 py-1.5 text-xs active:cursor-grabbing", dragging && "opacity-40")}
    >
      {edge ? <span className={cn("absolute inset-x-1 h-0.5 rounded bg-purple-600", edge === "top" ? "-top-1" : "-bottom-1")} /> : null}
      <GripVertical className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <span className="flex-1">{label}</span>
      <button type="button" disabled={index === 0} onClick={() => onMove(index, index - 1)} aria-label={t`Move ${label} up`} className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-muted disabled:opacity-30">
        <ArrowUp className="h-3 w-3" />
      </button>
      <button type="button" disabled={index === count - 1} onClick={() => onMove(index, index + 1)} aria-label={t`Move ${label} down`} className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-muted disabled:opacity-30">
        <ArrowDown className="h-3 w-3" />
      </button>
    </li>
  )
}

export function ToolbarOrderField({ draft }: { draft: ReaderUiDraft }) {
  const { t } = useLingui()
  const labels = useToolbarLabels()
  const order = resolveToolbarOrder(draft.value.toolbar_order)
  const move = (from: number, to: number) => draft.setToolbarOrder(reorder({ list: order, startIndex: from, finishIndex: to }))

  useEffect(
    () =>
      monitorForElements({
        canMonitor: ({ source }) => isToolbarDrag(source.data),
        onDrop: ({ source, location }) => {
          const target = location.current.dropTargets[0]
          if (!target || !isToolbarDrag(source.data) || typeof target.data.index !== "number") return
          move(source.data.index, destinationIndex(source.data.index, target.data.index, target.data.edge as Edge))
        },
      }),
  )

  return (
    <Field label={t`Button order`} hint={t`Drag to change the order of the toolbar buttons. Buttons without content in this book stay hidden.`}>
      <ol className="flex flex-col gap-1.5">
        {order.map((item, index) => (
          <OrderRow key={item} index={index} label={labels[item]} count={order.length} onMove={move} />
        ))}
      </ol>
    </Field>
  )
}
