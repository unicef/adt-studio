import { isValidElement, useId, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { Check, Loader2, Play, Settings, Sparkles, X } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { BOOK_LEVEL_STAGES, type StageName } from "@adt/types"
import { Button } from "@/components/ui/button"
import { PartialMergeNotice } from "@/components/parts/PartialMergeNotice"
import { CascadeResetDialog } from "@/components/pipeline/components/CascadeResetDialog"
import { RunWarningDialog } from "@/components/pipeline/components/RunWarningDialog"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { STAGES } from "@/components/pipeline/stage-config"
import { useBookRun } from "@/hooks/use-book-run"
import { useDownstreamWithOutput } from "@/hooks/use-downstream-with-output"
import { cn } from "@/lib/utils"
import { HEADER_BUTTON } from "../shared/headerButton"
import { tint } from "@/components/app/screens/pipeline/shared/tint"
import { Link, useNavigate } from "@tanstack/react-router"
import { StepLandingLayout } from "./StepLandingLayout"
import { isStepSettingsSlug } from "@/components/app/screens/pipeline/settings/slugs"
import { useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useStageError } from "../shared/RunErrorNotice"
import { useDescribeProblem, type ProblemStage } from "../shared/problems/useDescribeProblem"
import { TONE_BUTTON } from "@/components/ui/notice-tone"
import { problemTone } from "../shared/problems/problemTone"
import { useStageRun } from "@/components/app/screens/pipeline/runs/useStageRun"
import { useStepPrereq } from "@/components/app/screens/pipeline/runs/useStepPrereq"
import { isDockSlug } from "@/components/app/screens/pipeline/shared/dockSlugs"
import { useVariant } from "@/components/app/lab/variants"
import { useRecentlySaved } from "@/hooks/use-persist-config"
import { useKeptSections } from "./book-canvas/useKeptSections"
import { RUN_OUTCOME_LABELS, WHAT_HAPPENS_NEXT, showsCostLine, usesAi } from "./stageFacts"
import { settingsLinkFrom } from "@/components/app/screens/pipeline/book-settings/settingsFrom"
import type { RunStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { RunMeter } from "@/components/app/screens/pipeline/runs/view/RunMeter"
import { RunFinishedPanel } from "@/components/app/screens/pipeline/runs/view/RunFinished"
import { useRunProgress } from "@/components/app/screens/pipeline/runs/view/useRunProgress"
import { stageStateKey } from "@/components/app/screens/pipeline/shared/stageMemory"
import { markRunStartedHere, useArmRunHold, useResultLine } from "@/components/app/screens/pipeline/runs/view/useRunHold"
import { useRunEnd } from "@/components/app/screens/pipeline/runs/view/useRunEnd"
import { useStageOutcome } from "@/components/app/screens/pipeline/outcome/useStageOutcome"
import { OutcomeNotice } from "@/components/app/screens/pipeline/outcome/OutcomeNotice"
import type { NothingFacts } from "@/components/app/screens/pipeline/outcome/nothingFound"
import { NrOutcomeContext } from "./nr-canvas/outcomeModel"

export interface StepLandingShellProps {
  bookLabel: string
  stageSlug: string
  isRunning: boolean
  isCompleted: boolean
  hasError: boolean
  canRun: boolean
  extraDisabled?: boolean
  disabledReason?: ReactNode
  /** Defaults to the stage's outcome verb ("Describe pictures") or "Run {stage}" (lab `runverb`). */
  runLabel?: ReactNode
  /** Replaces the default cost/time line (e.g. when it depends on a setting). */
  costNote?: ReactNode
  rerunLabel: ReactNode
  onRun: () => void
  runWarning?: { title: ReactNode; description: ReactNode; confirmLabel?: ReactNode } | null
  hideRunButton?: boolean
  /** With no run button (Sign language): the one line that says what to do first, in the run slot. */
  leadNote?: ReactNode
  beforeRun?: ReactNode
  title?: ReactNode
  description?: ReactNode
  notice?: ReactNode
  canvas: ReactNode
  children: ReactNode
  /** The run's activity when it is not a pipeline stage of the same slug (Accessibility check runs as a task). */
  runActivity?: RunStageActivity | null
  /** Facts for the "ran, found nothing" copy (lab `failview`): the settings this run used. */
  nothingFacts?: Partial<NothingFacts>
}

export function StepLandingShell({
  bookLabel,
  stageSlug,
  isRunning,
  isCompleted,
  hasError,
  canRun,
  extraDisabled = false,
  disabledReason,
  runLabel,
  costNote,
  rerunLabel,
  onRun,
  runWarning,
  hideRunButton = false,
  leadNote,
  beforeRun,
  title,
  description,
  notice,
  canvas,
  children,
  runActivity,
  nothingFacts,
}: StepLandingShellProps) {
  const { t, i18n } = useLingui()
  const runVerb = useVariant("runverb")
  const costPlacement = useVariant("nrcost")
  const savedFeedback = useVariant("nrsaved")
  const justSaved = useRecentlySaved(bookLabel)
  const kept = useKeptSections(bookLabel)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [warnOpen, setWarnOpen] = useState(false)
  const downstreamAffected = useDownstreamWithOutput(stageSlug)
  const needsConfirmation = isCompleted && downstreamAffected.length > 0
  const { isCancelling, cancelRun, stageState } = useBookRun()
  // Lab `runview` a/b: the run slot keeps one 88 px box through not run → running → done.
  const runOn = useVariant("runview") !== "current"
  const progress = useRunProgress(stageSlug, runActivity)
  const runActive = runOn && ((!!progress && progress.phase !== "idle") || isRunning)
  const hold = useArmRunHold(stageSlug, runActive, runOn, isCompleted || stageState(stageStateKey(stageSlug)) === "done")
  const slotRef = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const hasAi = useBookStructuredTextAvailability(bookLabel)
  const { isRunnable } = useStageRun(bookLabel, stageSlug)
  const prereq = useStepPrereq(bookLabel, isDockSlug(stageSlug) ? stageSlug : "extract")
  const aiLink =
    isRunnable && !hasAi && prereq.isMet ? (
      <button
        type="button"
        onClick={() => void navigate({ to: "/pipeline/$label/settings/$section", params: { label: bookLabel, section: "api-keys" }, search: settingsLinkFrom(stageSlug) })}
        className={cn(HEADER_BUTTON, "h-8 px-3 text-[12px] text-foreground")}
      >
        <Trans>Set up AI access</Trans>
      </button>
    ) : null
  const reasonId = useId()
  const checklistId = useId()
  const stage = STAGES.find((s) => s.slug === stageSlug)
  const hex = stage?.hex ?? "#4b5563"
  const stageError = useStageError(stageSlug as ProblemStage)
  const describe = useDescribeProblem()
  const errorTone = problemTone(describe(stageSlug as ProblemStage, stageError).level)
  const confirmFill = hasError && errorTone === "critical" ? "bg-destructive" : (stage?.color ?? "bg-gray-600")

  const accentStyle = {
    "--tint": hex,
    "--accent-color": hex,
    "--ring": hex,
    "--accent-color-soft": tint(hex, 0.12),
  } as CSSProperties

  const isDisabled = isRunning || !canRun || extraDisabled
  // Lab `failview` a/b: the run's outcome takes the run slot (failed-empty design §3.2).
  const failview = useVariant("failview")
  const failOn = failview !== "current"

  const startRun = () => {
    markRunStartedHere(runActivity?.slug ?? stageSlug)
    markRunStartedHere(stageSlug)
    onRun()
  }

  const proceedRun = () => {
    if (needsConfirmation) {
      setConfirmOpen(true)
    } else {
      startRun()
    }
  }

  const handleRunClick = () => {
    if (runWarning) {
      setWarnOpen(true)
    } else {
      proceedRun()
    }
  }

  const pressable =
    "transition-[background-color,opacity,transform] duration-160 ease-out active:scale-[0.97] motion-reduce:active:scale-100"

  const stageName = getStageLabelI18n(stageSlug)
  const stageOutcome = useStageOutcome({
    label: bookLabel,
    slug: stageSlug,
    hasOutput: false,
    // The landing of a done stage means its output is empty, except while a watched run's finish holds it.
    outputEmpty: isCompleted && hold.status !== "finished",
    nothingFacts,
    retry: { run: handleRunClick, canRun: !isDisabled },
    activity: runActivity === undefined ? undefined : runActivity,
    failed: stageSlug === "validation" && hasError ? true : undefined,
    enabled: !hideRunButton && hold.status !== "finished",
  })
  const shownOutcome = failOn && !runActive ? stageOutcome.outcome : null
  // Lab `failview` a/b: what a re-run resets goes in the lock line, not in an amber box.
  const resetNames = needsConfirmation ? listFormat(i18n.locale, downstreamAffected.map((slug) => getStageLabelI18n(slug))) : null
  const publishedLine = useResultLine(stageSlug)
  const resultLine = publishedLine ?? t`${stageName} finished`
  useRunEnd(stageSlug, hold.status, publishedLine, slotRef)
  const outcome = RUN_OUTCOME_LABELS[stageSlug]
  const defaultRunLabel = runVerb === "outcome" && outcome ? i18n._(outcome) : t`Run ${stageName}`
  const runButton = isRunning ? (
    <Button
      onClick={() => cancelRun()}
      disabled={isCancelling}
      className={cn(
        "h-10 border-0 px-5 font-medium text-white min-[2400px]:h-11 min-[2400px]:text-[15px]",
        pressable,
        "bg-red-500 hover:bg-red-700 disabled:cursor-default disabled:opacity-60",
      )}
    >
      {isCancelling ? (
        <>
          <Loader2 className="mr-2 size-4 animate-spin motion-reduce:animate-none" />
          <Trans>Cancelling...</Trans>
        </>
      ) : (
        <>
          <X className="mr-2 size-5" />
          <Trans>Cancel</Trans>
        </>
      )}
    </Button>
  ) : (
    <Button
      data-run-primary
      onClick={handleRunClick}
      disabled={isDisabled}
      aria-describedby={isDisabled && disabledReason ? reasonId : undefined}
      style={hasError || isDisabled ? undefined : { background: hex }}
      className={cn(
        "h-10 border-0 px-5 font-medium text-white hover:opacity-90 min-[2400px]:h-11 min-[2400px]:text-[15px]",
        pressable,
        "disabled:cursor-default disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none",
        hasError && TONE_BUTTON[errorTone],
      )}
    >
      <Play className="mr-2 size-4" />
      {hasError ? <Trans>Try again</Trans> : hold.status === "stopped" ? <Trans>Resume</Trans> : isCompleted ? rerunLabel : (runLabel ?? defaultRunLabel)}
    </Button>
  )

  const outcomeRunButton =
    shownOutcome && shownOutcome.action === "run" ? (
      shownOutcome.kind === "setup" ? (
        runButton
      ) : (
        <Button
          data-run-primary
          onClick={handleRunClick}
          disabled={isDisabled}
          style={isDisabled ? undefined : { background: hex }}
          className={cn(
            "h-8 shrink-0 border-0 px-3 text-[12.5px] font-semibold text-white hover:opacity-90 min-[2400px]:h-10 min-[2400px]:text-[14px]",
            pressable,
            "disabled:cursor-default disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100",
          )}
        >
          <Play className="mr-1.5 size-3.5" />
          {shownOutcome.runText ?? rerunLabel}
        </Button>
      )
    ) : undefined

  const StageIcon = stage?.icon
  const pageCount = kept.pageCount || kept.pages.length
  const defaultCost = usesAi(stageSlug)
    ? pageCount > 0
      ? t`Uses AI · Usually a few minutes for ${plural(pageCount, { one: "# page", other: "# pages" })} · You can review and edit everything after`
      : t`Uses AI · You can review and edit everything after`
    : stageSlug === "sign-language"
      ? t`No AI · You add the videos yourself`
      : t`No AI · Usually under a minute`
  const costText = costNote ?? (showsCostLine(stageSlug) ? defaultCost : null)
  const costLine =
    costText && costPlacement !== "off" ? (
      <p
        className={cn(
          "flex items-center gap-1.5 text-muted-foreground",
          costPlacement === "line" ? "text-[12px] min-[2400px]:text-[14px]" : "text-[11.5px] min-[2400px]:text-[13px]",
        )}
      >
        {usesAi(stageSlug) && <Sparkles aria-hidden className="size-3 shrink-0" style={{ color: hex }} />}
        <span>{costText}</span>
      </p>
    ) : null
  const savedTick =
    savedFeedback !== "off" ? (
      <span
        role="status"
        className={cn(
          "ml-auto flex items-center gap-1 text-[12px] font-medium text-muted-foreground transition-opacity duration-300 motion-reduce:transition-none",
          justSaved ? "opacity-100" : "opacity-0",
        )}
      >
        {justSaved && (
          <>
            <Check aria-hidden className="size-3.5 text-emerald-600 dark:text-emerald-400" strokeWidth={2.6} />
            <Trans>Saved</Trans>
          </>
        )}
      </span>
    ) : null
  const heading = title ? (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3.5">
        {StageIcon && (
          <span
            className="grid size-11 shrink-0 place-items-center rounded-xl text-white animate-in fade-in zoom-in-95 duration-300 motion-reduce:animate-none"
            style={{ background: hex, boxShadow: `0 10px 24px -12px ${hex}` }}
          >
            <StageIcon className="size-5.5" strokeWidth={2.1} />
          </span>
        )}
        <h2 className="text-[26px] font-semibold leading-tight tracking-tight text-foreground min-[2400px]:text-[30px]">{title}</h2>
        {savedTick}
      </div>
      {description && <p className="text-[14px] leading-relaxed text-muted-foreground min-[2400px]:text-[16px]">{description}</p>}
      {costPlacement === "line" && costLine}
    </div>
  ) : null
  const showReason = isDisabled && !isRunning && !!disabledReason
  const notices = (
    <>
      {BOOK_LEVEL_STAGES.has(stageSlug as StageName) && <PartialMergeNotice bookLabel={bookLabel} />}
      {/* Lab `failview` a/b: no notice pushed in above the run slot; the outcome is in the slot. */}
      {!failOn && notice}
    </>
  )
  const advancedLink = (
    <Link
      to="/pipeline/$label/$step/settings"
      params={{ label: bookLabel, step: stageSlug }}
      search={settingsLinkFrom(stageSlug)}
      className="flex items-center gap-1.5 rounded-sm text-sm font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-[color:var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <Settings className="size-3.5" />
      <Trans>Advanced settings</Trans>
    </Link>
  )
  // F19: when something before running is missing, say so right under the run button (the full
  // checklist is at the end of the column, often below the fold); the line jumps to it.
  const checklist = checklistItems(beforeRun)
  const unmet = checklist.filter((item) => !item.met)
  const readyLine =
    !isRunning && unmet.length > 0 ? (
      <button
        type="button"
        onClick={() => {
          const target = document.getElementById(checklistId)
          target?.scrollIntoView({ block: "nearest", behavior: "smooth" })
          target?.focus({ preventScroll: true })
        }}
        className="flex min-w-0 items-center gap-1.5 self-start rounded-sm text-left text-[11.5px] leading-snug text-foreground/80 underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-[color:var(--ring)] focus-visible:outline-none min-[2400px]:text-[13px]"
      >
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-amber-500" />
        <span className="truncate">
          {t`${checklist.length - unmet.length} of ${checklist.length} ready`} · <Trans>Not yet:</Trans> {unmet[0].label}
        </span>
      </button>
    ) : null
  const reasonLine =
    showReason || readyLine || (costPlacement === "button" && costLine) ? (
      <div className="flex flex-col gap-1.5">
        {costPlacement === "button" && costLine}
        {readyLine}
        {showReason && (
          // The reason and the AI-access action are always two rows, whatever the text length.
          <div className="flex flex-col items-start gap-1.5">
            <p id={reasonId} className="text-[11.5px] leading-snug text-foreground/75 min-[2400px]:text-[13px]">{disabledReason}</p>
            {aiLink}
          </div>
        )}
      </div>
    ) : null

  const meterProgress = progress && progress.phase !== "idle" ? progress : null
  const runSlot = !runOn && !failOn ? undefined : (
    <div ref={slotRef}>
      {runActive && meterProgress ? (
        <RunMeter label={bookLabel} progress={meterProgress} shape="slot" onCancel={cancelRun} autoFocus />
      ) : hold.status === "finished" ? (
        // R12: a run that just finished shows its result; nothing else takes the slot.
        <RunFinishedPanel label={bookLabel} slug={stageSlug} hex={hex} result={resultLine} onReview={hold.dismiss} />
      ) : shownOutcome ? (
        <OutcomeNotice
          outcome={shownOutcome}
          shape="slot"
          hex={hex}
          runButton={outcomeRunButton}
          runLabel={runLabel ?? defaultRunLabel}
          others={stageOutcome.others}
        />
      ) : hideRunButton ? (
        leadNote ? <p className="flex min-h-[88px] items-center text-[13px] leading-relaxed text-foreground/80 min-[2400px]:text-[15px]">{leadNote}</p> : null
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {runButton}
            {!runActive && isStepSettingsSlug(stageSlug) ? advancedLink : null}
          </div>
          {reasonLine}
        </div>
      )}
    </div>
  )

  return (
    <div className="@container/landing h-full w-full" style={accentStyle}>
      <NrOutcomeContext.Provider value={{ outcome: shownOutcome, view: failview }}>
      <StepLandingLayout
        runSlot={runSlot}
        lock={runActive ? <Trans>Settings used for this run. They unlock when it finishes.</Trans> : (shownOutcome?.lock ?? (failOn && resetNames ? t`Running again resets ${resetNames}.` : null))}
        settingsLocked={runActive}
        heading={heading}
        notices={notices}
        settings={children}
        beforeRun={
          beforeRun ? (
            <div id={checklistId} tabIndex={-1} className="rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--ring)]">
              {beforeRun}
            </div>
          ) : null
        }
        footer={<WhatHappensNext stageSlug={stageSlug} />}
        action={hideRunButton ? (leadNote ? <p className="text-[13px] leading-relaxed text-foreground/80">{leadNote}</p> : null) : runButton}
        reason={hideRunButton ? null : reasonLine}
        advanced={isStepSettingsSlug(stageSlug) ? advancedLink : null}
        canvas={canvas}
      />
      </NrOutcomeContext.Provider>

      <CascadeResetDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        affectedStages={downstreamAffected}
        headerStageSlug={stageSlug}
        title={<Trans>Re-run {getStageLabelI18n(stageSlug)}?</Trans>}
        description={
          <Trans>
            The completed stages below will be reset and need to run again before
            final outputs are available.
          </Trans>
        }
        confirmLabel={rerunLabel}
        confirmColorClass={confirmFill}
        onConfirm={() => {
          setConfirmOpen(false)
          startRun()
        }}
      />

      {runWarning && (
        <RunWarningDialog
          open={warnOpen}
          onOpenChange={setWarnOpen}
          title={runWarning.title}
          description={runWarning.description}
          confirmLabel={runWarning.confirmLabel}
          confirmColorClass={confirmFill}
          onConfirm={() => {
            setWarnOpen(false)
            proceedRun()
          }}
        />
      )}
    </div>
  )
}

interface ChecklistItem {
  key: string
  met: boolean
  label: ReactNode
}

/** The items of the `<PreRunChecklist items={…} />` passed as `beforeRun`, for the one-line summary. */
function checklistItems(beforeRun: ReactNode): ChecklistItem[] {
  if (!isValidElement<{ items?: unknown }>(beforeRun)) return []
  const items = beforeRun.props.items
  return Array.isArray(items) ? (items as ChecklistItem[]) : []
}

/** F18: the quiet footer that ends the settings column — what the stage makes and where to review it. */
function WhatHappensNext({ stageSlug }: { stageSlug: string }) {
  const { i18n } = useLingui()
  const text = WHAT_HAPPENS_NEXT[stageSlug]
  if (!text) return null
  return (
    <section className="flex flex-col gap-1 rounded-xl border border-dashed px-3.5 py-3">
      <h2 className="text-[12px] font-semibold text-foreground min-[2400px]:text-[14px]">
        <Trans>What happens next</Trans>
      </h2>
      <p className="text-[12px] leading-relaxed text-muted-foreground min-[2400px]:text-[14px]">{i18n._(text)}</p>
    </section>
  )
}

function listFormat(locale: string, names: string[]): string {
  try {
    return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(names)
  } catch {
    return names.join(", ")
  }
}
