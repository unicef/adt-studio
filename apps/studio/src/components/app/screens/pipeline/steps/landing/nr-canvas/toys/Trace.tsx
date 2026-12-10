import { cn } from "@/lib/utils"
import type { NrToyTrack } from "../model"
import { Paper, paperBox } from "./Paper"

/** Height of the sound line at the foot of the text column, and its bars. */
const WAVE = 28
const BARS = 48
const LIT = "bg-[color:color-mix(in_oklab,var(--nr-hex)_26%,white)]"
const READ = "bg-[color:color-mix(in_oklab,var(--nr-hex)_9%,white)]"

/** The dot rides the sound line under the text, start to end. */
export function traceTrack(width: number, height: number, picture: boolean): NrToyTrack {
  const box = paperBox(width, height, picture)
  const y = box.y + box.h - box.pad - WAVE / 2
  return { x0: box.x + box.textX, y0: y, x1: box.x + box.textX + box.textW, y1: y }
}

/** Which word the dot is on: 0..n-1, or -1 at rest. */
export const traceWord = (amount: number, n: number) => (amount <= 0.001 || n === 0 ? -1 : Math.min(n - 1, Math.floor(amount * n)))

/**
 * Read aloud's toy, "trace": drag the dot along the sound line and the page's real sentences light up word
 * by word (or sentence by sentence, as the step is set), like a finger following the text being read.
 */
export function Trace({
  width,
  height,
  amount,
  src,
  sentences,
  perWord,
}: {
  width: number
  height: number
  amount: number
  src?: string
  sentences: readonly string[]
  perWord: boolean
}) {
  const box = paperBox(width, height, !!src)
  const words = sentences.flatMap((sentence, s) => sentence.split(/\s+/).filter(Boolean).map((word) => ({ word, s })))
  const at = traceWord(amount, words.length)
  const atSentence = at >= 0 ? words[at].s : -1
  return (
    <div aria-hidden className="absolute inset-0">
      <Paper box={box} src={src}>
        <div className="flex h-full flex-col">
          <p dir="auto" className="flex min-h-0 flex-1 items-center overflow-hidden text-[1.3em] leading-[1.6]">
            <span>
              {sentences.map((sentence, s) => {
                const own = words.filter((word) => word.s === s)
                const first = words.indexOf(own[0])
                return (
                  <span key={s}>
                    {s > 0 && " "}
                    <span className={cn("rounded-[0.2em] [box-decoration-break:clone]", !perWord && s === atSentence && LIT)}>
                      {own.map(({ word }, index) => {
                        const n = first + index
                        return (
                          <span key={index}>
                            {index > 0 && " "}
                            <span className={cn("rounded-[0.2em] [box-decoration-break:clone]", perWord && n === at && LIT, perWord && n < at && READ)}>{word}</span>
                          </span>
                        )
                      })}
                    </span>
                  </span>
                )
              })}
            </span>
          </p>
          <div className="flex shrink-0 items-center justify-between" style={{ height: WAVE }}>
            {Array.from({ length: BARS }, (_, index) => {
              const word = words[Math.floor((index * words.length) / BARS)]?.word ?? ""
              const level = 0.3 + 0.5 * Math.min(1, word.length / 9) + 0.2 * Math.abs(Math.sin(index * 1.7))
              return (
                <span
                  key={index}
                  className={cn("w-[3px] rounded-full", (index + 0.5) / BARS <= amount ? "bg-[color:var(--nr-hex)]" : "bg-zinc-200")}
                  style={{ height: `${Math.round(level * 100)}%` }}
                />
              )
            })}
          </div>
        </div>
      </Paper>
    </div>
  )
}
