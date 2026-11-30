/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { Link } from "@tanstack/react-router"
import { AlertTriangle, ArrowRight, BookOpen, Check, FileText, GitMerge, KeyRound, Loader2, Play, Scissors, SlidersHorizontal, Users } from "lucide-react"
import { cn, prefersReducedMotion } from "@/lib/utils"
import { ErrorDetails } from "../../../errors/ErrorState"
import type { CreateRun } from "../../shared/useCreateRun"
import type { EndingProps } from "../LabContext"

/** Where the ending is: still working, set up (four ways), or not set up. */
export type EndKind = "saving" | "extracting" | "started" | "no-ai" | "split" | "warning" | "failed" | "taken"

export function endKind(run: CreateRun): EndKind {
  if (run.status === "saving") return "saving"
  if (run.status === "extracting") return "extracting"
  if (run.status === "failed") return run.failure?.kind === "taken" ? "taken" : "failed"
  if (run.warning) return "warning"
  if (run.split) return "split"
  return run.extract ? "started" : "no-ai"
}

export const busy = (k: EndKind) => k === "saving" || k === "extracting"

/** The assistant's line for each state, bold opening first. */
export function doneLine(run: CreateRun): ReactNode {
  const k = endKind(run)
  const name = `“${run.name}”`
  if (k === "saving") return <>Setting up {name}. This takes a moment.</>
  if (k === "extracting") return <>Saved. Now I&apos;m getting its pages ready.</>
  if (k === "started")
    return (
      <>
        <strong className="font-semibold">Done!</strong> {name} is set up. I&apos;m getting its pages ready; you start the conversion from the book page.
      </>
    )
  if (k === "no-ai")
    return (
      <>
        <strong className="font-semibold">Done!</strong> {name} is set up. To convert it, set up an AI provider, then start the conversion from the book page.
      </>
    )
  if (k === "split")
    return (
      <>
        <strong className="font-semibold">Done!</strong> {name} is set up and split into parts, ready to share.
      </>
    )
  return (
    <>
      <strong className="font-semibold">Done, with one thing left.</strong> {name} is set up, but I couldn&apos;t get its pages ready. You can do it from the book page.
    </>
  )
}

/** The line under a big headline (no "Done!": the headline already says it). */
export function subLine(run: CreateRun): string {
  const k = endKind(run)
  const name = `“${run.name}”`
  if (k === "saving" || k === "extracting") return `${name}: this takes a moment.`
  if (k === "started") return `${name} is set up. Its pages are being prepared; you start the conversion from the book page.`
  if (k === "no-ai") return `${name} is saved. To convert it, set up an AI provider, then start the conversion from the book page.`
  if (k === "split") return `${name} is ready to share, one part per person.`
  return `${name} is saved, but I couldn't get its pages ready. You can do it from the book page.`
}

/** A done book worth a little celebration (not one whose conversion failed to start). */
export const celebrates = (run: CreateRun) => run.status === "done" && !run.warning

/** The big headline some endings use. */
export function headline(run: CreateRun): string {
  const k = endKind(run)
  if (k === "saving" || k === "extracting") return "Setting up your book…"
  if (k === "warning") return "Set up, with one thing left"
  if (k === "split") return "Set up and split into parts"
  return "Your book is set up!"
}

type Next = { icon: ReactNode; title: string; text: ReactNode; live?: boolean; tone?: "warn" }

