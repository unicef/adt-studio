import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { draggable } from "@atlaskit/pragmatic-drag-and-drop/element/adapter"
import { GripHorizontal, GripVertical, Layers, MoveHorizontal, PanelLeftOpen, PanelsTopLeft } from "lucide-react"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { cn } from "@/lib/utils"
import type { ReaderUiDraft } from "../../hooks/use-reader-ui-draft"
import { READER_STEP_ACCENT } from "../../lib/accent"
import { currentZone, layoutDragData, type LayoutDragKind } from "./layout-drag"
import { shiftWithin, type MoveStart, type Offset } from "./palette-position"
import { useZoneLabels } from "./zone-labels"

function DragChip({ kind, icon, title, value }: { kind: LayoutDragKind; icon: ReactNode; title: ReactNode; value: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    const element = ref.current
    if (!element) return
    return draggable({
      element,
      getInitialData: () => layoutDragData(kind),
      onDragStart: () => setDragging(true),
      onDrop: () => setDragging(false),
    })
  }, [kind])

  return (
    <div
      ref={ref}
      className={cn(
        "flex cursor-grab items-center gap-2 rounded-md border bg-background px-2 py-1.5 text-xs shadow-sm transition-opacity hover:border-foreground/30 active:cursor-grabbing",
        dragging && "opacity-40",
      )}
    >
      <GripVertical className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <span className="text-muted-foreground">{icon}</span>
      <span className="font-medium">{title}</span>
      <span className="ml-auto text-muted-foreground">{value}</span>
    </div>
  )
}

const KEY_STEP = 16
const ARROW_KEYS: Record<string, [number, number]> = {
  ArrowLeft: [-KEY_STEP, 0],
  ArrowRight: [KEY_STEP, 0],
  ArrowUp: [0, -KEY_STEP],
  ArrowDown: [0, KEY_STEP],
}

function useMovable() {
  const ref = useRef<HTMLDivElement>(null)
  const [offset, setOffset] = useState<Offset>({ x: 0, y: 0 })
  const drag = useRef<(MoveStart & { pointerX: number; pointerY: number }) | null>(null)

  const measure = (): MoveStart | null => {
    const element = ref.current
    const container = element?.offsetParent
    if (!element || !container) return null
    return { offset, rect: element.getBoundingClientRect(), bounds: container.getBoundingClientRect() }
  }

  const handleProps = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      const start = event.button === 0 ? measure() : null
      if (!start) return
      event.currentTarget.setPointerCapture(event.pointerId)
      drag.current = { ...start, pointerX: event.clientX, pointerY: event.clientY }
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const start = drag.current
      if (start) setOffset(shiftWithin(start, event.clientX - start.pointerX, event.clientY - start.pointerY))
    },
    onPointerUp: () => {
      drag.current = null
    },
    onPointerCancel: () => {
      drag.current = null
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const step = ARROW_KEYS[event.key]
      const start = step ? measure() : null
      if (!step || !start) return
      event.preventDefault()
      setOffset(shiftWithin(start, step[0], step[1]))
    },
  }

  return { ref, style: { transform: `translate(${offset.x}px, ${offset.y}px)` }, handleProps }
}

export function LayoutPalette({ draft }: { draft: ReaderUiDraft }) {
  const { t } = useLingui()
  const zoneLabels = useZoneLabels()
  const drawer = draft.layout.panel_style === "drawer"
  const movable = useMovable()

  return (
    <div
      ref={movable.ref}
      style={movable.style}
      className="absolute left-3 top-3 z-20 flex w-64 flex-col gap-2 rounded-lg border bg-background/95 p-2.5 shadow-lg backdrop-blur"
    >
      <div
        {...movable.handleProps}
        role="button"
        tabIndex={0}
        aria-label={t`Move this panel`}
        title={t`Move this panel`}
        className="-mx-1 -mt-1 flex cursor-move touch-none select-none items-center gap-1.5 rounded px-1 pt-1 text-[11px] leading-snug text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <GripHorizontal className="h-3.5 w-3.5 shrink-0" />
        <p>
          <Trans>Drag onto the preview to move it.</Trans>
        </p>
      </div>
      <DragChip
        kind="dock"
        icon={<PanelsTopLeft className="h-3.5 w-3.5" />}
        title={<Trans>Toolbar</Trans>}
        value={zoneLabels[currentZone("dock", draft.layout)]}
      />
      <DragChip
        kind="panel"
        icon={<PanelLeftOpen className="h-3.5 w-3.5" />}
        title={<Trans>Panels</Trans>}
        value={zoneLabels[currentZone("panel", draft.layout)]}
      />
      {drawer ? (
        <SegmentedControl
          color={READER_STEP_ACCENT}
          value={draft.layout.panel_behavior}
          onValueChange={(value) => draft.setLayout("panel_behavior", value)}
          options={[
            { value: "overlay", label: t`Overlay`, icon: <Layers className="h-3.5 w-3.5" /> },
            { value: "push", label: t`Push`, icon: <MoveHorizontal className="h-3.5 w-3.5" /> },
          ]}
        />
      ) : null}
    </div>
  )
}
