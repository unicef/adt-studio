import { useEffect, useRef } from "react"
import { Trans } from "@lingui/react/macro"
import { ArrowRight, Loader2 } from "lucide-react"
import { cn } from "@/lib/utils"
import type { CreateRun } from "../shared/useCreateRun"
import { Confetti } from "./parts"
import "./ending.css"

/** The bottom bar once the book is set up: where it stands, and Open the book where Set up book was (no Back: the book exists). */
export function EndBar({ run, status, onOpen, cheer, segments }: { run: CreateRun; status: { text: string; tone: "busy" | "ok" | "warn" | "idle" }; onOpen: () => void; cheer: boolean; /** As many as Check's bar had, so the bar doesn't change length when Set up book is pressed. */ segments: number }) {
  const done = run.status === "done"
  const open = useRef<HTMLButtonElement>(null)
  // Set up book was just pressed (its button is gone, or focus was in the name, now read-only):
  // this button takes focus, waits (aria-disabled, with a spinner) while saving, and Enter opens
  // the book once it is set up.
  useEffect(() => {
    open.current?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    if (!done) return
    const active = document.activeElement
    if (!active || active === document.body || !active.isConnected) open.current?.focus({ preventScroll: true })
  }, [done])
  const seg = status.tone === "busy" ? "bg-[var(--gd-step)]" : status.tone === "warn" ? "bg-amber-400" : "bg-emerald-500"
  return (
    <>
      <div aria-hidden className="h-[76px]" />
      <div className="gd-bar fixed inset-x-0 bottom-0 z-20 border-t border-border bg-[var(--lc-bg)]">
        <div className="mx-auto flex w-full max-w-[760px] items-center justify-between gap-6 px-4 py-4 sm:px-6 lg:max-w-[880px]">
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="text-[14px] font-semibold">{status.text}</span>
            <span aria-hidden className="flex gap-1">
              {Array.from({ length: segments }, (_, i) => (
                <span key={i} className={cn("h-1 w-7 rounded-full transition-colors duration-500", seg)} style={{ transitionDelay: `${i * 60}ms` }} />
              ))}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="relative">
              <Confetti on={cheer} />
              <button
                ref={open}
                type="button"
                onClick={done ? onOpen : undefined}
                aria-disabled={!done || undefined}
                className={cn(
                  "group relative z-[1] inline-flex h-12 min-w-[168px] items-center justify-center gap-2 whitespace-nowrap rounded-[14px] px-7 text-[15.5px] font-semibold transition-[background-color,transform,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-brand-500",
                  done ? "bg-[var(--lc-accent)] text-[var(--lc-accent-ink)] shadow-[0_10px_26px_-10px_rgba(43,127,255,0.7)] hover:bg-[var(--lc-accent-hover)] active:scale-[0.97]" : "cursor-default bg-[var(--lc-stage)] text-foreground/70",
                )}
              >
                {done ? (
                  <>
                    <Trans>Open the book</Trans>
                    <ArrowRight aria-hidden className="size-4 transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none" />
                  </>
                ) : (
                  <>
                    <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" />
                    {run.status === "extracting" ? <Trans>Almost done…</Trans> : <Trans>Saving your book…</Trans>}
                  </>
                )}
              </button>
            </span>
          </div>
        </div>
      </div>
    </>
  )
}
