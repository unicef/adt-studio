import { useState, type ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import type { OutputStatus } from "@adt/types"
import { OutputReviewDetails } from "@/components/pipeline/components/OutputReview"
import { hasFallback, needsAttention } from "@/components/pipeline/components/output-review/review-plan"
import { cn } from "@/lib/utils"
import type { StageReview } from "../review/useStageReview"
import { ACTION, Mark, STEP_INK, type MarkKind } from "./marks"
import { EditedWords, ReplaceEdit, StateLine } from "./TextRow"

export type ReasonKind = "missing" | "emptied" | "edit" | "changed" | "unsure" | "copies" | "raw" | "source"

/**
 * Why an output needs the person, from develop's output review; null when it doesn't. The review decides, so the list,
 * the number on Update and what Update writes agree; `missing` is for an item it doesn't know.
 */
export function reasonOf(output: OutputStatus | undefined, missing: boolean): ReasonKind | null {
  if (!output) return missing ? "missing" : null
  if (!needsAttention(output)) return null
  // The person cleared it: it is their edit, so Update leaves it alone.
  if (output.missing) return output.protected ? "emptied" : "missing"
  const has = (reason: string) => output.warnings.some((warning) => !warning.source && warning.reason === reason)
  if (has("output-conflict")) return "copies"
  if (hasFallback(output)) return "raw"
  if (output.manual && (output.updateNeeded || has("source-changed") || has("legacy"))) return "edit"
  if (output.updateNeeded || has("source-changed")) return "changed"
  if (has("legacy")) return "unsure"
  return "source"
}

/**
 * The words for a reason; `missing` is the step's own ("Not translated"). An output is out of date when its text, the model or
 * the prompt changed, and the review doesn't say which, so the words don't either.
 */
export function useReasonWords(own: { changed?: string; missing: string }) {
  const { t } = useLingui()
  return (reason: ReasonKind): string => {
    switch (reason) {
      case "missing":
        return own.missing
      case "emptied":
        return t`You left this empty`
      case "edit":
        return t`Check your edit`
      case "changed":
        return own.changed ?? t`Out of date`
      case "unsure":
        return t`May be out of date`
      case "copies":
        return t`More than one version`
      case "raw":
        return t`Not adjusted for speech`
      case "source":
        return t`Check what it was made from`
    }
  }
}

export interface ItemStateCopy {
  /** The reason's words. */
  reason: string
  /** "Translate" for a missing text, "Translate again" for one that is there. */
  make: string
  again: string
  /** "A new translation replaces what you wrote." */
  replaceBody: string
  /** Default "Keep my edit" / "Replace your edit?": a recording has its own words. */
  keep?: string
  replaceTitle?: string
  /** Default: grey for a missing item, amber for the rest. */
  mark?: MarkKind
}

/**
 * What a text needs and what can be done about it, under the text. The reason opens develop's details (its full
 * explanation, the linked source items, "Skip this run"). Keep shows where the book can keep a text as it is: a
 * person's edit or older content; a text the step wrote itself is only made again.
 */
export function ItemState({
  label,
  output,
  targets = output && [output],
  reason,
  review,
  copy,
  locked,
  onMakeMissing,
  makeDisabled = false,
  makeReason,
}: {
  label: string
  output: OutputStatus | undefined
  /** What the buttons act on, when the item is more than one output (a clip's audio and its word timing). */
  targets?: OutputStatus[]
  reason: ReasonKind | null
  review: StageReview
  copy: ItemStateCopy
  locked: boolean
  /** A missing text review doesn't list yet: the step's own "make the missing ones". */
  onMakeMissing: () => void
  makeDisabled?: boolean
  makeReason?: string
}) {
  const { t } = useLingui()
  const [asking, setAsking] = useState(false)
  if (!reason) {
    if (!output?.manual) return null
    return (
      <StateLine>
        <Details label={label} output={output} replaceLabel={copy.again}>
          <EditedWords />
        </Details>
      </StateLine>
    )
  }
  const plan = targets && review.planOf(targets)
  const disabled = locked || review.disabled
  const why = review.dirty ? t`Save or cancel your draft first.` : undefined
  const mark = <Mark kind={copy.mark ?? (reason === "missing" ? "missing" : "check")}>{copy.reason}</Mark>
  const keep = plan && plan.keep.length > 0 && (
    <button type="button" className={cn(ACTION, "text-foreground")} disabled={disabled} title={why} onClick={() => review.run("keep", targets)}>
      {output?.manual ? (copy.keep ?? t`Keep my edit`) : t`Keep as is`}
    </button>
  )
  const own = !!output && plan?.replace.some((item) => item.identity.id === output.identity.id && item.identity.kind === output.identity.kind)
  const make =
    // Nothing is lost by writing over an empty text, so it doesn't ask first.
    reason === "emptied" && targets ? (
      <button type="button" className={cn(ACTION, STEP_INK)} disabled={disabled} title={why} onClick={() => review.run("replace", targets)}>
        {copy.make}
      </button>
    ) : reason === "missing" ? (
      <button
        type="button"
        className={cn(ACTION, STEP_INK)}
        disabled={locked || (plan && plan.update.length > 0 ? review.disabled : makeDisabled)}
        title={why ?? makeReason}
        onClick={() => (plan && plan.update.length > 0 ? review.run("update", targets) : onMakeMissing())}
      >
        {copy.make}
      </button>
    ) : plan && (own || plan.update.length > 0) ? (
      <button type="button" className={cn(ACTION, STEP_INK)} disabled={disabled} title={why} aria-expanded={own ? asking : undefined} onClick={() => (own ? setAsking(!asking) : review.run("update", targets))}>
        {copy.again}
      </button>
    ) : null
  return (
    <>
      <StateLine>
        {output && reason !== "missing" ? (
          <Details label={label} output={output} replaceLabel={copy.again}>
            {mark}
          </Details>
        ) : (
          mark
        )}
        {reason === "edit" ? (
          <>
            {keep}
            {make}
          </>
        ) : (
          <>
            {make}
            {keep}
          </>
        )}
      </StateLine>
      {asking && own && output && (
        <ReplaceEdit
          mine={output.manual}
          title={copy.replaceTitle}
          body={copy.replaceBody}
          again={copy.again}
          disabled={disabled}
          onCancel={() => setAsking(false)}
          onReplace={() => {
            setAsking(false)
            review.run("replace", targets)
          }}
        />
      )}
    </>
  )
}

/** Words that open develop's details for an output. */
function Details({ label, output, replaceLabel, children }: { label: string; output: OutputStatus; replaceLabel: string; children: ReactNode }) {
  return (
    <OutputReviewDetails bookLabel={label} output={output} replaceLabel={replaceLabel}>
      <button type="button" className="rounded underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        {children}
      </button>
    </OutputReviewDetails>
  )
}
