import { cn } from "@/lib/utils"
import { Heading, Landscape, Line, PrintedPage, Tablet, type Box } from "./parts"

type TextLine = readonly [x: number, y: number, w: number]

interface LayoutDrawing {
  /** The picture on the screen; null when the screen shows the printed page itself. */
  picture: (Box & { radius: number; sun: number }) | null
  heading: readonly [x: number, y: number, w: number]
  lines: readonly TextLine[]
  /** The white box the text sits in when it lies on the picture. */
  panel?: Box
  /** Drawn beside the printed page on a wide screen. */
  besideBook?: boolean
}

const column = (x: number, y: number, w: number, count: number, last: number): TextLine[] =>
  Array.from({ length: count }, (_, index) => [x, y + index * 10.5, index === count - 1 ? last : w] as const)

/** What the reader's screen shows, per layout id. The ids are the menu's (`LAYOUTS`). */
export const LAYOUT_DRAWINGS: Record<string, LayoutDrawing> = {
  llm: { picture: { x: 104, y: 24, w: 60, h: 60, radius: 30, sun: 14 }, heading: [10, 10, 86], lines: [...column(10, 28, 82, 6, 56), ...column(10, 96, 152, 3, 94)], besideBook: true },
  "llm-overlay": { picture: { x: 0, y: 0, w: 116, h: 160, radius: 0, sun: 20 }, panel: { x: 9, y: 98, w: 98, h: 52 }, heading: [18, 108, 54], lines: column(18, 124, 80, 2, 58) },
  one_column: { picture: { x: 10, y: 29, w: 96, h: 60, radius: 7, sun: 16 }, heading: [10, 12, 70], lines: column(10, 99, 96, 5, 62) },
  two_column: { picture: { x: 10, y: 29, w: 45, h: 44, radius: 7, sun: 11 }, heading: [10, 12, 70], lines: [...column(10, 82, 45, 7, 45), ...column(62, 29, 45, 11, 28)] },
  two_column_story: { picture: { x: 0, y: 0, w: 55, h: 160, radius: 0, sun: 13 }, heading: [64, 16, 43], lines: column(64, 34, 43, 9, 26) },
  fixed_layout: { picture: null, heading: [9, 11, 66], lines: [], besideBook: true },
}

const MOST_LINES = Math.max(...Object.values(LAYOUT_DRAWINGS).map((drawing) => drawing.lines.length))

/** The same page laid out for a reader's screen, next to the printed one where the match is the point. */
export function LayoutPicture({ layout }: { layout: string }) {
  const drawing = LAYOUT_DRAWINGS[layout]
  if (!drawing) return null
  const { picture, heading, lines, panel, besideBook = false } = drawing
  const spare = lines.at(-1) ?? [9, 140, 60]
  return (
    <>
      <Tablet
        x={besideBook ? 88 : 77}
        y={besideBook ? 20 : 2}
        w={besideBook ? 192 : 136}
        h={besideBook ? 146 : 182}
        inset="11px 10px"
        camera={{ x: 65, y: 4 }}
        screen={picture ? undefined : "var(--b)"}
      >
        <Landscape {...(picture ?? { x: 50, y: 43, w: 58, h: 58, radius: 29, sun: 13 })} shown={!!picture} />
        <div
          className={cn("absolute rounded-lg bg-white shadow-[var(--paper),0_4px_6px_-2px_#2a2f4f59]", !panel && "opacity-0")}
          style={{ left: panel?.x ?? 18, top: panel?.y ?? 110, width: panel?.w ?? 80, height: panel?.h ?? 30 }}
        />
        <Heading x={heading[0]} y={heading[1]} w={heading[2]} shown={!!picture} />
        {Array.from({ length: MOST_LINES }, (_, index) => {
          const [x, y, w] = lines[index] ?? spare
          return <Line key={index} x={x} y={y} w={w} shown={index < lines.length} />
        })}
      </Tablet>
      <PrintedPage x={136} y={28} scale={0.86} shown={!picture} />
      <PrintedPage x={-1} y={28} scale={0.72} turn={-4} shown={besideBook} />
    </>
  )
}
