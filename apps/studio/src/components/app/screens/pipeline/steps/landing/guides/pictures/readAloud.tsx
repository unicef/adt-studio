import { useEffect, useRef, useState } from "react"
import { cn, prefersReducedMotion } from "@/lib/utils"
import { Placed, Tablet } from "./parts"

/** The page's words as drawn lines: [x, y, width]. */
const WORDS = [[38, 22, 44, 36], [28, 42, 24, 46], [44, 26, 40, 30], [24, 48, 30]].flatMap((widths, row) => {
  let x = 11
  return widths.map((w) => {
    const word = [x, 17 + row * 25, w] as const
    x += w + 9
    return word
  })
})
/** First and last word of each sentence. */
const SENTENCES = [[0, 5], [6, 10], [11, 14]] as const
const SOUND = [
  { d: "M4 32Q16 45 4 58", color: "#fdb022" },
  { d: "M18 19Q38 45 18 71", color: "color-mix(in srgb,var(--c) 62%,#fff)" },
  { d: "M32 7Q59 45 32 83", color: "var(--c)" },
]

/** What is lit now, and the light behind it (one per line of text). */
function lightAt(word: boolean, tick: number) {
  const [from, to] = word ? [tick % WORDS.length, tick % WORDS.length] : SENTENCES[tick % SENTENCES.length]
  let turn = from
  while (turn < to && WORDS[turn + 1][1] === WORDS[from][1]) turn++
  return { from, to, spans: turn < to ? [[from, turn], [turn + 1, to]] : [[from, to], [from, to]] }
}

/** The page being read: the light moves from sentence to sentence, or from word to word. */
export function HighlightPicture({ word }: { word: boolean }) {
  const [tick, setTick] = useState(word ? 4 : 0)
  const sound = useRef<SVGSVGElement>(null)
  useEffect(() => {
    setTick(word ? 4 : 0)
    if (prefersReducedMotion()) return
    const timer = setInterval(
      () => {
        setTick((value) => value + 1)
        sound.current?.querySelectorAll("path").forEach((path, index) =>
          path.animate?.([{ transform: "scale(1)" }, { transform: "scale(1.09)" }, { transform: "scale(1)" }], { duration: 300, delay: index * 50, easing: "ease-out" }),
        )
      },
      word ? 460 : 2000,
    )
    return () => clearInterval(timer)
  }, [word])
  const { from, to, spans } = lightAt(word, tick)
  return (
    <>
      <Tablet x={11} y={5} w={218} h={166} inset="12px 12px 12px 15px" camera={{ x: 5, y: 80 }}>
        {spans.map(([first, last], index) => (
          <i
            key={index}
            className="absolute block h-[21px] rounded-lg bg-(--b) shadow-[inset_1px_1px_1px_#ffffffa6,0_3px_4px_-2px_#2a2f4f4d] transition-[left,top,width] duration-[120ms] motion-reduce:transition-none"
            style={{ left: WORDS[first][0] - 6, top: WORDS[first][1] - 6, width: WORDS[last][0] + WORDS[last][2] - WORDS[first][0] + 12 }}
          />
        ))}
        {WORDS.map(([x, y, w], index) => {
          const lit = index >= from && index <= to
          return (
            <i
              key={index}
              className={cn("absolute block h-[9px] rounded-[4px]", lit ? "bg-(--c) shadow-(--lit)" : "bg-[linear-gradient(#a3a8b8,#b4b8c6)]")}
              style={{ left: x, top: y, width: w }}
            />
          )
        })}
      </Tablet>
      <Placed x={102} y={137} w={42} h={42} className="grid place-items-center rounded-full bg-(--c) shadow-[inset_1.5px_2px_1.5px_#ffffff80,inset_-2px_-3px_3px_#0000003d,0_2px_2px_#2a2f4f33,0_8px_9px_-4px_#2a2f4f80]">
        <svg width="18" height="20" viewBox="0 0 18 20">
          <path d="M4 3.5 14.5 10 4 16.500Z" fill="#fff" stroke="#fff" strokeWidth="4" strokeLinejoin="round" />
        </svg>
      </Placed>
      <Placed x={230} y={42} style={{ filter: "drop-shadow(0 3px 2px #2a2f4f33)" }}>
        <svg ref={sound} width="58" height="90" viewBox="0 0 58 90" className="block overflow-visible">
          {SOUND.map((arc) => (
            <path key={arc.d} d={arc.d} stroke={arc.color} fill="none" strokeWidth="8" strokeLinecap="round" className="origin-left [transform-box:view-box]" />
          ))}
        </svg>
      </Placed>
    </>
  )
}
