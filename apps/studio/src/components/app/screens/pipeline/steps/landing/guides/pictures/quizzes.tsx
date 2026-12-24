import { BookPage, Dots, Placed } from "./parts"

function Quiz({ x, y, turn, scale, shown }: { x: number; y: number; turn?: number; scale?: number; shown?: boolean }) {
  return (
    <Placed x={x} y={y} turn={turn} scale={scale} shown={shown} w={40} h={40} className="grid place-items-center rounded-xl bg-[#fdb022] text-[22px] font-bold text-[#3a2600] shadow-[var(--lit),var(--drop)]">
      ?
    </Placed>
  )
}

const EVENLY = [39, 93, 147].flatMap((x) => [{ x, y: 22 }, { x, y: 100 }]).sort((a, b) => a.y - b.y || a.x - b.x)
const PICKED = [33, 92, 151, 210].map((x) => ({ x, y: 20 })).concat([62, 182].map((x) => ({ x, y: 102 })))

/** Quizzes after every few pages, or one quiz about picked pages put where the person wants it. */
export function PlacePicture({ picked }: { picked: boolean }) {
  return (
    <>
      {(picked ? PICKED : EVENLY).map((place, index) => (
        <BookPage key={index} small n={index + 1} {...place} state={picked && (index === 1 || index === 3) ? "picked" : "plain"} />
      ))}
      <Placed x={122} y={112} w={42} h={42} shown={picked} className="rounded-xl border-2 border-dashed border-(--on)" />
      <Quiz x={211} y={34} scale={picked ? 0.7 : 1} shown={!picked} />
      <Quiz x={picked ? 132 : 211} y={picked ? 104 : 112} turn={picked ? 5 : 0} />
      <Placed x={picked ? 160 : 200} y={picked ? 130 : 150} shown={picked} style={{ filter: "drop-shadow(0 3px 3px #2a2f4f59)" }}>
        <svg width="26" height="30" viewBox="0 0 26 30" className="block">
          <path d="M4 3 22 17 13.500 18.500 18.500 27 14 29 9.500 20.500 4 26Z" fill="#1b1d27" stroke="#fff" strokeWidth="2.5" strokeLinejoin="round" />
        </svg>
      </Placed>
    </>
  )
}

type Cell = number | "quiz" | "gap"

/** Rows of pages with a quiz after each group. A book that ends before the next group gets one row. */
export function oftenRows(every: number, pages: number): Cell[][] {
  const upTo = (from: number, to: number): Cell[] => (to - from < 3 ? Array.from({ length: to - from + 1 }, (_, index) => from + index) : [from, from + 1, "gap", to])
  if (every >= pages) return [[...upTo(1, pages), "quiz"]]
  if (every === 1) return [[1, "quiz", 2, "quiz"], pages > 3 ? [3, "quiz", 4, "quiz"] : pages === 3 ? [3, "quiz"] : []].filter((row) => row.length > 0) as Cell[][]
  return [[...upTo(1, every), "quiz"], [...upTo(every + 1, Math.min(pages, every * 2)), "quiz"]]
}

export function OftenPicture({ every, pages }: { every: number; pages: number }) {
  const rows = oftenRows(every, pages)
  return rows.map((cells, line) => {
    const width = cells.reduce<number>((sum, cell) => sum + (cell === "gap" ? 34 : 52), 0) - 6
    const top = rows.length === 1 ? 58 : line ? 100 : 22
    let x = 145 - width / 2
    return cells.map((cell, index) => {
      const at = x
      x += cell === "gap" ? 34 : 52
      const key = `${line}-${index}`
      if (cell === "quiz") return <Quiz key={key} x={at} y={top + 12} />
      if (cell === "gap") return <Dots key={key} x={at - 9} y={top + 31} />
      return <BookPage key={key} small n={cell} x={at} y={top} />
    })
  })
}
