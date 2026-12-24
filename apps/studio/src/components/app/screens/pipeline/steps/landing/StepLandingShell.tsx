import { isValidElement, useId, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { Check, Loader2, Play, Settings, X, type LucideIcon } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { BOOK_LEVEL_STAGES, type StageName } from "@adt/types"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { LandingStageContext } from "./landingStage"
import { RejectedKeyBanner } from "@/components/key-prompt/KeyPrompt"
import { PartialMergeNotice } from "@/components/parts/PartialMergeNotice"
import { CascadeResetDialog } from "@/components/pipeline/components/CascadeResetDialog"
import { RunWarningDialog } from "@/components/pipeline/components/RunWarningDialog"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { STAGES } from "@/components/pipeline/stage-config"
import { useBookRun } from "@/hooks/use-book-run"
import { useDownstreamWithOutput } from "@/hooks/use-downstream-with-output"
import { cn } from "@/lib/utils"
import { tint } from "@/components/app/screens/pipeline/shared/tint"
import { Link } from "@tanstack/react-router"
import { StepLandingLayout } from "./StepLandingLayout"
import { ChoicesPanel } from "./ChoicesPanel"
import { useConfigDraft } from "@/hooks/config-draft"
import { isStepSettingsSlug } from "@/components/app/screens/pipeline/settings/slugs"
import { useStageError } from "../shared/RunErrorNotice"
import { useDescribeProblem, type ProblemStage } from "../shared/problems/useDescribeProblem"
import { TONE_BUTTON } from "@/components/ui/notice-tone"
import { problemTone } from "../shared/problems/problemTone"
import { useBookRejectedTextProvider } from "@/hooks/use-api-key"
import { useConnectProvider } from "@/hooks/use-connect-provider"
import { useRecentlySaved } from "@/hooks/use-persist-config"
import { useKeptSections } from "./book-canvas/useKeptSections"
import { RUN_OUTCOME_LABELS, runsOnTextProvider, showsCostLine, usesAi } from "./stageFacts"
import { settingsLinkFrom } from "@/components/app/screens/pipeline/book-settings/settingsFrom"
import { stepSearchOf, validateStepSettingsSearch } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/settingsSearch"
import type { RunStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { RunMeter } from "@/components/app/screens/pipeline/runs/view/RunMeter"
import { RunFinishedPanel } from "@/components/app/screens/pipeline/runs/view/RunFinished"
import { useRunProgress } from "@/components/app/screens/pipeline/runs/view/useRunProgress"
import { stageStateKey } from "@/components/app/screens/pipeline/shared/stageMemory"
import { markRunStartedHere, useArmRunHold, useResultLine } from "@/components/app/screens/pipeline/runs/view/useRunHold"
import { useRunEnd } from "@/components/app/screens/pipeline/runs/view/useRunEnd"
import { useManualWorkCheck } from "@/components/app/screens/pipeline/runs/ProtectedRunConsent"
import { useStageOutcome } from "@/components/app/screens/pipeline/outcome/useStageOutcome"
import { OutcomeNotice } from "@/components/app/screens/pipeline/outcome/OutcomeNotice"
import type { NothingFacts } from "@/components/app/screens/pipeline/outcome/nothingFound"
import { NrOutcomeContext } from "./nr-canvas/outcomeModel"
import { readableFill } from "@/components/app/screens/pipeline/shared/readableFill"

export interface StepLandingShellProps {
  bookLabel: string
  stageSlug: string
  isRunning: boolean
  isCompleted: boolean
  hasError: boolean
  canRun: boolean
  extraDisabled?: boolean
  disabledReason?: ReactNode
  /** Defaults to the stage's outcome verb ("Describe pictures") or "Run {stage}". */
  runLabel?: ReactNode
  /** Replaces the default cost/time line (e.g. when it depends on a setting). */
  costNote?: ReactNode
  rerunLabel: ReactNode
  onRun: () => void
  runWarning?: { title: ReactNode; description: ReactNode; confirmLabel?: ReactNode } | null
  hideRunButton?: boolean
  /** With no run button (Sign language): the one line that says what to do first, in the run slot. */
  leadNote?: ReactNode
  /** A step that doesn't run (Sign language): its own footer button and status line instead of the run. */
  footerAction?: { label: ReactNode; icon: LucideIcon; onClick: () => void; disabled?: boolean; status: ReactNode }
  /** The run button's icon (default Play; Accessibility check uses an arrow). */
  runIcon?: LucideIcon
  beforeRun?: ReactNode
  title?: ReactNode
  description?: ReactNode
  notice?: ReactNode
  canvas: ReactNode
  children: ReactNode
  /** The run's activity when it is not a pipeline stage of the same slug (Accessibility check runs as a task). */
  runActivity?: RunStageActivity | null
  /** Facts for the "ran, found nothing" copy: the settings this run used. */
  nothingFacts?: Partial<NothingFacts>
  /** In Settings, above the choices: why the step can't run again. */
  choicesAlert?: ReactNode
}

/** The step's colour as small text on the start page (the option that is picked): readable in both themes. */
// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const ACCENT_INK = "[--accent-ink:color-mix(in_oklab,var(--accent-color)_76%,black)] dark:[--accent-ink:color-mix(in_oklab,var(--accent-color)_62%,white)]"

/** A step's start page. In the step's Settings window (a settings draft) it is only its choices. */
export function StepLandingShell(props: StepLandingShellProps) {
  const inSettings = useConfigDraft(props.bookLabel) !== null
  if (!inSettings) return <StartPage {...props} />
  return (
    <ChoicesPanel stageSlug={props.stageSlug} isRunning={props.isRunning} alert={props.choicesAlert} accentInk={ACCENT_INK}>
      {props.children}
    </ChoicesPanel>
  )
}

function StartPage({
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
  footerAction,
  runIcon: RunIcon = Play,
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
  const justSaved = useRecentlySaved(bookLabel)
  const kept = useKeptSections(bookLabel)
  const rejected = useBookRejectedTextProvider(bookLabel)
  const updateKey = useConnectProvider(rejected ? { providerId: rejected.providerId } : {})
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [warnOpen, setWarnOpen] = useState(false)
  const downstreamAffected = useDownstreamWithOutput(stageSlug)
  const hasManualWork = useManualWorkCheck()
  const needsConfirmation = isCompleted && downstreamAffected.length > 0
  const { isCancelling, cancelRun, stageState } = useBookRun()
  // The run slot keeps one 88 px box through not run → running → done.
  const progress = useRunProgress(stageSlug, runActivity)
  const runActive = ((!!progress && progress.phase !== "idle") || isRunning)
  const hold = useArmRunHold(stageSlug, runActive, true, isCompleted || stageState(stageStateKey(stageSlug)) === "done")
  const slotRef = useRef<HTMLDivElement>(null)
  const reasonId = useId()
  const stage = STAGES.find((s) => s.slug === stageSlug)
  const hex = stage?.hex ?? "#4b5563"
  const fill = readableFill(hex)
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

  const startRun = () => {
    markRunStartedHere(runActivity?.slug ?? stageSlug)
    markRunStartedHere(stageSlug)
    onRun()
  }

  // One dialog per run: with saved manual work at stake develop's consent asks (and lists what needs attention).
  const proceedRun = async () => {
    if (needsConfirmation && !(await hasManualWork(stageSlug))) {
      setConfirmOpen(true)
    } else {
      startRun()
    }
  }

  const handleRunClick = () => {
    if (runWarning) {
      setWarnOpen(true)
    } else {
      void proceedRun()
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
  const shownOutcome = !runActive ? stageOutcome.outcome : null
  // What a re-run resets goes in the lock line, not in an amber box.
  const resetNames = needsConfirmation ? listFormat(i18n.locale, downstreamAffected.map((slug) => getStageLabelI18n(slug))) : null
  const publishedLine = useResultLine(stageSlug)
  const resultLine = publishedLine ?? t`${stageName} finished`
  useRunEnd(stageSlug, hold.status, publishedLine, slotRef)
  const outcome = RUN_OUTCOME_LABELS[stageSlug]
  const defaultRunLabel = outcome ? i18n._(outcome) : t`Run ${stageName}`
  const runButton = isRunning ? (
    <Button
      onClick={() => cancelRun()}
      disabled={isCancelling}
      className={cn(
        "h-11 w-full border-0 px-5 text-[14px] font-medium text-white min-[2400px]:h-12 min-[2400px]:text-[15px]",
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
      style={hasError || isDisabled ? undefined : { background: fill }}
      className={cn(
        "h-11 w-full border-0 px-5 text-[14px] font-medium text-white hover:opacity-90 min-[2400px]:h-12 min-[2400px]:text-[15px]",
        pressable,
        "disabled:cursor-default disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none",
        hasError && TONE_BUTTON[errorTone],
      )}
    >
      <RunIcon className="mr-2 size-4" />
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
          style={isDisabled ? undefined : { background: fill }}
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
      ? t`Uses AI · a few minutes for ${plural(pageCount, { one: "# page", other: "# pages" })}`
      : t`Uses AI`
    : stageSlug === "extract"
      ? t`No AI for text · usually under a minute`
      : stageSlug === "sign-language"
        ? t`No AI · you add the videos yourself`
        : t`No AI · usually under a minute`
  const costText = costNote ?? (showsCostLine(stageSlug) ? defaultCost : null)
  const savedTick = (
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
    )
  // Sidebar A (not-run build spec): icon tile and title, one line under them; the gear sits top-right.
  const heading = title ? (
    <div className="flex flex-col gap-2 pr-11">
      <div className="flex min-w-0 items-center gap-3.5">
        {StageIcon && (
          <span
            className="grid size-11 shrink-0 place-items-center rounded-xl text-white"
            style={{ background: hex, boxShadow: `0 10px 24px -12px ${hex}` }}
          >
            <StageIcon className="size-5.5" strokeWidth={2.1} />
          </span>
        )}
        <h2 className="min-w-0 truncate text-[24px] leading-8 font-semibold tracking-tight text-foreground min-[2400px]:text-[28px] min-[2400px]:leading-9">{title}</h2>
        {savedTick}
      </div>
      {description && <p className="line-clamp-2 text-[14px] leading-5 text-muted-foreground min-[2400px]:text-[16px] min-[2400px]:leading-6">{description}</p>}
    </div>
  ) : null
  const notices = (
    <>
      {/* Develop's banner: said before the run, which this key would only fail. */}
      {rejected && runsOnTextProvider(stageSlug) && !runActive && (
        <RejectedKeyBanner providerId={rejected.providerId} name={rejected.displayName} onUpdate={updateKey} />
      )}
      {BOOK_LEVEL_STAGES.has(stageSlug as StageName) && <PartialMergeNotice bookLabel={bookLabel} />}
      {/* No notice pushed in above the run slot; the outcome is in the slot. */}
    </>
  )
  const advancedLabel = t`Advanced settings`
  const advancedLink = (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          to="/pipeline/$label/$step/settings"
          params={{ label: bookLabel, step: stageSlug }}
          search={(previous: Record<string, unknown>) => ({
            ...stepSearchOf(validateStepSettingsSearch(previous)),
            ...settingsLinkFrom(stageSlug),
          })}
          aria-label={advancedLabel}
          className="grid size-8 place-items-center rounded-lg border bg-background text-muted-foreground transition-colors duration-150 outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-[color:var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <Settings aria-hidden className="size-4" />
        </Link>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        {advancedLabel}
      </TooltipContent>
    </Tooltip>
  )
  // The footer's one status line: what is missing and what comes next, or "Ready" and what the run costs.
  const checklist = checklistItems(beforeRun)
  const unmet = checklist.filter((item) => !item.met)
  const showReason = isDisabled && !isRunning && !!disabledReason
  const statusLine = showReason ? (
    <span id={reasonId}>{disabledReason}</span>
  ) : !isRunning && unmet.length > 0 ? (
    <Trans>Not ready yet: {unmet[0].label}</Trans>
  ) : costText ? (
    <Trans>Ready · {costText}</Trans>
  ) : (
    <Trans>Ready</Trans>
  )
  const meterProgress = progress && progress.phase !== "idle" ? progress : null
  const runSlot = (
    <div ref={slotRef}>
      {runActive && meterProgress ? (
        <RunMeter label={bookLabel} progress={meterProgress} shape="slot" onCancel={cancelRun} autoFocus />
      ) : hold.status === "finished" ? (
        // R12: a run that just finished shows its result; nothing else takes the slot.
        <RunFinishedPanel slug={stageSlug} hex={hex} result={resultLine} onReview={hold.dismiss} />
      ) : shownOutcome ? (
        <OutcomeNotice
          outcome={shownOutcome}
          shape="slot"
          hex={hex}
          runButton={outcomeRunButton}
          runLabel={runLabel ?? defaultRunLabel}
          others={stageOutcome.others}
        />
      ) : footerAction ? (
        <div className="flex h-[88px] flex-col gap-2.5">
          <Button
            onClick={footerAction.onClick}
            disabled={footerAction.disabled}
            style={footerAction.disabled ? undefined : { background: fill }}
            className={cn(
              "h-11 w-full border-0 px-5 text-[14px] font-medium text-white hover:opacity-90 min-[2400px]:h-12 min-[2400px]:text-[15px]",
              pressable,
              "disabled:cursor-default disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100",
            )}
          >
            <footerAction.icon className="mr-2 size-4" />
            {footerAction.label}
          </Button>
          <p className="truncate text-center text-[13px] leading-[18px] text-muted-foreground min-[2400px]:text-[15px] min-[2400px]:leading-[22px]">{footerAction.status}</p>
        </div>
      ) : hideRunButton ? (
        leadNote ? <p className="flex h-[88px] items-center justify-center text-center text-[13px] leading-[18px] text-muted-foreground min-[2400px]:text-[15px] min-[2400px]:leading-[22px]">{leadNote}</p> : null
      ) : (
        <div className="flex h-[88px] flex-col gap-2.5">
          {runButton}
          <p className="truncate text-center text-[13px] leading-[18px] text-muted-foreground min-[2400px]:text-[15px] min-[2400px]:leading-[22px]">{statusLine}</p>
        </div>
      )}
    </div>
  )

  return (
    <div className={cn("@container/landing h-full w-full", ACCENT_INK)} style={accentStyle}>
      <LandingStageContext.Provider value={stageSlug}>
      <NrOutcomeContext.Provider value={{ outcome: shownOutcome, view: "a" }}>
      <StepLandingLayout
        runSlot={runSlot}
        lock={runActive ? <Trans>Settings used for this run. They unlock when it finishes.</Trans> : (shownOutcome?.lock ?? (resetNames ? t`Running again resets ${resetNames}.` : null))}
        settingsLocked={runActive}
        heading={heading}
        advanced={isStepSettingsSlug(stageSlug) && !runActive ? advancedLink : null}
        notices={notices}
        settings={children}
        canvas={canvas}
      />
      </NrOutcomeContext.Provider>
      </LandingStageContext.Provider>

      <CascadeResetDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        affectedStages={downstreamAffected}
        headerStageSlug={stageSlug}
        title={<Trans>Re-run {getStageLabelI18n(stageSlug)}?</Trans>}
        description={
          <Trans>
            Review the affected stages after this change.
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
            void proceedRun()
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

function listFormat(locale: string, names: string[]): string {
  try {
    return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(names)
  } catch {
    return names.join(", ")
  }
}
