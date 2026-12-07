import type { ReactNode } from "react"
import { Link } from "@tanstack/react-router"
import { Trans } from "@lingui/react/macro"
import { AlertTriangle, BookOpen, GitMerge, KeyRound, Play, Scissors, SlidersHorizontal, Users } from "lucide-react"
import { cn } from "@/lib/utils"
import type { CreateRun } from "../shared/useCreateRun"
import { endKind } from "./status"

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
