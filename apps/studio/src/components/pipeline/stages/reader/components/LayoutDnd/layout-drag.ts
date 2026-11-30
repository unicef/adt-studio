import { useEffect, useState } from "react"
import { monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter"
import type { ReaderUiLayout } from "@adt/types"

export type LayoutDragKind = "dock" | "panel"
export type LayoutZone = "top" | "bottom" | "left" | "right" | "floating"

export const LAYOUT_ZONES: Record<LayoutDragKind, LayoutZone[]> = {
  dock: ["top", "bottom", "left", "right"],
  panel: ["left", "right", "floating"],
}

const DRAG_TYPE = "reader-layout"

export interface LayoutDragData {
  type: typeof DRAG_TYPE
  kind: LayoutDragKind
  [key: string | symbol]: unknown
}

export function layoutDragData(kind: LayoutDragKind): LayoutDragData {
  return { type: DRAG_TYPE, kind }
}

export function isLayoutDrag(data: Record<string | symbol, unknown>): data is LayoutDragData {
  return data.type === DRAG_TYPE && (data.kind === "dock" || data.kind === "panel")
}

export function layoutForDrop(kind: LayoutDragKind, zone: LayoutZone): ReaderUiLayout {
  if (kind === "dock") return zone === "floating" ? {} : { dock_position: zone }
  if (zone === "left" || zone === "right") return { panel_style: "drawer", panel_side: zone }
  return { panel_style: "popover" }
}

export function currentZone(kind: LayoutDragKind, layout: Required<ReaderUiLayout>): LayoutZone {
  if (kind === "dock") return layout.dock_position
  return layout.panel_style === "drawer" ? layout.panel_side : "floating"
}

export function useLayoutDragKind(): LayoutDragKind | null {
  const [kind, setKind] = useState<LayoutDragKind | null>(null)
  useEffect(
    () =>
      monitorForElements({
        canMonitor: ({ source }) => isLayoutDrag(source.data),
        onDragStart: ({ source }) => setKind(isLayoutDrag(source.data) ? source.data.kind : null),
        onDrop: () => setKind(null),
      }),
    [],
  )
  return kind
}

export function destinationIndex(start: number, target: number, edge: "top" | "bottom"): number {
  if (start === target) return start
  if (start < target) return edge === "bottom" ? target : target - 1
  return edge === "bottom" ? target + 1 : target
}
