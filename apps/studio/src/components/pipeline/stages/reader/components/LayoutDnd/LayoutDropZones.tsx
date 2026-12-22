import { useEffect, useRef, useState } from "react"
import { dropTargetForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter"
import { cn } from "@/lib/utils"
import type { ReaderUiDraft } from "../../hooks/use-reader-ui-draft"
import {
  currentZone,
  isLayoutDrag,
  LAYOUT_ZONES,
  layoutForDrop,
  useLayoutDragKind,
  type LayoutDragKind,
  type LayoutZone,
} from "./layout-drag"
import { useZoneLabels } from "./zone-labels"

const ZONE_PLACEMENT: Record<LayoutDragKind, Partial<Record<LayoutZone, string>>> = {
  dock: {
    top: "inset-x-24 top-0 h-20",
    bottom: "inset-x-24 bottom-0 h-20",
    left: "inset-y-0 left-0 w-24",
    right: "inset-y-0 right-0 w-24",
  },
  panel: {
    left: "inset-y-0 left-0 w-1/3",
    right: "inset-y-0 right-0 w-1/3",
    floating: "inset-y-0 left-1/3 right-1/3",
  },
}

function DropZone({ kind, zone, current, onDrop }: { kind: LayoutDragKind; zone: LayoutZone; current: boolean; onDrop: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [over, setOver] = useState(false)
  const label = useZoneLabels()[zone]

  useEffect(() => {
    const element = ref.current
    if (!element) return
    return dropTargetForElements({
      element,
      canDrop: ({ source }) => isLayoutDrag(source.data) && source.data.kind === kind,
      onDragEnter: () => setOver(true),
      onDragLeave: () => setOver(false),
      onDrop: () => {
        setOver(false)
        onDrop()
      },
    })
  }, [kind, onDrop])

  return (
    <div
      ref={ref}
      className={cn(
        "absolute m-2 flex items-center justify-center rounded-lg border-2 border-dashed text-xs font-medium transition-colors",
        over ? "border-purple-600 bg-purple-600/25 text-purple-950" : "border-purple-400/70 bg-purple-100/40 text-purple-900/80",
        current && !over && "border-solid",
        ZONE_PLACEMENT[kind][zone],
      )}
    >
      <span className="rounded bg-background/90 px-2 py-0.5 shadow-sm">{label}</span>
    </div>
  )
}

export function LayoutDropZones({ draft }: { draft: ReaderUiDraft }) {
  const kind = useLayoutDragKind()
  if (!kind) return null
  const active = currentZone(kind, draft.layout)
  return (
    <div className="absolute inset-0 z-10 bg-background/30">
      {LAYOUT_ZONES[kind].map((zone) => (
        <DropZone key={zone} kind={kind} zone={zone} current={zone === active} onDrop={() => draft.patchLayout(layoutForDrop(kind, zone))} />
      ))}
    </div>
  )
}
