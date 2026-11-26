import { createContext, useContext, type ReactNode } from "react"
import { ArrowRight, Ban } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import type { StageOutcome } from "@/components/app/screens/pipeline/outcome/outcome"
import { FailedMark, FAILED_OUTLINE } from "@/components/app/screens/pipeline/outcome/FailedMark"
import type { NrCardContent, NrStageModel } from "./model"
import { FootLine } from "./stages/shared"

export interface NrOutcome {
  outcome: StageOutcome | null
  view: "current" | "a" | "b"
}

/** The run's outcome, set by the landing for its canvas (lab `failview`). */
export const NrOutcomeContext = createContext<NrOutcome>({ outcome: null, view: "current" })

const PILL = "inline-flex items-center gap-[0.35em] whitespace-nowrap rounded-full px-[0.6em] py-[0.25em] text-[max(10.5px,0.78em)] font-semibold tracking-[0.02em]"

/** "✓ Result · 0 words": a real result, drawn in a neutral solid pill (not the stage's Example pill). */
function ZeroTag({ children }: { children: ReactNode }) {
  return <span className={cn(PILL, "bg-foreground/85 text-background")}>{children}</span>
}

function CantRunTag() {
  return (
    <span className={cn(PILL, "bg-foreground/85 text-background")}>
      <Ban className="size-[1.05em]" strokeWidth={2.4} />
      <Trans>Can't run yet</Trans>
    </span>
  )
}

function zeroCard(zero: NonNullable<NonNullable<StageOutcome["canvas"]>["zero"]>): NrCardContent {
  return {
    body: (
      <div className="flex h-full flex-col justify-center gap-[0.7em] px-[1.4em] py-[2.4em]">
        <p className="text-[1.2em] leading-snug font-semibold text-foreground">{zero.title}</p>
        <p className="text-[0.95em] leading-relaxed text-muted-foreground">{zero.body}</p>
        <ul className="flex flex-col gap-[0.45em] text-[0.95em] text-foreground/85">
          {zero.changes.map((change) => (
            <li key={change} className="flex items-start gap-[0.5em]">
              <ArrowRight aria-hidden className="mt-[0.2em] size-[1em] shrink-0 text-[color:var(--nr-ink)]" strokeWidth={2.4} />
              <span>{change}</span>
            </li>
          ))}
        </ul>
      </div>
    ),
    foot: (
      <FootLine>
        <Trans>What you can change</Trans>
      </FootLine>
    ),
  }
}

function setupCard(outcome: StageOutcome): NrCardContent {
  return {
    body: (
      <div className="flex h-full flex-col justify-center gap-[0.7em] px-[1.4em] py-[2.4em]">
        <p className="text-[1.2em] leading-snug font-semibold text-foreground">{outcome.title}</p>
        <p className="text-[0.95em] leading-relaxed text-muted-foreground">{outcome.body}</p>
        {outcome.action && outcome.action !== "run" && (
          <span className="mt-[0.3em] inline-flex w-fit items-center gap-[0.4em] rounded-[0.5em] bg-foreground px-[0.8em] py-[0.45em] text-[0.9em] font-semibold text-background">
            {outcome.action.label}
          </span>
        )}
      </div>
    ),
    foot: (
      <FootLine>
        <Trans>Use the button in the panel on the left</Trans>
      </FootLine>
    ),
  }
}

function itemPage(item: unknown): string | null {
  const pageId = (item as { pageId?: unknown }).pageId
  return typeof pageId === "string" ? pageId : null
}

/**
 * The canvas carries the truth of the outcome (design §3.2): concept A rewrites the headline and the sub,
 * draws nothing-found as a solid "Result · 0 …" card, and marks failed items with the amber `!`. Concept B
 * replaces the Example card with "Can't run yet" when setup is missing. One transform for every stage.
 */
export function useOutcomeModel<T extends { key: string }>(model: NrStageModel<T>): NrStageModel<T> {
  const { outcome, view } = useContext(NrOutcomeContext)
  if (!outcome || view === "current" || model.status !== "ready") return model

  // FE10: B differs only on results screens; a found-nothing landing tells A's story (headline + result card),
  // never the not-run promise ("20 parts become web pages") next to "No pages to build".
  if (view === "b" && outcome.kind !== "nothing") {
    if (outcome.kind !== "setup") return withMarks(model, outcome)
    return { ...model, hero: { ...model.hero, exampleTag: <CantRunTag />, afterPlain: true, after: () => setupCard(outcome) } }
  }

  if (outcome.kind === "setup") return model
  const truth = outcome.canvas
  const headline = truth?.headline ?? model.headline
  const sub = truth?.sub ?? model.sub
  if (outcome.kind === "nothing" && truth?.zero) {
    const zero = truth.zero
    return { ...model, live: undefined, headline, sub, hero: { ...model.hero, exampleTag: <ZeroTag>{zero.tag}</ZeroTag>, afterPlain: true, after: () => zeroCard(zero) } }
  }
  if (outcome.kind === "failed" || outcome.kind === "busy") return { ...model, live: undefined, headline, sub }
  const live = model.live ? { ...model.live, headline, sub } : undefined
  return withMarks({ ...model, live, headline, sub }, outcome)
}

function withMarks<T extends { key: string }>(model: NrStageModel<T>, outcome: StageOutcome): NrStageModel<T> {
  if (outcome.pages.length === 0) return model
  const failed = new Set(outcome.pages.map((page) => page.pageId))
  const render = model.renderItem
  return {
    ...model,
    renderItem: (item, ctx) => {
      const pageId = itemPage(item)
      if (!pageId || !failed.has(pageId)) return render(item, ctx)
      return (
        <div className={cn("relative size-full rounded-[0.6em]", FAILED_OUTLINE)}>
          {render(item, ctx)}
          <span className="absolute top-[0.4em] right-[0.4em] z-10">
            <FailedMark />
          </span>
        </div>
      )
    },
    failedKeys: failed,
  }
}
