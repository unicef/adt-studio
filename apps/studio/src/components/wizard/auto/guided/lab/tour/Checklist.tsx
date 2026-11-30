/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */
import { useEffect, useId, useRef, useState } from "react"
import { Check, ChevronDown, ListChecks } from "lucide-react"
import { cn } from "@/lib/utils"
import { Assistant } from "../../shared/Assistant"
import type { TipsProps } from "../LabContext"
import { useRect } from "./anchor"
import { Highlight, Layer } from "./TipPop"
import { forget, markSeen, TIP_KEYS, TIPS, useSeen, type TipKey } from "./tips"

type Item = { title: string; tips: TipKey[] }

const ITEMS: Item[] = [
  { title: "Add your PDF", tips: ["upload"] },
  { title: "Answer a few questions", tips: ["check", "other"] },
  { title: "Set up the book", tips: [] },
  { title: "Open it in the editor", tips: ["setup"] },
]

/** Which item the flow is on (0–3), and which are done. */
function progress({ step, hasFile, run }: TipsProps): number {
  if (run?.status === "done") return 3
  if (run) return 2
  if (step === "check" || (hasFile && step !== "upload")) return 1
  return hasFile ? 1 : 0
}

/** "Show me": rings an item for a moment. */
function Flash({ target, onEnd }: { target: string; onEnd: () => void }) {
  const box = useRect(target)
  useEffect(() => {
    const t = window.setTimeout(onEnd, 2200)
    return () => window.clearTimeout(t)
  }, [target])
  return <Highlight box={box} pulse />
}

/**
 * D · Checklist: a small "first book" card in the right margin, beside the page and never over
 * it. The four things to do, ticked as the flow moves on; the one at hand is open with its tips
 * (each with Show me, which rings its item). Collapses to a pill; "Hide tips" puts it away for
 * good (the Tips button brings it back).
 */
export function Checklist(props: TipsProps) {
  const seen = useSeen()
  const id = useId()
  const at = progress(props)
  const hidden = TIP_KEYS.every((k) => seen.has(k))
  // Open where the margin has room for it (1440 wide); a narrower window starts with it folded.
  const [open, setOpen] = useState(() => window.innerWidth >= 1360)
  const [flash, setFlash] = useState<string | null>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const other = useRect("[data-tour='other-options']") !== null
  // A step whose tips are on screen counts as seen once the flow has moved past it.
  useEffect(() => {
    const passed = ITEMS.slice(0, at).flatMap((i) => i.tips)
    const unseen = passed.filter((k) => !seen.has(k))
    if (unseen.length) markSeen(...unseen)
  }, [at])
  if (hidden)
    return (
      <Layer>
        <button type="button" onClick={() => forget()} className="fixed right-4 top-[112px] z-[30] inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--lc-bubble)] px-3 text-[13px] font-medium shadow-[0_6px_18px_-8px_rgba(15,23,42,0.4)] ring-1 ring-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
          <ListChecks className="size-4 text-[var(--lc-accent-text)]" />
          Tips
        </button>
      </Layer>
    )
  const item = ITEMS[at]!
  const tips = item.tips.filter((k) => k !== "other" || other).flatMap((k) => TIPS[k])
  return (
    <Layer>
      {flash && <Flash target={flash} onEnd={() => setFlash(null)} />}
      <aside
        aria-label="First book tips"
        className="fixed right-4 top-[112px] z-[30] flex max-h-[calc(100vh-232px)] w-[clamp(168px,calc((100vw-880px)/2-32px),264px)] flex-col overflow-hidden rounded-[18px] bg-[var(--lc-bubble)] shadow-[0_18px_44px_-20px_rgba(15,23,42,0.45)] ring-1 ring-black/5"
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) {
            e.stopPropagation()
            setOpen(false)
            toggle.current?.focus()
          }
        }}
      >
        <button ref={toggle} type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={id} className="flex w-full items-center gap-2 px-3.5 py-3 text-left transition-colors hover:bg-[var(--lc-stage)]/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
          <Assistant size={26} />
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-semibold leading-tight">Your first book</span>
            <span className="block text-[12px] tabular-nums text-muted-foreground">
              {at} of {ITEMS.length} done
            </span>
          </span>
          <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-200", open && "rotate-180")} />
        </button>
        <div aria-hidden className="mx-3.5 h-1 overflow-hidden rounded-full bg-border">
          <div className="h-full rounded-full bg-[var(--lc-accent)] transition-[width] duration-500" style={{ width: `${(at / ITEMS.length) * 100}%` }} />
        </div>
        <div id={id} hidden={!open} className="min-h-0 overflow-y-auto px-2 pb-2 pt-2">
          <ol className="flex flex-col">
            {ITEMS.map((it, i) => {
              const done = i < at
              const current = i === at
              return (
                <li key={it.title} aria-current={current ? "step" : undefined} className={cn("rounded-[12px] px-1.5 py-1.5", current && "bg-[var(--lc-accent-soft)]/70")}>
                  <span className="flex items-center gap-2">
                    <span className={cn("grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold", done ? "bg-emerald-500 text-white" : current ? "bg-[var(--lc-accent)] text-white" : "ring-1 ring-border text-muted-foreground")}>
                      {done ? <Check className="size-3 stroke-[3]" /> : i + 1}
                    </span>
                    <span className={cn("text-[13.5px] leading-tight", done && "text-muted-foreground line-through decoration-border", current && "font-semibold")}>{it.title}</span>
                    {done && <span className="sr-only">(done)</span>}
                  </span>
                  {current && tips.length > 0 && (
                    <ul className="mt-1.5 flex flex-col gap-2 pl-7">
                      {tips.map((t) => (
                        <li key={t.target} className="text-[13px] leading-snug">
                          <strong className="font-semibold">{t.title}</strong> <span className="text-foreground/75">{t.text}</span>{" "}
                          <button type="button" onClick={() => setFlash(t.target)} className="font-semibold text-[var(--lc-accent-text)] underline decoration-brand-300 underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand-500">
                            Show me
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              )
            })}
          </ol>
          <button type="button" onClick={() => markSeen(...TIP_KEYS)} className="ml-1.5 mt-1 inline-flex min-h-8 items-center text-[12.5px] text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand-500">
            Hide tips
          </button>
        </div>
      </aside>
    </Layer>
  )
}
