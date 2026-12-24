import { useId, type CSSProperties, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { ProblemActionButton } from "@/components/app/screens/pipeline/steps/shared/problems/ProblemActionButton"
import { DetailsText, OutcomeDetails, QUIET } from "./OutcomeDetails"
import { OutcomeBar } from "./OutcomeBar"
import { TONE_BADGE, TONE_BORDER, TONE_INK, TONE_PRIMARY, type StageOutcome } from "./outcome"

export type OutcomeShape = "slot" | "row" | "card" | "chip"

// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const PRIMARY = "h-8 rounded-lg px-3 text-[12.5px] font-semibold whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background aria-disabled:cursor-default aria-disabled:bg-muted! aria-disabled:text-muted-foreground! min-[2400px]:h-10 min-[2400px]:text-[14px]"

function Badge({ outcome, size = "md" }: { outcome: StageOutcome; size?: "sm" | "md" }) {
  const Icon = outcome.icon
  return (
    <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-full", TONE_BADGE[outcome.tone], size === "sm" ? "size-5" : "size-6")}>
      <Icon className={size === "sm" ? "size-3" : "size-3.5"} strokeWidth={2.4} />
    </span>
  )
}

// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const FOOTER_FIX = "h-11 w-full justify-center rounded-lg bg-(--run-hex) text-[14px] font-medium text-white outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background aria-disabled:cursor-default aria-disabled:bg-muted! aria-disabled:text-muted-foreground! min-[2400px]:h-12 min-[2400px]:text-[15px]"

function Primary({ outcome, runButton, className }: { outcome: StageOutcome; runButton?: ReactNode; className?: string }) {
  // FE09: the run button stands in for the primary, so it carries the same mark the focus hand-off looks for.
  if (outcome.action === "run")
    return runButton ? (
      <span data-outcome-primary={outcome.slug} className="contents">
        {runButton}
      </span>
    ) : null
  if (!outcome.action) return null
  return (
    <span data-outcome-primary={outcome.slug} className="contents">
      <ProblemActionButton action={outcome.action} className={className ?? cn(PRIMARY, TONE_PRIMARY[outcome.tone])} />
    </span>
  )
}

function Extras({ outcome, className }: { outcome: StageOutcome; className?: string }) {
  if (outcome.extras.length === 0) return null
  return (
    <span className={cn("flex shrink-0 items-center gap-0.5", className)}>
      {outcome.extras.map((extra) => (
        <button key={extra.key} type="button" onClick={extra.onClick} className={QUIET}>
          {extra.icon && <extra.icon aria-hidden className="size-3.5" />}
          {extra.label}
        </button>
      ))}
    </span>
  )
}

function Others({ count, onOpen }: { count: number; onOpen?: () => void }) {
  const { t } = useLingui()
  if (count <= 0) return null
  return (
    <button type="button" onClick={onOpen} aria-label={t`${count} more to look at`} className={cn(QUIET, "h-6 rounded-full border px-2 font-mono tabular-nums")}>
      +{count}
    </button>
  )
}

/**
 * The one notice of a run's outcome (failed-empty design §2.2), in four shapes: `slot` (the 88 px run
 * slot of a Spotlight screen), `row` (the 52 px status row; 40 px `slim` in concept B; `floating` over
 * the Storyboard canvas), `card` (popovers and side cards) and `chip` (24 px pill that opens the card).
 * Anatomy in every shape: badge · title · body · quiet extras · one primary action; raw text only behind
 * Details. A `section` with no live role: a failure that was already there is read in document order.
 */
export function OutcomeNotice({
  outcome,
  shape,
  hex,
  slim = false,
  floating = false,
  runButton,
  runLabel,
  others = 0,
  onOpenOthers,
  chipLabel,
  detailsOpen = false,
  className,
}: {
  outcome: StageOutcome
  shape: OutcomeShape
  hex: string
  slim?: boolean
  floating?: boolean
  /** The stage's own run button, for outcomes whose action is the normal run (nothing-found, waiting). */
  runButton?: ReactNode
  /** Setup: the run label shown greyed beside the setup action ("Then: Create quizzes"). */
  runLabel?: ReactNode
  others?: number
  onOpenOthers?: () => void
  chipLabel?: string
  detailsOpen?: boolean
  className?: string
}) {
  const titleId = useId()
  const style = { "--run-hex": hex } as CSSProperties
  const details = outcome.details ? <OutcomeDetails details={outcome.details} title={outcome.title} /> : null

  if (shape === "chip")
    return (
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            style={style}
            className={cn(
              "flex h-6 shrink-0 items-center gap-1.5 rounded-full border bg-card px-2 text-[11.5px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-muted",
              TONE_BORDER[outcome.tone],
              TONE_INK[outcome.tone],
              className,
            )}
          >
            <outcome.icon aria-hidden className="size-3" strokeWidth={2.4} />
            {chipLabel ?? outcome.title}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" sideOffset={6} className="w-[min(420px,calc(100vw-32px))] p-0">
          <OutcomeNotice outcome={outcome} shape="card" hex={hex} runButton={runButton} className="border-0 shadow-none" />
        </PopoverContent>
      </Popover>
    )

  if (shape === "card")
    return (
      <section aria-labelledby={titleId} style={style} className={cn("flex w-full min-w-0 flex-col gap-2.5 rounded-xl border bg-card p-4", TONE_BORDER[outcome.tone], className)}>
        <div className="flex items-start gap-2.5">
          <Badge outcome={outcome} />
          <h3 id={titleId} className="min-w-0 flex-1 text-[13.5px] leading-snug font-semibold text-foreground min-[2400px]:text-[15.5px]">
            {outcome.title}
          </h3>
        </div>
        <p className="text-[12.5px] leading-relaxed text-muted-foreground min-[2400px]:text-[14px]">{outcome.body}</p>
        {outcome.details && detailsOpen && <DetailsText details={outcome.details} />}
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <Extras outcome={outcome} className="mr-auto" />
          {!detailsOpen && details}
          <Primary outcome={outcome} runButton={runButton} />
        </div>
      </section>
    )

  if (shape === "row")
    return (
      <section
        aria-labelledby={titleId}
        style={style}
        data-outcome-row={outcome.slug}
        className={cn(
          "@container/outcome flex shrink-0 items-center gap-3 rounded-xl border bg-card px-3.5",
          slim ? "h-10" : "h-[52px]",
          TONE_BORDER[outcome.tone],
          floating && "shadow-[0_14px_36px_-16px_rgba(0,0,0,0.45)] animate-in fade-in slide-in-from-bottom-1 duration-200 motion-reduce:animate-none",
          className,
        )}
      >
        <Badge outcome={outcome} size={slim ? "sm" : "md"} />
        <h3 id={titleId} className="shrink-0 text-[13px] font-semibold whitespace-nowrap text-foreground min-[2400px]:text-[15px]">
          {outcome.title}
        </h3>
        <p className="line-clamp-2 min-w-0 flex-1 text-[12px] leading-4 text-muted-foreground @max-[620px]/outcome:hidden min-[2400px]:text-[14px]">{outcome.body}</p>
        <span className="hidden flex-1 @max-[620px]/outcome:block" />
        <Extras outcome={outcome} className="@max-[760px]/outcome:hidden" />
        {details}
        <Others count={others} onOpen={onOpenOthers} />
        <Primary outcome={outcome} runButton={runButton} />
      </section>
    )

  // slot (88 px): line 1 (36) · bar (6) · line 3 (40).
  // Setup (not-run build spec): the fix is the footer's full-width button; one centred line says what is
  // missing and what comes next ("Needs AI access first · then: Split into parts").
  if (outcome.kind === "setup")
    return (
      <section aria-labelledby={titleId} style={style} className={cn("flex h-[88px] flex-col gap-2.5", className)}>
        {outcome.action === "run" ? runButton : <Primary outcome={outcome} runButton={runButton} className={FOOTER_FIX} />}
        <p className="truncate text-center text-[13px] leading-[18px] text-muted-foreground min-[2400px]:text-[15px] min-[2400px]:leading-[22px]">
          <span id={titleId} className="sr-only">
            {outcome.title}. {outcome.body}
          </span>
          <span aria-hidden>
            {outcome.need ?? outcome.title}
            {outcome.then && runLabel && (
              <>
                {" · "}
                <Trans>then: {runLabel}</Trans>
              </>
            )}
          </span>
        </p>
      </section>
    )

  const firstExtra = outcome.extras[0]
  return (
    <section aria-labelledby={titleId} style={style} data-outcome-slot={outcome.slug} className={cn("flex h-[88px] flex-col justify-between", className)}>
      <div className="flex h-9 min-w-0 items-center gap-2.5">
        <Badge outcome={outcome} />
        <h3 id={titleId} title={outcome.title} className="min-w-0 flex-1 truncate text-[14px] font-semibold text-foreground min-[2400px]:text-[16px]">
          {outcome.title}
        </h3>
        {outcome.countLine ? (
          <span className="shrink-0 font-mono text-[12px] text-foreground/75 tabular-nums">{outcome.countLine}</span>
        ) : firstExtra ? (
          <button type="button" onClick={firstExtra.onClick} className={cn(QUIET, "h-6 px-1.5 max-[1180px]:hidden")}>
            {firstExtra.label}
          </button>
        ) : null}
        {/* FE06: Details sits on line 1, so line 3 is the body and the one primary only. */}
        {outcome.details && <OutcomeDetails details={outcome.details} title={outcome.title} className="h-6 px-1.5" />}
      </div>
      <OutcomeBar kind={outcome.kind} done={outcome.done} failed={outcome.failed} total={outcome.total} />
      <div className="flex h-10 min-w-0 items-center gap-2">
        <p className="line-clamp-2 min-w-0 flex-1 text-[11.5px] leading-snug text-muted-foreground min-[2400px]:text-[13px]">{outcome.body}</p>
        <Primary outcome={outcome} runButton={runButton} />
      </div>
    </section>
  )
}