/** What happens next, for the state the book is in. */
export function nextSteps(run: CreateRun): Next[] {
  const k = endKind(run)
  const later: Next = { icon: <SlidersHorizontal className="size-4" />, title: "Change your mind later", text: "Most settings can still change in the editor." }
  if (k === "no-ai")
    return [
      {
        icon: <KeyRound className="size-4" />,
        title: "Set up an AI provider",
        text: (
          <>
            Converting pages needs one.{" "}
            <Link to="/settings/providers" className="font-semibold text-[var(--lc-accent-text)] underline decoration-brand-300 underline-offset-4">
              Open Settings
            </Link>
          </>
        ),
      },
      { icon: <Play className="size-4" />, title: "Start the conversion", text: "From the book's page, once a provider is set up." },
      { icon: <BookOpen className="size-4" />, title: "Open the book any time", text: "Your settings are saved with it." },
    ]
  if (k === "split")
    return [
      { icon: <Scissors className="size-4" />, title: "Share the parts", text: "Open the book and export page-range parts from Split & merge." },
      { icon: <Users className="size-4" />, title: "Each person converts theirs", text: "Nothing is converted here." },
      { icon: <GitMerge className="size-4" />, title: "Merge them back", text: "The finished parts come back together in this book." },
    ]
  if (k === "warning")
    return [
      { icon: <AlertTriangle className="size-4" />, title: "Get the pages ready", text: "It didn't run here. Open the book and run it from its page.", tone: "warn" },
      { icon: <Play className="size-4" />, title: "Start the conversion", text: "From the book's page, once the pages are ready." },
      later,
    ]
  // Set up starts no conversion: with a provider it only gets the pages ready (Extract); the conversion starts from the book page.
  return [
    { icon: <Loader2 className="size-4" />, title: "Getting the pages ready", text: "I'm reading the text and pictures from the PDF, in the background.", live: k === "started" },
    { icon: <Play className="size-4" />, title: "Start the conversion", text: "From the book's page, when you're ready." },
    later,
  ]
}

/** The next steps as a list (rows) or as tiles. */
export function NextSteps({ run, tiles = false, className }: { run: CreateRun; tiles?: boolean; className?: string }) {
  const steps = nextSteps(run)
  const pending = busy(endKind(run))
  return (
    <ol className={cn(tiles ? "grid gap-3 sm:grid-cols-3" : "flex flex-col gap-3", pending && "opacity-55", "transition-opacity duration-300", className)}>
      {steps.map((s, i) => (
        <li key={s.title} className={cn("flex gap-3", tiles && "flex-col gap-2 rounded-[16px] bg-[var(--lc-stage)]/70 p-3.5")} style={{ "--i": i } as CSSProperties}>
          <span className={cn("grid size-8 shrink-0 place-items-center rounded-full", s.tone === "warn" ? "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300" : "bg-[var(--lc-accent-soft)] text-[var(--lc-accent-text)]", s.live && !pending && "[&>svg]:motion-safe:animate-spin [&>svg]:[animation-duration:2.4s]")}>{s.icon}</span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="flex items-center gap-2 text-[14.5px] font-semibold leading-tight">
              {s.title}
              {s.live && !pending && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                  <span className="size-1.5 rounded-full bg-emerald-500 motion-safe:animate-pulse" />
                  Now
                </span>
              )}
            </span>
            <span className="text-[13.5px] leading-snug text-muted-foreground">{s.text}</span>
          </span>
        </li>
      ))}
    </ol>
  )
}

/** The PDF's first page as the book's cover, with a tick once it's set up. */
export function Cover({ flow, done, width, className, tilt = false }: { flow: EndingProps["flow"]; done: boolean; width: number; className?: string; tilt?: boolean }) {
  return (
    <span className={cn("relative block shrink-0", tilt && "lab-book", className)} style={{ width }}>
      <span className={cn("block overflow-hidden rounded-[6px] bg-muted shadow-[0_18px_40px_-18px_rgba(15,23,42,0.55)] ring-1 ring-black/10", tilt && "rounded-l-[3px]")}>
        {flow.cover ? <img src={flow.cover} alt="" draggable={false} className="block w-full" /> : <span className="grid aspect-[3/4] w-full place-items-center"><FileText className="size-6 text-muted-foreground" /></span>}
      </span>
      {done && (
        <span aria-hidden className="lab-pop absolute -right-2.5 -top-2.5 grid size-8 place-items-center rounded-full bg-emerald-500 text-white shadow-md ring-[3px] ring-[var(--lc-bubble)]">
          <Check className="size-4 stroke-[3]" />
        </span>
      )}
    </span>
  )
}

