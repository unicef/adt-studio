import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { Link } from "@tanstack/react-router"
import { Trans, useLingui } from "@lingui/react/macro"
import { AlertTriangle, BookOpen, Check, FileText, GitMerge, KeyRound, Loader2, Play, Scissors, SlidersHorizontal, Users } from "lucide-react"
import { cn, prefersReducedMotion } from "@/lib/utils"
import type { CreateRun } from "../shared/useCreateRun"
import { WizardPose } from "../shared/WizardPose"
import { useSerious } from "../shared/useSerious"

/** Where the ending is: still working, or set up (four ways). A failed run has no ending: step 4 stays editable. */
export type EndKind = "saving" | "started" | "no-ai" | "split" | "warning"

export function endKind(run: CreateRun): EndKind {
  if (run.status === "saving" || run.status === "extracting") return "saving"
  if (run.warning) return "warning"
  if (run.split) return "split"
  return run.extract ? "started" : "no-ai"
}

/** The book's state in a few words: the card's eyebrow and the bottom bar say the same. */
export function useEndStatus(run: CreateRun | null): { text: string; tone: "busy" | "ok" | "warn" | "idle" } {
  const { t } = useLingui()
  if (!run || run.status === "failed") return { text: t`Ready to set up`, tone: "idle" }
  const k = endKind(run)
  if (k === "saving") return { text: t`Setting up`, tone: "busy" }
  if (k === "no-ai") return { text: t`Set up · needs an AI provider`, tone: "warn" }
  if (k === "warning") return { text: t`Set up · one thing left`, tone: "warn" }
  return { text: t`Book set up`, tone: "ok" }
}

type Step = { key: string; icon: ReactNode; title: ReactNode; text: ReactNode; warn?: boolean }

/** Only what the user does next: setting up converts nothing, the conversion is started from the book page. */
function useSteps(run: CreateRun): Step[] {
  const k = endKind(run)
  const later: Step = { key: "later", icon: <SlidersHorizontal className="size-4" />, title: <Trans>Change your mind later</Trans>, text: <Trans>Most settings can still change in the editor.</Trans> }
  if (k === "no-ai")
    return [
      {
        key: "provider",
        icon: <KeyRound className="size-4" />,
        title: <Trans>Set up an AI provider</Trans>,
        text: (
          <>
            <Trans>Converting pages needs one.</Trans>{" "}
            <Link to="/settings/providers" className="lc-link font-semibold underline underline-offset-4">
              <Trans>Open Settings</Trans>
            </Link>
          </>
        ),
      },
      { key: "convert", icon: <Play className="size-4" />, title: <Trans>Start the conversion</Trans>, text: <Trans>From the book&apos;s page, once a provider is set up.</Trans> },
      { key: "any", icon: <BookOpen className="size-4" />, title: <Trans>Open the book any time</Trans>, text: <Trans>Your settings are saved with it.</Trans> },
    ]
  if (k === "split")
    return [
      { key: "share", icon: <Scissors className="size-4" />, title: <Trans>Share the parts</Trans>, text: <Trans>Open the book and export page-range parts from Split &amp; merge.</Trans> },
      { key: "each", icon: <Users className="size-4" />, title: <Trans>Each person converts theirs</Trans>, text: <Trans>Nothing is converted here.</Trans> },
      { key: "merge", icon: <GitMerge className="size-4" />, title: <Trans>Merge them back</Trans>, text: <Trans>The finished parts come back together in this book.</Trans> },
    ]
  if (k === "warning")
    return [
      { key: "ready", icon: <AlertTriangle className="size-4" />, title: <Trans>Get the pages ready</Trans>, text: <Trans>It didn&apos;t run here. Open the book and run it from its page.</Trans>, warn: true },
      { key: "convert", icon: <Play className="size-4" />, title: <Trans>Start the conversion</Trans>, text: <Trans>From the book&apos;s page, once the pages are ready.</Trans> },
      later,
    ]
  return [
    { key: "convert", icon: <Play className="size-4" />, title: <Trans>Start the conversion</Trans>, text: <Trans>Open the book and start it from its page.</Trans> },
    { key: "review", icon: <BookOpen className="size-4" />, title: <Trans>Review each page</Trans>, text: <Trans>Check the pages in the editor and fix what you want.</Trans> },
    later,
  ]
}

/** What happens next, as a short list. */
export function NextSteps({ run, className }: { run: CreateRun; className?: string }) {
  const steps = useSteps(run)
  const waiting = endKind(run) === "saving"
  // Side by side, so the whole step stays in the window with the book card above.
  return (
    <ol className={cn("grid gap-3 transition-opacity duration-300 sm:grid-cols-3", waiting && "opacity-70", className)}>
      {steps.map((s) => (
        <li key={s.key} className="flex flex-col gap-2 rounded-[14px] bg-[var(--lc-stage)]/70 p-3 [@media(max-height:820px)]:gap-1.5 [@media(max-height:820px)]:p-2.5">
          <span className={cn("grid size-8 shrink-0 place-items-center rounded-full", s.warn ? "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300" : "bg-[var(--lc-accent-soft)] text-[var(--lc-accent-text)]")}>{s.icon}</span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-[14px] font-semibold leading-tight">{s.title}</span>
            <span className="text-[12.5px] leading-snug text-foreground/70">{s.text}</span>
          </span>
        </li>
      ))}
    </ol>
  )
}

