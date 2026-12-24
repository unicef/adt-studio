import { EyeOff } from "lucide-react"
import { cn } from "@/lib/utils"
import type { PartArea } from "./areas"
import type { Part } from "../usePartsPage"
import { usePartWords } from "../partWords"

/**
 * The parts' outlines on the page (design §4): in the book = solid stage colour with a "2 · Chapter opener" tab,
 * left out = dashed grey with an eye-off tab. Pointing at a card lights its outline; a click on an outline picks the
 * part. Only parts whose place is known are drawn.
 */
export function Outlines({ parts, areas, active, onPick, onHover }: { parts: readonly Part[]; areas: ReadonlyMap<number, PartArea>; active: number | null; onPick: (index: number) => void; onHover: (index: number | null) => void }) {
  const words = usePartWords()
  const drawn = parts.filter((part) => areas.has(part.index))
  return (
    <span className="pointer-events-none absolute inset-0" data-part-outlines="">
      {drawn.map((part) => {
        const area = areas.get(part.index)
        if (!area) return null
        const out = part.section.isPruned
        const on = active === part.index
        const rect = area.rect
        return (
          <span
            key={part.section.sectionId}
            data-part-outline={part.index}
            onClick={() => onPick(part.index)}
            onMouseEnter={() => onHover(part.index)}
            onMouseLeave={() => onHover(null)}
            className={cn(
              "pointer-events-auto absolute cursor-pointer rounded-[3px] transition-[box-shadow,background-color,border-color] duration-150 ease-out motion-reduce:transition-none",
              out ? "border-[1.5px] border-dashed border-zinc-500/90" : "border-2 border-solid border-[var(--chrome-hex)]",
              on && (out ? "bg-zinc-500/8 shadow-[0_0_0_3px_rgba(113,113,122,0.25)]" : "bg-[color-mix(in_srgb,var(--chrome-hex)_8%,transparent)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--chrome-hex)_28%,transparent)]"),
            )}
            style={{ left: `${rect.left}%`, top: `${rect.top}%`, width: `${rect.width}%`, height: `${rect.height}%` }}
          >
            <span
              className={cn(
                "absolute top-0 left-0 flex h-[18px] max-w-[calc(100%-4px)] items-center gap-1 rounded-br-[5px] px-1.5 text-[10.5px] leading-none font-semibold whitespace-nowrap text-white shadow-sm",
                out ? "bg-zinc-600" : "bg-[color-mix(in_srgb,var(--chrome-hex)_85%,black)]",
              )}
            >
              <span className="truncate">{`${part.index + 1} · ${words.kind(part.section.sectionType)}`}</span>
              {out && <EyeOff className="size-3 shrink-0" aria-hidden />}
            </span>
          </span>
        )
      })}
    </span>
  )
}
