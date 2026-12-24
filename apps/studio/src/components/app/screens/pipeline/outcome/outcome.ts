import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import type { ProblemAction } from "@/components/app/screens/pipeline/steps/shared/problems/ProblemNotice"
import type { ProblemPage } from "@/components/app/screens/pipeline/steps/shared/problems/useDescribeProblem"

/**
 * The outcome of a stage's run (failed-empty design §2.1): one per stage, picked by a fixed priority.
 * Eight kinds; the first that applies wins and the rest are counted.
 */
export type OutcomeKind = "setup" | "failed" | "busy" | "partial" | "stopped" | "stale" | "nothing" | "warning"

export const OUTCOME_ORDER: readonly OutcomeKind[] = ["setup", "failed", "busy", "partial", "stopped", "stale", "nothing", "warning"]

/** Fixed across stages: red, amber, neutral (never the stage colour for a warning). */
export type OutcomeTone = "critical" | "attention" | "neutral"

export interface OutcomeExtra {
  key: string
  label: ReactNode
  onClick: () => void
  icon?: LucideIcon
}

export interface StageOutcome {
  slug: string
  kind: OutcomeKind
  tone: OutcomeTone
  icon: LucideIcon
  /** What happened, ≤ 40 characters in English. */
  title: string
  /** What is kept, then what to do. */
  body: string
  /** The one primary action. `run` = the stage's normal run button stands in for it (nothing, waiting). */
  action: ProblemAction | "run" | null
  extras: OutcomeExtra[]
  /** Raw technical text, only behind Details. */
  details: string | null
  /** Pages known to have failed (marks, Failed filter). */
  pages: ProblemPage[]
  /** Failed items that are not pages (Read aloud clips). */
  items: number
  /** How far it got, only when the page data really says so (gap 2). */
  done?: number
  failed?: number
  total?: number
  /** "11 of 11 parts read" for nothing-found. */
  countLine?: string
  /** Runs the stage (the `run` action, where no run button is at hand: concept B's board). */
  onRun?: () => void
  /** Nothing-found, concept B: the tag on each input card ("read · 0 words picked"). */
  itemTag?: string
  /** Label for the stage's own run button when `action` is "run" ("Build again"). */
  runText?: string
  /** Setup: the run label shown greyed beside the setup action ("Then: Create quizzes"). */
  then?: boolean
  /** Setup: what is missing, for the footer's status line ("Needs AI access first"). */
  need?: string
  /** The 34 px lock line on the Spotlight screen. */
  lock?: string
  /** The setting worth trying (nothing-found), matched by `TryThis`. */
  suggest?: string
  /** The canvas truth (Spotlight): headline, sub and the Result card for nothing-found. */
  canvas?: OutcomeCanvas
  /** The stage went running → this outcome while this screen was open. */
  fresh: boolean
}

export interface OutcomeCanvas {
  headline: ReactNode
  sub: ReactNode
  /** Nothing-found: the solid "Result · 0 words" card. */
  zero?: { tag: string; title: string; body: string; changes: string[] }
}

export function outcomePriority<T extends { kind: OutcomeKind }>(list: readonly (T | null | undefined)[]): { outcome: T | null; others: number } {
  const present = list.filter((item): item is T => !!item)
  if (present.length === 0) return { outcome: null, others: 0 }
  const sorted = [...present].sort((a, b) => OUTCOME_ORDER.indexOf(a.kind) - OUTCOME_ORDER.indexOf(b.kind))
  return { outcome: sorted[0], others: sorted.length - 1 }
}

// Amber is the one added pair (design §2.8): #b45309 light (5.0:1 on white), #fbbf24 dark (10:1 on #1b1b20).
export const TONE_INK: Record<OutcomeTone, string> = {
  critical: cn("text-destructive"),
  attention: cn("text-[#b45309] dark:text-[#fbbf24]"),
  neutral: cn("text-muted-foreground"),
}

export const TONE_BADGE: Record<OutcomeTone, string> = {
  critical: cn("bg-destructive/14 text-destructive"),
  attention: cn("bg-[#b45309]/14 text-[#b45309] dark:bg-[#fbbf24]/16 dark:text-[#fbbf24]"),
  neutral: cn("bg-muted text-muted-foreground"),
}

export const TONE_BORDER: Record<OutcomeTone, string> = {
  critical: cn("border-destructive/40"),
  attention: cn("border-[#b45309]/40 dark:border-[#fbbf24]/40"),
  neutral: cn("border-border"),
}

export const TONE_PRIMARY: Record<OutcomeTone, string> = {
  critical: cn("bg-destructive text-white hover:bg-destructive/90"),
  attention: cn("bg-[#b45309] text-white hover:bg-[#92400e] dark:bg-[#fbbf24] dark:text-[#1b1b20] dark:hover:bg-[#f59e0b]"),
  neutral: cn("bg-[color:var(--run-hex)] text-white hover:opacity-90"),
}

export const TONE_DOT: Record<OutcomeTone, string> = {
  critical: cn("bg-destructive"),
  attention: cn("bg-[#d97706] dark:bg-[#fbbf24]"),
  neutral: cn("bg-muted-foreground"),
}

/**
 * An idle stage whose run stopped before the end. The server also marks a stage idle when the book changed after it
 * finished (Quizzes, Glossary, Contents): with its results there, that one finished, and its own line says what changed.
 */
export function looksStopped({ hasOutput, task, sourceChanged, cancelled }: { hasOutput: boolean; task: boolean; sourceChanged: boolean; cancelled: boolean }): boolean {
  if (hasOutput && sourceChanged) return false
  return (hasOutput && !task) || cancelled
}