/** The PDF's first page as the book's cover, with a tick once it's set up with nothing left to do here. */
export function Cover({ src, done, width, className }: { src: string | null | undefined; done: boolean; width: number; className?: string }) {
  return (
    <span className={cn("relative block shrink-0", className)} style={{ width }}>
      <span className="block overflow-hidden rounded-[6px] bg-muted shadow-[0_18px_40px_-18px_rgba(15,23,42,0.55)] ring-1 ring-black/10">
        {src ? (
          <img src={src} alt="" draggable={false} className="block w-full" />
        ) : (
          <span className="grid aspect-[3/4] w-full place-items-center">
            <FileText className="size-6 text-muted-foreground" />
          </span>
        )}
      </span>
      {done && (
        <span aria-hidden className="gd-end-pop absolute -right-2.5 -top-2.5 grid size-8 place-items-center rounded-full bg-emerald-600 text-white shadow-md ring-[3px] ring-[var(--lc-bubble)]">
          <Check className="size-4 stroke-[3]" />
        </span>
      )}
    </span>
  )
}

const COLORS = ["var(--brand-400)", "var(--brand-600)", "#fbbf24", "#34d399", "#f472b6", "#a78bfa"]

/** A short burst of paper bits from the middle of its box, once, the moment `on` turns true. Nothing with reduced motion, or in serious mode. */
export function Confetti({ on, count = 18, spread = 110 }: { on: boolean; count?: number; spread?: number }) {
  const serious = useSerious()
  const was = useRef(on)
  const [burst, setBurst] = useState(0)
  useEffect(() => {
    if (on && !was.current && !prefersReducedMotion() && !serious) setBurst((b) => b + 1)
    was.current = on
  }, [on, serious])
  if (!burst || serious) return null
  return (
    <span key={burst} aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 z-0">
      {Array.from({ length: count }, (_, i) => {
        const a = (i / count) * Math.PI * 2 + (i % 3) * 0.3
        const d = spread * (0.55 + ((i * 37) % 45) / 100)
        return (
          <span
            key={i}
            className="gd-end-confetti absolute block rounded-[2px]"
            style={{ width: i % 2 ? 7 : 5, height: i % 2 ? 11 : 8, background: COLORS[i % COLORS.length], "--x": `${Math.cos(a) * d}px`, "--y": `${Math.sin(a) * d * 0.7 - 40}px`, "--r": `${(i * 47) % 360}deg`, animationDelay: `${(i % 5) * 25}ms` } as CSSProperties}
          />
        )
      })}
    </span>
  )
}

/** True once the run turned done while this was on screen (for one-time entrance moments). */
export function useBecameDone(run: CreateRun | null) {
  const done = run?.status === "done"
  const was = useRef(done)
  const [became, setBecame] = useState(false)
  useEffect(() => {
    if (done && !was.current) setBecame(true)
    was.current = done
  }, [done])
  return became
}

/**
 * Step 4's assistant: its picture (cheering once the book is set up) beside a speech bubble whose
 * tail points at it. The bubble is step 4's one status region, mounted from the start, so each
 * change of its words is read out: setting up, then set up, or why it failed.
 * In serious mode the orb brightens instead of the wizard's hop.
 */
export function AssistantSays({ pose, hop = false, children }: { pose: "celebrate" | "thinking" | "hello"; hop?: boolean; children: ReactNode }) {
  const serious = useSerious()
  // A smaller picture on short windows, so step 4 still fits above the bottom bar.
  const short = useShortWindow()
  return (
    <div className="flex items-end gap-3">
      {/* Serious: the orb brightens only as the book turns set up (`hop`), not when step 4 is seen again later. */}
      <WizardPose pose={serious && pose === "celebrate" && !hop ? "hello" : pose} size={short ? 68 : 88} className={cn("-mb-1 shrink-0", hop && !serious && "gd-end-hop")} />
      <div role="status" className="relative mb-3 min-w-0 flex-1 rounded-[20px] bg-[var(--lc-bubble)] px-5 py-4 text-[16px] leading-[1.5] shadow-[var(--lc-shadow-bubble)] before:absolute before:-left-[8px] before:bottom-[18px] before:size-[18px] before:rotate-45 before:rounded-[3px] before:bg-[var(--lc-bubble)] before:content-[''] lg:text-[17px]">
        <div className="relative">{children}</div>
      </div>
    </div>
  )
}

/** The line above the book's name: where it stands, coloured by how it stands. */
export function StatusLine({ text, tone }: { text: string; tone: "busy" | "ok" | "warn" | "idle" }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.08em]", tone === "busy" || tone === "idle" ? "text-foreground/70" : tone === "warn" ? "text-amber-800 dark:text-amber-300" : "text-emerald-800 dark:text-emerald-300")}>
      {tone === "busy" ? <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" /> : <span aria-hidden className="size-2 rounded-full bg-current" />}
      {text}
    </span>
  )
}

// eslint-disable-next-line lingui/no-unlocalized-strings -- a media query, never shown
const SHORT = "(max-height: 820px)"
/** The window is short (a 1280×800 laptop): step 4 tightens so it fits above the bottom bar. */
function useShortWindow() {
  const [short, setShort] = useState(() => typeof window !== "undefined" && window.matchMedia(SHORT).matches)
  useEffect(() => {
    const q = window.matchMedia(SHORT)
    const on = () => setShort(q.matches)
    q.addEventListener("change", on)
    return () => q.removeEventListener("change", on)
  }, [])
  return short
}
