import { useMemo, useRef } from "react"
import { PinLayer } from "@/components/pipeline/stages/storyboard/components/feedback/PinLayer"
import { isPlacedPin, usePageComments, type PagePin, type PlacedPagePin } from "./PageComments"

/** The readers' pins on one section of the page, while the Comments tab is open. */
export function SectionPins({ sectionIndex }: { sectionIndex: number }) {
  const comments = usePageComments()
  const pins = comments?.on ? comments.pins : undefined
  const placed = useMemo(() => (pins ?? []).filter((pin): pin is PlacedPagePin => pin.sectionIndex === sectionIndex && isPlacedPin(pin)), [pins, sectionIndex])
  if (!comments || placed.length === 0) return null
  return <Pins placed={placed} selected={comments.selected} onSelect={comments.select} />
}

function Pins({ placed, selected, onSelect }: { placed: PlacedPagePin[]; selected: PagePin | null; onSelect: (id: string | null) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const layer = useMemo(
    () => ({ placed, selected: placed.find((pin) => pin.thread.root.id === selected?.thread.root.id) ?? null, select: onSelect }),
    [placed, selected, onSelect],
  )
  // The pins are placed in screen pixels and keep their size: a device frame shrinks the page, this undoes it for them.
  const scale = placed[0].scale || 1
  return (
    <div
      ref={ref}
      data-page-pins=""
      className="pointer-events-none absolute top-0 left-0 z-20"
      style={{ width: `${scale * 100}%`, height: `${scale * 100}%`, transform: scale === 1 ? undefined : `scale(${1 / scale})`, transformOrigin: "0 0" }}
    >
      <PinLayer comments={layer} containerRef={ref} look="panel" />
    </div>
  )
}
