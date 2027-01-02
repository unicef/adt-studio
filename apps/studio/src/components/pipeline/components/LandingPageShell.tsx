import { type RunStagesOptions } from "@/api/client"
import { useState, type ComponentProps, type CSSProperties, type ReactNode } from "react"
import { Link } from "@tanstack/react-router"
import { Play, Loader2, Settings, X } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { useBookRun } from "@/hooks/use-book-run"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { PreviewShell } from "@/components/wizard/core/previews/PreviewShell"
import { useDownstreamWithOutput } from "@/hooks/use-downstream-with-output"
import { BOOK_LEVEL_STAGES, type StageName } from "@adt/types"
import { PartialMergeNotice } from "@/components/parts/PartialMergeNotice"
import { useStageRunConfirmation } from "./use-stage-run-confirmation"
import { RunWarningDialog } from "./RunWarningDialog"
import { MissingKeyNotice } from "./MissingKeyNotice"

export function LandingPageShell(props: ComponentProps<typeof LandingPageContent>) {
  // Consent belongs to one book and stage. Remount its entire lifecycle on a
  // scope change, including history jumps and returning to a previous scope.
  return <LandingPageContent key={JSON.stringify([props.bookLabel, props.stageSlug, props.confirmationStageSlug])} {...props} />
}

