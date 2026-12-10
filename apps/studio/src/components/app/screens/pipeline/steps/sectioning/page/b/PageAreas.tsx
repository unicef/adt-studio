import { useLingui } from "@lingui/react/macro"
import { Merge, Scissors } from "lucide-react"
import { cn } from "@/lib/utils"
import type { PageRect } from "@/components/app/screens/pipeline/steps/shared/page-inspector/pageRect"
import type { PartArea } from "../parts/areas"
import type { Part, PartsPage } from "../usePartsPage"
import { partColour } from "../types"

// eslint-disable-next-line lingui/no-unlocalized-strings -- a CSS value
const HATCH = "repeating-linear-gradient(135deg, rgba(113,113,122,0.16) 0 6px, transparent 6px 12px)"

/**
 * Where to draw the likely split (design §5 "Split line", gap 1): only text on fixed-layout pages has a position, so
 * the line is drawn at the known edge of the picture next to the seam — its left edge when it starts right of the
 * page's side, else its top. No line when the picture's edge does not leave a gap.
 */
export function splitLineOf(part: Part, area: PartArea): { vertical: boolean; at: number; from: number; to: number } | null {
  if (part.seam == null) return null
  const after = area.blocks.find((block) => block.index === part.seam && block.picture)
  const before = area.blocks.find((block) => block.index === (part.seam ?? 0) - 1 && block.picture)
  const rect: PageRect | undefined = after?.rect ?? before?.rect
  if (!rect) return null
  const box = area.rect
  if (after) {
    if (rect.left - box.left > 8) return { vertical: true, at: rect.left - 1, from: box.top, to: box.top + box.height }
    if (rect.top - box.top > 8) return { vertical: false, at: rect.top - 1, from: box.left, to: box.left + box.width }
    return null
  }
  const right = rect.left + rect.width
  const bottom = rect.top + rect.height
  if (box.left + box.width - right > 8) return { vertical: true, at: right + 1, from: box.top, to: box.top + box.height }
  if (box.top + box.height - bottom > 8) return { vertical: false, at: bottom + 1, from: box.left, to: box.left + box.width }
  return null
}

/** The pill between two parts that both have a place: half way between them. */
function joinSpot(a: PageRect, b: PageRect) {
  const below = b.top >= a.top + a.height - 2
  if (below) return { left: (Math.max(a.left, b.left) + Math.min(a.left + a.width, b.left + b.width)) / 2, top: (a.top + a.height + b.top) / 2 }
  return { left: (a.left + a.width + b.left) / 2, top: (Math.max(a.top, b.top) + Math.min(a.top + a.height, b.top + b.height)) / 2 }
}

/**
 * The parts drawn on the page (design §5): one coloured area per part with a known place (number colour, 10 % tint;
 * left out = grey, dashed, hatched), thin outlines for its positioned blocks, the label bar in its corner, the
 * likely split line with "Split here", and a "Join" pill between two placed parts.
 */