/** The chosen settings in a few words, as soft tags. */
export function Settings({ values, run, className }: { values: EndingProps["values"]; run: CreateRun; className?: string }) {
  const tags = values ? [values.kind, values.language, run.split ? "Split into parts" : values.pages, values.look].filter(Boolean) : []
  return (
    <ul aria-label="Settings" className={cn("flex flex-wrap gap-1.5", className)}>
      {tags.map((t) => (
        <li key={t} className="max-w-full truncate rounded-full bg-[var(--lc-stage)] px-2.5 py-1 text-[12.5px] font-medium text-foreground/80">
          {t}
        </li>
      ))}
    </ul>
  )
}

/**
 * The one big button. While the book is still being saved it waits (a spinner and what it's
 * doing); once set up it takes focus if nothing else has it.
 */
export function OpenButton({ run, onOpen, size = "lg", className }: { run: CreateRun; onOpen: () => void; size?: "lg" | "xl"; className?: string }) {
  const ready = run.status === "done"
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!ready) return
    const active = document.activeElement
    if (!active || active === document.body || !active.isConnected) ref.current?.focus({ preventScroll: true })
  }, [ready])
  return (
    <button
      ref={ref}
      type="button"
      data-tour="open-book"
      onClick={ready ? onOpen : undefined}
      aria-disabled={!ready || undefined}
      className={cn(
        "group inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[14px] font-semibold transition-[background-color,transform,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-brand-500",
        size === "xl" ? "h-14 px-10 text-[17px]" : "h-12 px-7 text-[15.5px]",
        ready ? "bg-[var(--lc-accent)] text-[var(--lc-accent-ink)] shadow-[0_10px_26px_-10px_rgba(43,127,255,0.7)] hover:bg-[var(--lc-accent-hover)] active:scale-[0.97]" : "cursor-default bg-[var(--lc-stage)] text-muted-foreground",
        className,
      )}
    >
      {ready ? (
        <>
          Open the book
          <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none" />
        </>
      ) : (
        <>
          <Loader2 className="size-4 motion-safe:animate-spin" />
          {run.status === "extracting" ? "Getting the pages ready…" : "Saving your book…"}
        </>
      )}
    </button>
  )
}

/** What went wrong with the conversion start (warning), under its next steps. */
export function Warning({ run }: { run: CreateRun }) {
  if (!run.warning) return null
  return <ErrorDetails detail={run.warning} className="items-start [&>button]:-ml-2" />
}

const COLORS = ["var(--brand-400)", "var(--brand-600)", "#fbbf24", "#34d399", "#f472b6", "#a78bfa"]

/**
 * A short burst of paper bits from the middle of its box, once, the moment `on` turns true (not
 * when it was already true on arrival). Nothing with reduced motion.
 */
export function Confetti({ on, count = 28, spread = 220, className }: { on: boolean; count?: number; spread?: number; className?: string }) {
  const was = useRef(on)
  const [burst, setBurst] = useState(0)
  useEffect(() => {
    if (on && !was.current && !prefersReducedMotion()) setBurst((b) => b + 1)
    was.current = on
  }, [on])
  if (!burst) return null
  return (
    <span key={burst} aria-hidden className={cn("pointer-events-none absolute left-1/2 top-1/2 z-0", className)}>
      {Array.from({ length: count }, (_, i) => {
        const a = (i / count) * Math.PI * 2 + (i % 3) * 0.3
        const d = spread * (0.55 + ((i * 37) % 45) / 100)
        return (
          <span
            key={i}
            className="lab-confetti absolute block rounded-[2px]"
            style={
              {
                width: i % 2 ? 7 : 5,
                height: i % 2 ? 11 : 8,
                background: COLORS[i % COLORS.length],
                "--x": `${Math.cos(a) * d}px`,
                "--y": `${Math.sin(a) * d * 0.7 - 40}px`,
                "--r": `${(i * 47) % 360}deg`,
                animationDelay: `${(i % 5) * 25}ms`,
              } as CSSProperties
            }
          />
        )
      })}
    </span>
  )
}

/** True once the run turned done while this was on screen (for one-time entrance moments). */
export function useBecameDone(run: CreateRun) {
  const was = useRef(run.status === "done")
  const [became, setBecame] = useState(false)
  useEffect(() => {
    if (run.status === "done" && !was.current) setBecame(true)
    was.current = run.status === "done"
  }, [run.status])
  return became
}