function LandingPageContent({
  bookLabel,
  stageSlug,
  confirmationStageSlug = stageSlug,
  settingsTab = "general",
  colorClass,
  accentColor,
  accentColorSoft,
  errorColorClass = "bg-red-600 hover:bg-red-700",
  isRunning,
  isCompleted,
  hasError,
  canRun,
  extraDisabled = false,
  disabledReason,
  requiresProvider = false,
  runLabel,
  rerunLabel,
  secondaryAction,
  previewLabel,
  previewBodyClassName,
  onRun,
  preview,
  runWarning,
  hideRunButton = false,
  hideAdvancedSettings = false,
  hideFooter = false,
  children,
}: {
  bookLabel: string
  stageSlug: string
  /** A combined run may include protected Sectioning before the visible stage. */
  confirmationStageSlug?: string
  settingsTab?: string
  colorClass: string
  accentColor?: string
  accentColorSoft?: string
  errorColorClass?: string
  isRunning: boolean
  isCompleted: boolean
  hasError: boolean
  canRun: boolean
  extraDisabled?: boolean
  disabledReason?: ReactNode
  /** Show the missing-provider notice at the top when no AI provider is connected. */
  requiresProvider?: boolean
  runLabel: ReactNode
  rerunLabel: ReactNode
  /** A second way to run the stage, shown beside the run button while nothing
   * is running (Extract: replace, when the run button finishes unfinished steps). */
  secondaryAction?: { label: ReactNode; onClick: () => void; disabled?: boolean }
  previewLabel: string
  previewBodyClassName?: string
  onRun: (options?: Pick<RunStagesOptions, "replaceManual" | "protectedReplacements" | "storyboardConsent">) => void
  preview: ReactNode
  /**
   * When set, pressing Run first shows an advisory warning modal (e.g. the
   * feature is incompatible with the book's fixed-layout mode). The user can
   * cancel or proceed. Omit/leave null when there's nothing to warn about.
   */
  runWarning?: { title: ReactNode; description: ReactNode } | null
  hideRunButton?: boolean
  hideAdvancedSettings?: boolean
  hideFooter?: boolean
  children: ReactNode
}) {
  const [warnOpen, setWarnOpen] = useState(false)
  const downstreamAffected = useDownstreamWithOutput(stageSlug)
  const { isCancelling, cancelRun } = useBookRun()
  const available = !isRunning && canRun && !extraDisabled && !(confirmationStageSlug === "storyboard" && isCancelling)
  const confirmation = useStageRunConfirmation({
    bookLabel, stage: confirmationStageSlug, available, currentStoryboard: confirmationStageSlug === "storyboard",
    affectedStages: downstreamAffected,
    confirmDownstream: isCompleted && downstreamAffected.length > 0,
    confirmLabel: rerunLabel,
    colorClass: hasError ? errorColorClass : colorClass,
  })

  const accentStyle: CSSProperties = {}
  if (accentColor) {
    ;(accentStyle as Record<string, string>)["--accent-color"] = accentColor
    ;(accentStyle as Record<string, string>)["--ring"] = accentColor
  }
  if (accentColorSoft) {
    ;(accentStyle as Record<string, string>)["--accent-color-soft"] =
      accentColorSoft
  }
  const isDisabled = !available || !!confirmation.disabledReason
  const showTooltip = isDisabled && !isRunning && !!disabledReason

  // Run gates, applied outermost-first: fixed-layout (or other) warning, then
  // the cascade-reset confirmation, then the run itself.
  const proceedRun = () => {
    if (isDisabled) return
    void confirmation.requestRun(options => onRun(options))
  }

  const handleRunClick = () => {
    if (isDisabled) return
    if (runWarning) {
      setWarnOpen(true)
    } else {
      proceedRun()
    }
  }

  const handleWarnConfirm = () => {
    if (!warnOpen) return
    setWarnOpen(false)
    proceedRun()
  }

  const runButton = isRunning ? (
    <Button
      onClick={() => cancelRun()}
      disabled={isCancelling}
      className={cn(
        "h-10 px-5 font-medium text-white transition-[background-color,opacity] border-0",
        "disabled:opacity-60 disabled:cursor-default",
        "bg-red-500 hover:bg-red-700"
      )}
    >
      {isCancelling ? (
        <>
          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
          <Trans>Cancelling...</Trans>
        </>
      ) : (
        <>
          <X className="size-5 mr-2" />
          <Trans>Cancel</Trans>
        </>
      )}
    </Button>
  ) : (
    <Button
      onClick={handleRunClick}
      disabled={isDisabled}
      className={cn(
        "h-10 px-5 font-medium text-white transition-[background-color,opacity] border-0",
        "disabled:opacity-50 disabled:cursor-default",
        hasError ? errorColorClass : colorClass
      )}
    >
      <Play className="w-4 h-4 mr-2" />
      {isCompleted || hasError ? rerunLabel : runLabel}
    </Button>
  )

  return (
    <div
      className="flex h-full overflow-hidden gap-[10px]"
      style={accentStyle}
    >
      <aside className="flex flex-col w-[480px] shrink-0 overflow-hidden border-r border-gray-200">
        <div className="flex flex-col gap-6 px-8 pt-8 pb-4 flex-1 overflow-y-auto">
          {BOOK_LEVEL_STAGES.has(stageSlug as StageName) && (
            <PartialMergeNotice bookLabel={bookLabel} />
          )}
          {requiresProvider && <MissingKeyNotice bookLabel={bookLabel} />}
          {children}
          {confirmation.notice}
        </div>

        {!hideFooter && (
          <div
            className={cn(
              "shrink-0 border-t border-[#e5e5e5] px-6 py-4 flex items-center justify-between",
              // Two buttons may not fit beside the settings link: they move to their own row.
              secondaryAction && "flex-wrap gap-x-4 gap-y-3",
            )}
          >
            {!hideAdvancedSettings ? (
              <Link
                to="/books/$label/$step/settings"
                params={{ label: bookLabel, step: stageSlug }}
                search={{ tab: settingsTab }}
                className={cn("flex items-center gap-1.5 text-sm font-medium text-[#737373] hover:text-[#0a0a0a] transition-colors", secondaryAction && "whitespace-nowrap")}
              >
                <Settings className="w-3.5 h-3.5" />
                <Trans context="stage footer link">Advanced Settings</Trans>
              </Link>
            ) : (
              <span />
            )}

            <div
              className={cn(
                "transition-all duration-200 ease-out",
                secondaryAction && "ml-auto",
                hideRunButton
                  ? "pointer-events-none translate-y-1 opacity-0"
                  : "translate-y-0 opacity-100",
              )}
              inert={hideRunButton || undefined}
            >
              <div className="flex items-center gap-2">
                {secondaryAction && !isRunning && (
                  <Button
                    variant="outline"
                    onClick={secondaryAction.onClick}
                    disabled={secondaryAction.disabled}
                    className="h-10 px-4 font-medium"
                  >
                    {secondaryAction.label}
                  </Button>
                )}
                {showTooltip ? (
                  <TooltipProvider delayDuration={150}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span tabIndex={0} className="inline-flex cursor-help">
                          <span className="pointer-events-none">{runButton}</span>
                        </span>
                      </TooltipTrigger>
                      <TooltipContent side="top" align="end" className="max-w-[260px] text-center">
                        {disabledReason}
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                ) : (
                  runButton
                )}
              </div>
            </div>
          </div>
        )}
      </aside>

      <main className="flex-1 flex items-center justify-center overflow-auto p-8">
        <div className="aspect-[650/812] h-full max-h-[700px] w-auto shrink-0">
          <PreviewShell label={previewLabel} className="h-full w-full" bodyClassName={previewBodyClassName ?? ""}>
            {preview}
          </PreviewShell>
        </div>
      </main>

      {confirmation.dialog}

      {runWarning && (
        <RunWarningDialog
          open={warnOpen}
          onOpenChange={setWarnOpen}
          title={runWarning.title}
          description={runWarning.description}
          confirmColorClass={hasError ? errorColorClass : colorClass}
          onConfirm={handleWarnConfirm}
        />
      )}
    </div>
  )
}