export function PageAreas({
  parts,
  areas,
  data,
  active,
  showSplit,
  onHover,
  onFocus,
  onSplit,
  label,
}: {
  parts: readonly Part[]
  areas: ReadonlyMap<number, PartArea>
  data: PartsPage
  active: number | null
  /** The parts whose split line is shown (to-check page, or the keys are on it). */
  showSplit: (index: number) => boolean
  onHover: (index: number | null) => void
  onFocus: (index: number) => void
  onSplit: (index: number, before: number) => void
  label: (part: Part, area: PartArea) => React.ReactNode
}) {
  const { t } = useLingui()
  return (
    <span className="pointer-events-none absolute inset-0 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150 motion-safe:ease-out" data-part-areas="">
      {parts.map((part) => {
        const area = areas.get(part.index)
        if (!area) return null
        const out = part.section.isPruned
        const colour = partColour(part.index)
        const on = active === part.index
        const rect = area.rect
        const line = splitLineOf(part, area)
        const lineShown = line && (showSplit(part.index) || on)
        return (
          <span key={part.section.sectionId} className="contents">
            <span
              data-part-area={part.index}
              onMouseEnter={() => onHover(part.index)}
              onMouseLeave={() => onHover(null)}
              onClick={() => onFocus(part.index)}
              className={cn(
                "pointer-events-auto absolute cursor-pointer rounded-[4px] border-[2.5px] transition-[box-shadow] duration-150 ease-out motion-reduce:transition-none",
                out ? "border-dashed border-zinc-500/90" : "border-solid",
                on && "shadow-[0_0_0_4px_rgba(15,23,42,0.12)] dark:shadow-[0_0_0_4px_rgba(255,255,255,0.14)]",
              )}
              style={{
                left: `${rect.left}%`,
                top: `${rect.top}%`,
                width: `${rect.width}%`,
                height: `${rect.height}%`,
                borderColor: out ? undefined : colour,
                background: out ? HATCH : `color-mix(in srgb, ${colour} 10%, transparent)`,
              }}
            >
              {area.blocks.map((block) => (
                <span
                  key={block.nodeId}
                  aria-hidden
                  className="pointer-events-none absolute rounded-[2px] border"
                  style={{
                    left: `${((block.rect.left - rect.left) / rect.width) * 100}%`,
                    top: `${((block.rect.top - rect.top) / rect.height) * 100}%`,
                    width: `${(block.rect.width / rect.width) * 100}%`,
                    height: `${(block.rect.height / rect.height) * 100}%`,
                    borderColor: out ? "rgba(113,113,122,0.6)" : `color-mix(in srgb, ${colour} 55%, transparent)`,
                  }}
                />
              ))}
              <span className="absolute top-1.5 left-1.5 z-10 flex max-w-[calc(100%-12px)]">{label(part, area)}</span>
            </span>
            {lineShown && line && part.seam != null && (
              <button
                type="button"
                onClick={() => onSplit(part.index, part.seam ?? 1)}
                disabled={!!data.lock}
                title={data.lock ?? t`Split part ${part.index + 1} here`}
                data-split-line={part.index}
                className="group/line pointer-events-auto absolute z-20 grid place-items-center outline-none disabled:pointer-events-none"
                style={
                  line.vertical
                    ? { left: `calc(${line.at}% - 10px)`, top: `${line.from}%`, width: 20, height: `${line.to - line.from}%` }
                    : { top: `calc(${line.at}% - 10px)`, left: `${line.from}%`, height: 20, width: `${line.to - line.from}%` }
                }
              >
                <span aria-hidden className={cn("absolute border-dashed border-[var(--chrome-hex)]", line.vertical ? "inset-y-0 left-1/2 border-l-2" : "inset-x-0 top-1/2 border-t-2")} />
                <span className="relative flex h-6 items-center gap-1 rounded-full bg-[var(--chrome-hex)] px-2.5 text-[11.5px] font-semibold whitespace-nowrap text-white shadow-md transition-transform duration-150 ease-out group-focus-visible/line:ring-2 group-focus-visible/line:ring-[color:var(--ring)] group-focus-visible/line:ring-offset-2 group-focus-visible/line:ring-offset-background group-hover/line:scale-[1.04] group-active/line:scale-[0.97] motion-reduce:transition-none">
                  <Scissors className="size-3.5" aria-hidden />
                  {t`Split here`}
                </span>
              </button>
            )}
          </span>
        )
      })}
      {parts.slice(1).map((part) => {
        const a = areas.get(part.index - 1)
        const b = areas.get(part.index)
        if (!a || !b || a.source === "page") return null
        const spot = joinSpot(a.rect, b.rect)
        return (
          <button
            key={`join-${part.section.sectionId}`}
            type="button"
            onClick={() => data.actions.join(part.index, "prev")}
            disabled={!!data.lock}
            title={data.lock ?? t`Join parts ${part.index} and ${part.index + 1}`}
            data-join-pill={part.index}
            className="pointer-events-auto absolute z-20 flex h-6 -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-full border bg-card px-2 outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-background text-[11px] font-semibold shadow-md transition-[scale] duration-150 ease-out hover:text-[var(--chrome-hex)] active:scale-[0.97] disabled:opacity-55 motion-reduce:transition-none"
            style={{ left: `${spot.left}%`, top: `${spot.top}%` }}
          >
            <Merge className="size-3 rotate-90" aria-hidden />
            {t`Join`}
          </button>
        )
      })}
    </span>
  )
}
