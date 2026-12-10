import { useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { BookOpen } from "lucide-react"
import { cn } from "@/lib/utils"
import type { ToyAmount } from "../Toy"
import { GrabDot } from "../Toy"
import { splitTerms } from "../stages/readerShowcase"
import { Paper, paperBox } from "./Paper"

/**
 * Glossary's toy, "tap a word": the page's real text with its hard words underlined (the user's own, or a
 * local guess before the run). Tapping one lifts it and opens the reader's meaning card — blank, since the
 * AI writes the meaning. Tap it again, tap elsewhere or press Escape to close.
 */
export function TapWords({ width, height, toy, text, terms, src }: { width: number; height: number; toy: ToyAmount; text: string; terms: readonly string[]; src?: string }) {
  const { t } = useLingui()
  const [open, setOpen] = useState<number | null>(null)
  const box = paperBox(width, height, !!src)
  const parts = splitTerms(text, terms)
  const close = () => {
    toy.animateTo(0, 200)
    setOpen(null)
  }
  let termIndex = -1
  return (
    <div
      className="absolute inset-0"
      onPointerDown={(event) => {
        if (open !== null && !(event.target as HTMLElement).closest("[data-term]")) close()
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open !== null) close()
      }}
    >
      <Paper box={box} src={src}>
        <p dir="auto" className="text-[1.3em] leading-[1.7]">
          {parts.map((part, index) => {
            if (index % 2 === 0) return <span key={index}>{part}</span>
            termIndex += 1
            const mine = termIndex
            const isOpen = open === mine
            const lift = isOpen ? toy.amount : 0
            return (
              <span key={index} className="relative inline-block" data-term="">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-label={t`${part}: show what it means`}
                  className={cn(
                    "relative rounded-[0.25em] px-[0.1em] underline decoration-[color:var(--nr-hex)] decoration-dotted decoration-[0.12em] underline-offset-[0.22em] outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--nr-hex)]",
                    isOpen && "bg-[color:var(--nr-hex)] text-white no-underline shadow-[0_6px_14px_-6px_rgba(15,23,42,0.5)]",
                  )}
                  style={{ transform: `translateY(${-3 * lift}px) scale(${1 + 0.06 * lift})` }}
                  onClick={() => {
                    if (isOpen) return close()
                    setOpen(mine)
                    toy.put(0)
                    toy.animateTo(1, 200)
                  }}
                >
                  {part}
                </button>
                {mine === 0 && open === null && <GrabDot verb={<Trans>Tap a word</Trans>} showVerb={false} pulse={!toy.reached} className="absolute -right-[14px] -top-[12px] scale-[0.7]" />}
                {isOpen && (
                  <span
                    role="dialog"
                    aria-label={t`Meaning of ${part}`}
                    className="absolute left-0 top-[calc(100%+10px)] z-10 block w-[17em] rounded-[0.7em] bg-white p-[0.9em] text-left text-[0.72em] leading-[1.45] shadow-[0_16px_36px_-14px_rgba(15,23,42,0.45)] ring-1 ring-zinc-200"
                    style={{ opacity: toy.amount, transform: `translateY(${(1 - toy.amount) * 6}px)` }}
                  >
                    <span className="flex items-center gap-[0.45em] font-semibold text-[color:var(--nr-hex)]">
                      <BookOpen aria-hidden className="size-[1.05em]" strokeWidth={2.2} />
                      {part}
                    </span>
                    <span aria-hidden className="mt-[0.7em] block h-[0.55em] w-[92%] rounded-full bg-zinc-200" />
                    <span aria-hidden className="mt-[0.45em] block h-[0.55em] w-[64%] rounded-full bg-zinc-200" />
                    <span className="mt-[0.8em] block text-zinc-500">
                      <Trans>The AI writes the meaning when you run.</Trans>
                    </span>
                  </span>
                )}
              </span>
            )
          })}
        </p>
      </Paper>
    </div>
  )
}
