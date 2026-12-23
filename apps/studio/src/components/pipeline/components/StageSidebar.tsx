import { useState, useEffect, useRef, useCallback, useMemo, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Link, useMatchRoute, useNavigate, useSearch } from "@tanstack/react-router"
import { Trans } from "@lingui/react/macro"
import {
  AlertCircle,
  Info,
  Loader2,
  RotateCcw,
  Settings,
  TriangleAlert,
  X,
} from "lucide-react"
import { useVirtualizer } from "@tanstack/react-virtual"
import { cn } from "@/lib/utils"
import { useLingui } from "@lingui/react"
import { msg, plural, select } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/sonner"
import { useBookRun } from "@/hooks/use-book-run"
import { useAccessibilityAssessment } from "@/hooks/use-debug"
import { useBookTasks } from "@/hooks/use-book-tasks"
import { useOutputSummary } from "@/hooks/use-outputs"
import { useResetStageAttentionCollapseAtZero } from "@/hooks/use-stage-attention-collapse"
import { StageOutputStatus } from "./StageOutputStatus"
import { useDirtyTabsForStage } from "@/hooks/use-settings-dirty-tabs"
import { getSettingsTabs } from "../settings-tabs"
import { OVERVIEW_STAGE_SLUGS } from "../settings-routing"
import { useBook, usePackageAdtStatus } from "@/hooks/use-books"
import { useSignLanguageVideos } from "@/hooks/use-sign-language-videos"
import { useSourceAssessment } from "@/hooks/use-source-assessment"
import { sourceSidebarMark } from "@/lib/source-assessment-view"
import { publicationLifecycle, useBookPublication } from "@/hooks/use-book-publication"
import { useFeedbackBadge } from "../../publication-feedback/use-feedback-badge"
import { useNewCommentAlerts } from "../../publication-feedback/use-new-comment-alerts"
import { useShareRunning } from "@/hooks/use-publish-run-notice"
import { StepProgressRing } from "./StepProgressRing"
import { StoryboardIndex } from "./StoryboardIndex"
import { useSectionNav } from "@/routes/books.$label"
import { usePages, usePageImage } from "@/hooks/use-pages"
import {
  STAGES,
  hasStagePages,
  isImportedAdtStageAvailable,
  toCamelLabel,
  type StageGroup,
} from "../stage-config"
import type { TaskInfoResponse } from "@/api/client"
import { getStageLabelI18n, getStepLabelI18n, getStageStatusLabelI18n } from "../pipeline-i18n"
import { ALL_STEP_NAMES, STAGE_ORDER } from "@adt/types"
import { useHasUnsavedChanges } from "./floating-save"
import { useBookRejectedTextProvider } from "@/hooks/use-api-key"
import { providerSelectKey } from "@/i18n/provider-select-key"
import { providerAnchor } from "@/components/app/screens/settings/provider-anchor"
import { cardKeyForProvider } from "@/components/app/screens/settings/providers/cards"

const STAGE_GROUP_LABELS: Record<StageGroup, MessageDescriptor> = {
  convert: msg`Core Pipeline`,
  enhancements: msg`Enhancements`,
  localization: msg`Localization`,
  packaging: msg`Packaging`,
}

const TASK_KIND_LABELS: Record<string, MessageDescriptor> = {
  "package-adt": msg`Packaging`,
  "image-generate": msg`Image Generation`,
  "re-render": msg`Re-render`,
  "ai-edit": msg`AI Edit`,
  "prepare-export": msg`Export`,
  "transcribe-timestamps": msg`Timestamps`,
  "book-summary": msg`Book Summary`,
  "book-outline": msg`Book Outline`,
  "font-assignment": msg`Font Analysis`,
}


export function StageSidebar({
  bookLabel,
  activeStep,
  selectedPageId,
  onSelectPage,
  sectionIndex,
  onSelectSection,
}: {
  bookLabel: string
  activeStep: string
  selectedPageId?: string
  onSelectPage?: (pageId: string | null) => void
  sectionIndex?: number
  onSelectSection?: (index: number) => void
}) {
  const { i18n } = useLingui()
  const matchRoute = useMatchRoute()
  const search = useSearch({ strict: false }) as { tab?: string }
  const { stageState, cancelRun, isCancelling, sourceUpdateStages = [], storyboardCoverage } = useBookRun()
  const { data: accessibilityAssessment } = useAccessibilityAssessment(bookLabel)
  const { data: signLanguageData } = useSignLanguageVideos(bookLabel)
  const { data: packageStatus } = usePackageAdtStatus(bookLabel)
  const { data: book } = useBook(bookLabel)
  const usesImportedHtml = book?.workingSource === "imported-adt"
  /** Sharing is not a pipeline stage, so nothing ticks its disc on its own: a live link is what
   *  "done" means for it. The count beside the disc is reviewer comments still waiting on the
   *  author — a count, never a completion state, so an open thread cannot un-tick the stage. */
  const { data: publicationStatus } = useBookPublication(bookLabel)
  const shared = publicationLifecycle(publicationStatus) === "active"
  const feedback = useFeedbackBadge(bookLabel)
  useNewCommentAlerts(bookLabel)
  const shareRunning = useShareRunning(bookLabel)
  const { tasks } = useBookTasks(bookLabel)
  const outputSummary = useOutputSummary(bookLabel)
  const { data: catalog } = outputSummary
  // The sidebar sees every stage, so a stage that reaches zero while its page
  // is closed still shows its next warnings in full.
  useResetStageAttentionCollapseAtZero(bookLabel, outputSummary, ["running", "queued"].includes(stageState("speech")))
  const activeDirtyTabs = useDirtyTabsForStage(activeStep)
  const { data: sidebarPages } = usePages(bookLabel, { enabled: false })
  // Only the overview and the landing pages carry the key banner, so a key the
  // provider refuses is also flagged on the book's settings cog, which every
  // page of the book shows, and links to that provider's card.
  const rejectedProvider = useBookRejectedTextProvider(bookLabel)
  const rejectedName = rejectedProvider?.displayName ?? ""
  // Lets translations pick the article for the name (pt-BR: "da OpenAI", "do Google").
  const rejectedProviderKey = providerSelectKey(rejectedProvider?.providerId ?? "")
  const bookSettingsLabel = rejectedProvider
    ? i18n._(msg({ comment: "providerKey: openai, anthropic, google, gemini, azure, elevenlabs, custom, ollama, codex, claude_agent. Use it to pick a gendered article.", message: `${select(rejectedProviderKey, { other: `API Key Settings — the ${rejectedName} key was rejected` })}` }))
    : i18n._(msg`API Key Settings`)
  const hasNoTextLayer = (sidebarPages ?? []).some((p) => p.extractionWarning)
  // The Extract entry counts what the source assessment asks the user to check
  // (SPEC-0021). An imported ADT has no PDF to assess, and is not asked about.
  const { data: sourceAssessment } = useSourceAssessment(bookLabel, { enabled: book !== undefined && !usesImportedHtml })
  const sourceMark = sourceSidebarMark(sourceAssessment)
  const sourceMarkLabel = !sourceMark
    ? ""
    : sourceMark.pagesChanged
      ? i18n._(msg`The pages changed after the source assessment`)
      : [
          i18n._(msg({ message: plural(sourceMark.count ?? 0, { one: "# source issue to check", other: "# source issues to check" }) })),
          ...(sourceMark.partialPages === null
            ? []
            : [i18n._(msg({ message: plural(sourceMark.partialPages, { one: "Not fully assessed on # page", other: "Not fully assessed on # pages" }) }))]),
        ].join(". ")
  const noTextLayerLabel = i18n._(
    msg`Some pages have no embedded text layer — text was recovered from the page image. Prefer a text-based PDF.`
  )
  const waitingFeedbackLabel = (count: number) =>
    count === 1
      ? i18n._(msg`1 comment waiting for you`)
      : i18n._(msg`${count} comments waiting for you`)

  const currentState = stageState(activeStep)
  // A stale Storyboard still has its renderings — staleness is a step_runs flag,
  // not a delete. Closing the pages panel on stage status alone took the page
  // list away from a user whose pages were all still there, and with it the way
  // to reach the per-section re-render. Matches the gate in StoryboardIndex.
  const hasRenderings = (sidebarPages ?? []).some((p) => p.hasRendering)
  const stageHasContent =
    currentState === "done" ||
    currentState === "running" ||
    currentState === "error" ||
    (activeStep === "storyboard" && hasRenderings)
  // Quizzes never open a side panel — selection lives in the content header.
  const effectivePagesOpen =
    hasStagePages(activeStep) && stageHasContent && activeStep !== "quizzes"

  const isSettings = !!matchRoute({
    to: "/books/$label/$step/settings",
    params: { label: bookLabel, step: activeStep },
  })
  const activeTab = search.tab ?? "general"

  // The rail collapses (icon-only, hover to expand) only when pages are showing
  // and we're not in settings. Otherwise it's always expanded with labels visible.
  const railCollapsed = effectivePagesOpen && !isSettings
  // When the rail is collapsed, labels/buttons are always in the DOM but clipped
  // by overflow-hidden on the inner panel. This avoids display toggling which
  // would flash before the width transition completes.
  const x = {
    gap:       "gap-2.5",
    showLabel: "inline",
    showFlex:  "flex",
    flex1:     "flex-1",
  }

  const outputComplete = packageStatus?.complete !== false
  const validationCompleted = outputComplete && Boolean(accessibilityAssessment?.assessment)
  const signLanguageCompleted = signLanguageData?.videos?.some((v) => v.sectionId !== null) ?? false
  const previewCompleted = outputComplete && (packageStatus?.hasAdt ?? false)
  const exportCompleted = outputComplete && tasks.some((t) => t.kind === "prepare-export" && t.status === "completed")

  const completionOverrides: Record<string, boolean> = {
    "sign-language": signLanguageCompleted,
    validation: validationCompleted,
    preview: previewCompleted,
    export: exportCompleted,
    publish: shared,
  }

  const stageItems: ReactNode[] = []
  let prevGroup: StageGroup | undefined
  STAGES.forEach((step, index) => {
    const stepGroup = "group" in step ? (step as { group?: StageGroup }).group : undefined
    if (stepGroup && stepGroup !== prevGroup) {
      stageItems.push(
        railCollapsed ? (
          <div
            key={`group-${stepGroup}`}
            className="relative h-[26px] shrink-0 px-3 pt-3 pb-1 overflow-hidden"
            role="presentation"
          >
            {/* Thin divider visible while the rail is collapsed; fades out as
                the rail expands on hover so the label can fade in cleanly. */}
            <span
              aria-hidden
              className="absolute left-1/2 top-[14px] -translate-x-1/2 h-px w-5 bg-muted-foreground/25 transition-opacity duration-150 group-hover/rail:opacity-0"
            />
            <span className="absolute left-3 right-3 top-[10px] whitespace-nowrap text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70 opacity-0 transition-opacity duration-150 delay-150 group-hover/rail:opacity-100">
              {i18n._(STAGE_GROUP_LABELS[stepGroup])}
            </span>
          </div>
        ) : (
          <div
            key={`group-${stepGroup}`}
            className="shrink-0 px-3 pt-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70 truncate"
          >
            {i18n._(STAGE_GROUP_LABELS[stepGroup])}
          </div>
        ),
      )
      prevGroup = stepGroup
    }

    const isActive = step.slug === activeStep
    const Icon = step.icon
    const state = completionOverrides[step.slug] ? "done" : stageState(step.slug)
    const content = catalog?.stages[step.slug]
    // Keep complete expected counts in the read model. Missing output is only
    // attention after the stage's first attempt; Speech also hides it during one.
    const hideMissing = !catalog?.missingStages.some((stage) => stage === step.slug) || (step.slug === "speech" && ["running", "queued"].includes(state))
    const visibleContent = hideMissing ? catalog?.stagesWithoutMissing[step.slug] : content
    const { updates = 0, reviews = 0, warnings = 0, missing = 0 } = visibleContent ?? {}
    const sourceNeedsUpdate = sourceUpdateStages.includes(step.slug)
    const attentionLabel = sourceNeedsUpdate ? i18n._(msg`Generated before your latest edits`) : updates || reviews || warnings || missing
      ? i18n._(msg`Updates: ${updates}. Needs review: ${reviews}. Warnings: ${warnings}. Missing: ${missing}.`)
      : undefined
    const storyboardIncomplete = step.slug === "storyboard" && storyboardCoverage?.complete === false
    const stageCompleted = !sourceNeedsUpdate && !storyboardIncomplete && (visibleContent?.current || (!(updates || missing) && state === "done"))
    // Overview is the stage's landing page, and its Run button. Always keep it:
    // a reset can keep a stage's content (SPEC-0001), and its own view then
    // shows that content instead of the landing page, so hiding Overview would
    // leave no way to re-run the stage. It is the first tab, so re-running
    // stays one click from the gear.
    const showOverviewTab =
      (OVERVIEW_STAGE_SLUGS as readonly string[]).includes(step.slug) ||
      state === "done" ||
      state === "running" ||
      state === "queued"
    const settingsTabs = getSettingsTabs(step.slug, i18n, showOverviewTab)
    const showSubTabs = isActive && isSettings && !!settingsTabs

    const stageNeedsRerun = sourceNeedsUpdate || storyboardIncomplete || updates > 0 || missing > 0
    const activeAttempt = state === "running" || state === "queued"
    /* Sharing isn't a pipeline stage, so its run shows on the ring alone — never as the stage's
       running state, which would offer the pipeline's cancel button for it. */
    const ringState =
      step.slug === "publish" && shareRunning
        ? "running"
        : activeAttempt ? state : stageNeedsRerun || state === "error" ? "idle" : content?.current ? "done" : state

    // "book" is always filled; all other stages fill when their own completion signal is met.
    const iconFilled = step.slug === "book" ? true : stageCompleted

    const stepLabel = step.slug === "book" ? toCamelLabel(bookLabel) : getStageLabelI18n(step.slug)
    const stageNotNeeded = usesImportedHtml && !isImportedAdtStageAvailable(step.slug)

    // Expose stage status to screen readers — the visual ring/color carries it
    // for sighted users, but the link's accessible name must say it too.
    const retainedStoryboardStatus = step.slug === "storyboard" && state === "idle" && hasRenderings
      ? storyboardCoverage?.complete === false ? "needs-update" : "output-available"
      : undefined
    const statusKey = step.slug === "book" ? undefined : activeAttempt || state === "error" ? state : stageNeedsRerun ? "needs-update" : content?.current ? "done" : retainedStoryboardStatus ?? state
    const stepAriaLabel = stageNotNeeded
      ? i18n._(msg`${stepLabel}: not needed for imported ADTs`)
      : statusKey
      ? i18n._(msg`${stepLabel}: ${getStageStatusLabelI18n(statusKey)}`)
      : stepLabel
    const cancelStepLabel = i18n._(msg`Cancel ${stepLabel} step`)

    const nextStep = STAGES[index + 1]
    const nextGroup = nextStep && "group" in nextStep ? (nextStep as { group?: StageGroup }).group : undefined
    const showConnector = index < STAGES.length - 1 && nextGroup === stepGroup

    stageItems.push(
      <div key={step.slug} className="relative">
        {showConnector && (
          <div className="absolute left-[24px] top-[36px] bottom-[-10px] w-0.5 bg-border z-10" />
        )}

        {/* Step row */}
        <div
          className={cn(
            "group/row relative flex items-center py-2 text-sm transition-colors overflow-hidden",
            x.gap,
            isActive
              ? cn(step.color, "text-white font-medium rounded-l-[14px] ml-0.5 pl-2 pr-2.5")
              : "text-muted-foreground hover:text-foreground hover:bg-muted px-2.5"
          )}
        >
          <Link
            to={selectedPageId && hasStagePages(step.slug) ? "/books/$label/$step/$pageId" : "/books/$label/$step"}
            params={selectedPageId && hasStagePages(step.slug)
              ? { label: bookLabel, step: step.slug, pageId: selectedPageId }
              : { label: bookLabel, step: step.slug }}
            className={cn("flex items-center gap-2.5 min-w-7", x.flex1)}
            title={stageNotNeeded ? i18n._(msg`Imported HTML already provides this stage's output`) : stepLabel}
            aria-label={stepAriaLabel}
            aria-current={isActive ? "page" : undefined}
          >
            <div className="relative shrink-0">
              <div
                className={cn(
                  "flex items-center justify-center w-7 h-7 rounded-full transition-colors",
                  iconFilled
                    ? isActive
                      ? "bg-white/20 text-white"
                      : cn(step.color, "text-white")
                    : "bg-muted text-muted-foreground ring-1 ring-border"
                )}
              >
                <Icon className="w-3.5 h-3.5" />
              </div>
              <StepProgressRing size={28} state={ringState} colorClass={isActive ? "bg-white" : step.color} />
              {state === "error" ? (
                <span
                  role="img"
                  aria-label={stepAriaLabel}
                  title={stepAriaLabel}
                  className="absolute -top-1 -right-1 z-20 flex items-center justify-center w-3.5 h-3.5 rounded-full bg-red-600 ring-2 ring-background"
                >
                  <AlertCircle className="w-2.5 h-2.5 text-white" aria-hidden="true" />
                </span>
              ) : step.slug === "book" && rejectedProvider && railCollapsed ? (
                // The settings cog is clipped while the rail is collapsed;
                // mirror its rejected-key dot on the book icon until hover
                // expands the rail.
                <span
                  role="img"
                  aria-label={bookSettingsLabel}
                  title={bookSettingsLabel}
                  className="absolute -top-1 -right-1 z-20 flex items-center justify-center w-3.5 h-3.5 rounded-full bg-red-600 ring-2 ring-background"
                >
                  <AlertCircle className="w-2.5 h-2.5 text-white" aria-hidden="true" />
                </span>
              ) : stageNotNeeded ? (
                <span
                  aria-hidden="true"
                  className="absolute -right-1 -top-1 z-20 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-slate-200 text-slate-700 ring-2 ring-background"
                >
                  <Info className="h-2.5 w-2.5" />
                </span>
              ) : step.slug === "publish" && feedback.unresolvedCount > 0 ? (
                <span
                  role="img"
                  aria-label={waitingFeedbackLabel(feedback.unresolvedCount)}
                  title={waitingFeedbackLabel(feedback.unresolvedCount)}
                  className={cn(
                    "absolute -top-1.5 -right-1.5 z-20 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-bold leading-none tabular-nums text-white ring-2 ring-background duration-200 motion-safe:animate-in motion-safe:zoom-in-50",
                    step.color,
                  )}
                >
                  {feedback.unresolvedCount > 99 ? "99+" : feedback.unresolvedCount}
                </span>
              ) : step.slug === "extract" && sourceMark && sourceMark.count !== null ? (
                // Warnings and criticals; the asterisk marks an assessment that does not cover every page.
                <span
                  role="img"
                  data-source-mark={sourceMark.partialPages === null ? "count" : "partial"}
                  aria-label={sourceMarkLabel}
                  title={sourceMarkLabel}
                  className="absolute -top-1.5 -right-1.5 z-20 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-600 px-1 text-[9px] font-bold leading-none tabular-nums text-white ring-2 ring-background"
                >
                  {sourceMark.count > 99 ? "99+" : sourceMark.count}
                  {sourceMark.partialPages === null ? null : <span aria-hidden="true">*</span>}
                </span>
              ) : step.slug === "extract" && sourceMark?.pagesChanged ? (
                // No count of an assessment whose pages are gone: only that it is out of date.
                <span
                  role="img"
                  data-source-mark="pages-changed"
                  aria-label={sourceMarkLabel}
                  title={sourceMarkLabel}
                  className="absolute -top-1 -right-1 z-20 flex items-center justify-center w-3.5 h-3.5 rounded-full bg-amber-600 ring-2 ring-background"
                >
                  <TriangleAlert className="w-2 h-2 text-white" aria-hidden="true" />
                </span>
              ) : step.slug === "extract" && hasNoTextLayer ? (
                <span
                  role="img"
                  aria-label={noTextLayerLabel}
                  title={noTextLayerLabel}
                  className="absolute -top-1 -right-1 z-20 flex items-center justify-center w-3.5 h-3.5 rounded-full bg-amber-600 ring-2 ring-background"
                >
                  <TriangleAlert className="w-2 h-2 text-white" aria-hidden="true" />
                </span>
              ) : (sourceNeedsUpdate || railCollapsed) && attentionLabel ? (
                // The review button beside the label is clipped while the rail
                // is collapsed; mirror its attention on the icon until hover
                // expands the rail and reveals the button.
                <span
                  role="img"
                  aria-label={attentionLabel}
                  title={attentionLabel}
                  className="absolute -top-1 -right-1 z-20 flex items-center justify-center w-3.5 h-3.5 rounded-full bg-amber-600 ring-2 ring-background"
                >
                  <TriangleAlert className="w-2 h-2 text-white" aria-hidden="true" />
                </span>
              ) : null}
            </div>
            <span className={cn("truncate hidden", x.showLabel)}>
              {stepLabel}
            </span>
            {stageNotNeeded && (
              <span className={cn(
                "hidden shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-slate-600",
                x.showLabel,
              )}>
                <Trans>Not needed</Trans>
              </span>
            )}
          </Link>

          {visibleContent && <StageOutputStatus bookLabel={bookLabel} stage={step.slug} summary={visibleContent} active={isActive} />}

          {state === "running" && (
            <button
              type="button"
              onClick={(event) => {
                event.preventDefault()
                event.stopPropagation()
                if (isCancelling) return
                cancelRun()
                toast.info(i18n._(msg`Cancelling ${stepLabel} step`))
              }}
              disabled={isCancelling}
              title={cancelStepLabel}
              aria-label={cancelStepLabel}
              className={cn(
                "pointer-events-none absolute top-1/2 z-30 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-red-600 text-white opacity-0 shadow-sm ring-2 ring-background transition-opacity focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-red-300 group-hover/row:pointer-events-auto group-hover/row:opacity-100",
                isActive ? "left-2" : "left-2.5",
                isCancelling ? "cursor-default bg-red-500/80" : "cursor-pointer hover:bg-red-700",
              )}
            >
              {isCancelling ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <X className="size-3.5 stroke-3" aria-hidden="true" />
              )}
            </button>
          )}

          {!stageNotNeeded && (step.slug === "book" ? (
            <Link
              to="/books/$label/$step/settings"
              params={{ label: bookLabel, step: step.slug }}
              search={{ tab: "general" }}
              {...(rejectedProvider
                ? { hash: providerAnchor(cardKeyForProvider(rejectedProvider.providerId)), "aria-label": bookSettingsLabel }
                : {})}
              title={bookSettingsLabel}
              className={cn(
                "relative shrink-0 inline-flex items-center justify-center w-6 h-6 rounded-full transition-colors",
                isActive
                  ? "text-white/60 hover:text-white hover:bg-white/20"
                  : rejectedProvider
                    ? "text-muted-foreground hover:text-foreground hover:bg-muted-foreground/20"
                    : "opacity-0 group-hover/row:opacity-100 text-muted-foreground/50 group-hover/row:bg-muted hover:text-foreground hover:bg-muted-foreground/20"
              )}
            >
              <Settings className="w-3.5 h-3.5" />
              {/* A dot, as on the app's Settings link: one thing waiting, on the card the link opens. */}
              {rejectedProvider && (
                <span
                  data-rejected-key-dot
                  aria-hidden
                  className="absolute right-0.5 top-0.5 size-2 rounded-full bg-red-500 ring-2 ring-background motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:duration-300"
                />
              )}
            </Link>
          ) : settingsTabs ? (
            <Link
              to="/books/$label/$step/settings"
              params={{ label: bookLabel, step: step.slug }}
              search={{ tab: settingsTabs[0].key }}
              title={`${stepLabel} ${i18n._(msg`Settings`)}`}
              className={cn(
                "shrink-0 inline-flex items-center justify-center w-6 h-6 rounded-full transition-colors ",
                isActive
                  ? "text-white/60 hover:text-white hover:bg-white/20"
                  : "opacity-0 group-hover/row:opacity-100 text-muted-foreground/50 group-hover/row:bg-muted hover:text-foreground hover:bg-muted-foreground/20"
              )}
            >
              <Settings className="w-3.5 h-3.5" />
            </Link>
          ) : step.slug === "preview" ? (
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent("adt:repackage"))}
              title={i18n._(msg`Re-package ADT`)}
              className={cn(
                "shrink-0 inline-flex items-center justify-center w-6 h-6 rounded-full transition-colors cursor-pointer",
                isActive
                  ? "text-white/60 hover:text-white hover:bg-white/20"
                  : "opacity-0 group-hover/row:opacity-100 text-muted-foreground/50 group-hover/row:bg-muted hover:text-foreground hover:bg-muted-foreground/20"
              )}
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          ) : null)}
        </div>

        {/* Settings sub-tabs */}
        {showSubTabs && (
          <div className={cn("ml-[42px] mr-2 mt-0.5 mb-1 flex-col gap-0.5 hidden", x.showFlex)}>
            {settingsTabs!.map((tab) => (
              <Button
                key={tab.key}
                variant="ghost"
                size="sm"
                asChild
                className={cn(
                  "h-auto justify-start rounded text-xs px-2 py-1 whitespace-nowrap",
                  activeTab === tab.key
                    ? cn(step.textColor, "font-medium", step.bgLight)
                    : "font-normal text-muted-foreground hover:text-foreground hover:bg-muted/50"
                )}
              >
                <Link
                  to="/books/$label/$step/settings"
                  params={{ label: bookLabel, step: step.slug }}
                  search={{ tab: tab.key }}
                  aria-current={activeTab === tab.key ? "page" : undefined}
                  aria-label={activeDirtyTabs.has(tab.key) ? i18n._(msg`${tab.label} (unsaved changes)`) : undefined}
                >
                  <span className="flex items-center gap-1.5">
                    {tab.label}
                    {activeDirtyTabs.has(tab.key) && (
                      <span
                        aria-hidden
                        className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                      />
                    )}
                  </span>
                </Link>
              </Button>
            ))}
          </div>
        )}
      </div>
    )
  })

  return (
    <nav className="flex flex-col flex-1 min-h-0" aria-label={i18n._(msg`Pipeline stages`)}>
      <div className="flex flex-1 min-h-0">
        {/* Stage rail */}
        <div className={cn(
          "shrink-0 relative group/rail",
          railCollapsed ? "w-12" : "flex-1"
        )}>
          <div className={cn(
            "absolute inset-y-0 left-0 flex flex-col bg-background overflow-hidden",
            railCollapsed
              ? "w-12 group-hover/rail:w-[220px] z-20 transition-[width] duration-150 delay-150 group-hover/rail:delay-100 group-hover/rail:shadow-lg"
              : "inset-x-0"
          )}>
            <div className="flex flex-col pt-1.5 pb-2 gap-0.5 flex-1 overflow-y-auto overflow-x-hidden">
              {stageItems}
            </div>
            {/* Task indicator */}
            <TaskIndicator bookLabel={bookLabel} />
            {/* Right edge — follows the expanding rail */}
            <div className="absolute inset-y-0 right-0 w-px border-r" />
          </div>
        </div>

        {/* Pages panel — only when pages are open and not in settings. */}
        {effectivePagesOpen && !isSettings && (
          <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
            {activeStep === "storyboard" ? (
              <StoryboardSidebarBridge
                bookLabel={bookLabel}
                selectedPageId={selectedPageId}
                onSelectPage={onSelectPage}
                sectionIndex={sectionIndex}
                onSelectSection={onSelectSection}
                stageRunning={currentState === "running"}
              />
            ) : (
              <PageIndex
                bookLabel={bookLabel}
                activeStep={activeStep}
                selectedPageId={selectedPageId}
                onSelectPage={onSelectPage}
                sectionIndex={sectionIndex}
                onSelectSection={onSelectSection}
              />
            )}
          </div>
        )}
      </div>

    </nav>
  )
}

/* ---------- TaskIndicator ---------- */

function TaskIndicator({ bookLabel }: { bookLabel: string }) {
  const { i18n } = useLingui()
  const { runningTasks, runningCount } = useBookTasks(bookLabel)
  const { stepState, stageState, stepProgress, isCancelling, cancelRun } = useBookRun()

  // Running steps with visible progress (pages, entries, batches, etc.)
  const stageProgressRows: { step: string; label: string; progressLabel: string }[] = []
  const activeSteps: { step: string; label: string }[] = []
  for (const step of ALL_STEP_NAMES) {
    if (stepState(step) === "running") {
      const prog = stepProgress(step)
      const hasPages = prog?.page != null && prog?.totalPages != null && prog.totalPages > 0
      const numericProgressLabel = hasPages ? `${prog.page}/${prog.totalPages}` : null
      const progressLabel = prog?.message?.trim() || numericProgressLabel
      if (progressLabel) {
        stageProgressRows.push({
          step,
          label: getStepLabelI18n(step),
          progressLabel,
        })
        continue
      }
      activeSteps.push({ step, label: getStepLabelI18n(step) })
    }
  }

  // Stages that have been kicked off but whose first step hasn't reported yet.
  // A run is queued the moment the button is clicked (optimistically) and stays
  // that way through the server's synchronous stage startup — for Extract that
  // window is seconds (PDF read + WASM parse). Keying the indicator purely off
  // running *steps* left it hidden for that whole gap, so a click looked like
  // it had done nothing. Only shown while no step is reporting yet, so a
  // running stage doesn't get counted twice.
  const startingStages: { key: string; label: string }[] = []
  if (stageProgressRows.length + activeSteps.length === 0) {
    for (const stage of STAGE_ORDER) {
      const state = stageState(stage)
      if (state === "queued" || state === "running") {
        startingStages.push({ key: stage, label: getStageLabelI18n(stage) })
      }
    }
  }

  const pipelineRowCount = stageProgressRows.length + activeSteps.length + startingStages.length
  const totalCount = runningCount + pipelineRowCount
  // A pipeline stage run (not just ad-hoc tasks) is active — offer to cancel it.
  const pipelineActive = pipelineRowCount > 0

  if (totalCount === 0) return null

  return (
    <div className="border-t group/tasks">
      {/* Task list — visible on hover */}
      <div className="hidden group-hover/tasks:block px-2 pt-1.5 pb-0.5 flex-col gap-0.5">
        {stageProgressRows.map((row) => (
          <div key={row.step} className="flex items-center gap-2 px-1 py-1">
            <Loader2 className="w-3 h-3 animate-spin text-violet-500 shrink-0" />
            <p className="flex-1 min-w-0 text-xs font-medium truncate">
              {row.label}
            </p>
            <span className="text-[10px] text-muted-foreground tabular-nums shrink-0">
              {row.progressLabel}
            </span>
          </div>
        ))}
        {activeSteps.map((row) => (
          <div key={row.step} className="flex items-center gap-2 px-1 py-1">
            <Loader2 className="w-3 h-3 animate-spin text-violet-500 shrink-0" />
            <p className="flex-1 min-w-0 text-xs font-medium truncate">
              {row.label}
            </p>
          </div>
        ))}
        {startingStages.map((row) => (
          <div key={row.key} className="flex items-center gap-2 px-1 py-1">
            <Loader2 className="w-3 h-3 animate-spin text-violet-500 shrink-0" />
            <p className="flex-1 min-w-0 text-xs font-medium truncate">
              {row.label}
            </p>
            <span className="text-[10px] text-muted-foreground shrink-0">
              {i18n._(msg`Starting…`)}
            </span>
          </div>
        ))}
        {runningTasks.map((task) => (
          <TaskRow key={task.taskId} task={task} />
        ))}
      </div>

      {/* Indicator row */}
      <div className="flex items-center gap-2.5 px-2.5 py-2 overflow-hidden">
        <div className="relative shrink-0 flex items-center justify-center w-7 h-7">
          <div className="flex items-center justify-center w-7 h-7 rounded-full bg-violet-600 text-white">
            <span className="text-xs font-bold leading-none">{totalCount}</span>
          </div>
          <StepProgressRing size={28} state="running" colorClass="bg-violet-600" />
        </div>
        <span className="text-xs font-medium text-muted-foreground whitespace-nowrap">
          {totalCount === 1 ? i18n._(msg`Task Running`) : i18n._(msg`Tasks Running`)}
        </span>
        {pipelineActive && (
          <button
            type="button"
            onClick={cancelRun}
            disabled={isCancelling}
            title={isCancelling ? i18n._(msg`Cancelling…`) : i18n._(msg`Cancel run`)}
            aria-label={isCancelling ? i18n._(msg`Cancelling run`) : i18n._(msg`Cancel run`)}
            className={cn(
              "ml-auto shrink-0 inline-flex items-center justify-center w-6 h-6 rounded-full transition-colors",
              isCancelling
                ? "text-muted-foreground/50 cursor-default"
                : "text-muted-foreground hover:text-red-600 hover:bg-red-50 cursor-pointer",
            )}
          >
            {isCancelling ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <X className="w-3.5 h-3.5" />
            )}
          </button>
        )}
      </div>
    </div>
  )
}

function TaskRow({ task }: { task: TaskInfoResponse }) {
  const { i18n } = useLingui()
  const kindLabelDescriptor = TASK_KIND_LABELS[task.kind]
  const kindLabel = kindLabelDescriptor ? i18n._(kindLabelDescriptor) : task.kind
  const [, tick] = useState(0)
  useEffect(() => {
    const id = window.setInterval(() => tick((n) => n + 1), 1000)
    return () => window.clearInterval(id)
  }, [])
  const elapsed = task.startedAt ? Math.round((Date.now() - task.startedAt) / 1000) : 0
  const elapsedStr =
    elapsed < 60
      ? i18n._(msg`${elapsed}s`)
      : i18n._(msg`${Math.floor(elapsed / 60)}m ${elapsed % 60}s`)

  const content = (
    <>
      <Loader2 className="w-3 h-3 animate-spin text-violet-500 shrink-0" />
      <p className="flex-1 min-w-0 text-xs font-medium truncate">
        {kindLabel ? i18n._(kindLabel) : task.kind}
      </p>
      {task.progressMessage && (
        <span className="text-[10px] text-muted-foreground tabular-nums shrink-0">{task.progressMessage}</span>
      )}
      <span className="text-[10px] text-muted-foreground tabular-nums shrink-0">{elapsedStr}</span>
    </>
  )

  if (task.url) {
    return (
      <Link to={task.url} className="flex items-center gap-2 px-1 py-1 rounded hover:bg-muted/50 transition-colors">
        {content}
      </Link>
    )
  }

  return (
    <div className="flex items-center gap-2 px-1 py-1">
      {content}
    </div>
  )
}

/* ---------- StoryboardSidebarBridge ----------
 *
 * Adapts StoryboardIndex (which selects by pageId + sectionIndex) to the
 * StageSidebar's onSelectPage / onSelectSection callbacks. When the user
 * picks a section on a different page, we also flip `skipNextResetRef` so
 * the layout-level effect that resets sectionIndex on page change leaves
 * our chosen index alone.
 */
function StoryboardSidebarBridge({
  bookLabel,
  selectedPageId,
  onSelectPage,
  sectionIndex,
  onSelectSection,
  stageRunning,
}: {
  bookLabel: string
  selectedPageId?: string
  onSelectPage?: (pageId: string | null) => void
  sectionIndex?: number
  onSelectSection?: (index: number) => void
  stageRunning?: boolean
}) {
  const { i18n } = useLingui()
  const navigate = useNavigate()
  const { skipNextResetRef } = useSectionNav()
  const hasUnsavedChanges = useHasUnsavedChanges()
  const handleSelectSection = useCallback(
    (pageId: string, idx: number) => {
      if (pageId === selectedPageId && idx === sectionIndex) return
      if (
        hasUnsavedChanges &&
        !window.confirm(i18n._(msg`If you leave now, your unsaved changes will be lost.`))
      ) {
        return
      }
      if (pageId !== selectedPageId) {
        skipNextResetRef.current = true
        onSelectSection?.(idx)
        if (hasUnsavedChanges) {
          void navigate({
            to: "/books/$label/$step/$pageId",
            params: { label: bookLabel, step: "storyboard", pageId },
            ignoreBlocker: true,
          })
        } else {
          onSelectPage?.(pageId)
        }
      } else {
        onSelectSection?.(idx)
      }
    },
    [
      bookLabel,
      hasUnsavedChanges,
      i18n,
      navigate,
      onSelectPage,
      onSelectSection,
      sectionIndex,
      selectedPageId,
      skipNextResetRef,
    ],
  )
  return (
    <StoryboardIndex
      bookLabel={bookLabel}
      selectedPageId={selectedPageId}
      sectionIndex={sectionIndex}
      onSelectSection={handleSelectSection}
      stageRunning={stageRunning}
    />
  )
}

/* ---------- PageIndex ---------- */

function PageIndex({
  bookLabel,
  activeStep,
  selectedPageId,
  onSelectPage,
  sectionIndex,
  onSelectSection,
}: {
  bookLabel: string
  activeStep: string
  selectedPageId?: string
  onSelectPage?: (pageId: string) => void
  sectionIndex?: number
  onSelectSection?: (index: number) => void
}) {
  const { data: pages } = usePages(bookLabel)
  const activeStepDef = STAGES.find((s) => s.slug === activeStep)
  const parentRef = useRef<HTMLDivElement>(null)

  const selectedIndex = useMemo(
    () => pages?.findIndex((p) => p.pageId === selectedPageId) ?? -1,
    [pages, selectedPageId],
  )

  const virtualizer = useVirtualizer({
    count: pages?.length ?? 0,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 52,
    overscan: 5,
  })

  useEffect(() => {
    if (selectedIndex >= 0) {
      virtualizer.scrollToIndex(selectedIndex, { align: "auto" })
    }
  }, [selectedIndex, virtualizer])

  if (!pages?.length) {
    return (
      <div className="flex-1 overflow-y-auto px-3 py-4 text-xs text-muted-foreground text-center">
        <Trans>No pages extracted yet</Trans>
      </div>
    )
  }

  return (
    <div ref={parentRef} className="flex-1 overflow-y-auto">
      <div
        style={{
          height: virtualizer.getTotalSize(),
          width: "100%",
          position: "relative",
        }}
      >
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const page = pages[virtualRow.index]
          const isActive = page.pageId === selectedPageId
          return (
            <div
              key={page.pageId}
              data-index={virtualRow.index}
              ref={virtualizer.measureElement}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${virtualRow.start}px)`,
              }}
            >
              <PageRow
                bookLabel={bookLabel}
                page={page}
                isActive={isActive}
                activeStepDef={activeStepDef}
                onSelect={() => onSelectPage?.(page.pageId)}
                sectionIndex={isActive ? sectionIndex : undefined}
                onSelectSection={isActive ? onSelectSection : undefined}
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}

/* ---------- PageRow ---------- */

function PageRow({
  bookLabel,
  page,
  isActive,
  activeStepDef,
  onSelect,
  sectionIndex,
  onSelectSection,
}: {
  bookLabel: string
  page: { pageId: string; textPreview: string; pageNumber: number; sectionCount: number; prunedSections?: number[] }
  isActive: boolean
  activeStepDef?: (typeof STAGES)[number]
  onSelect: () => void
  sectionIndex?: number
  onSelectSection?: (index: number) => void
}) {
  const { i18n } = useLingui()
  const { data, isLoading } = usePageImage(bookLabel, page.pageId)
  const [showPreview, setShowPreview] = useState(false)
  const [previewPos, setPreviewPos] = useState({ top: 0, left: 0 })
  const rowRef = useRef<HTMLButtonElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout>>(null)

  const handleEnter = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      if (!rowRef.current) return
      const rect = rowRef.current.getBoundingClientRect()
      const previewH = 400
      const previewW = 300
      const gap = 20
      const margin = 8
      const top = Math.max(margin, Math.min(rect.top, window.innerHeight - previewH - margin))
      const rightEdge = window.innerWidth - margin
      const rightSideLeft = rect.right + gap
      const leftSideLeft = rect.left - previewW - gap
      const unclampedLeft =
        rightSideLeft + previewW <= rightEdge
          ? rightSideLeft
          : leftSideLeft
      const left = Math.max(margin, Math.min(unclampedLeft, rightEdge - previewW))
      setPreviewPos({ top, left })
      setShowPreview(true)
    }, 600)
  }, [])

  const handleLeave = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    setShowPreview(false)
  }, [])

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  const imgSrc = data?.imageBase64 ? `data:image/png;base64,${data.imageBase64}` : null

  const showSections = isActive && page.sectionCount > 1 && onSelectSection

  return (
    <div>
      <button
        ref={rowRef}
        type="button"
        onClick={onSelect}
        className={cn(
          "flex items-start gap-2 px-2 py-1.5 text-left transition-colors w-full",
          isActive
            ? cn(activeStepDef?.bgLight ?? "bg-violet-50", activeStepDef?.textColor ?? "text-violet-600", "font-medium")
            : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
        )}
      >
        <div className="relative shrink-0 w-16 h-12">
          {isLoading || !imgSrc ? (
            <div className="w-full h-full bg-muted rounded ring-1 ring-border" />
          ) : (
            <img
              src={imgSrc}
              alt=""
              onMouseEnter={handleEnter}
              onMouseLeave={handleLeave}
              className="w-full h-full rounded object-cover object-center ring-1 ring-border"
            />
          )}
        </div>
        <div className="flex flex-col gap-0.5 min-w-0 flex-1 pt-0.5">
          <span className="text-[11px] leading-snug line-clamp-2">
            {page.textPreview || i18n._(msg`Untitled`)}
          </span>
          <span className="text-[9px] font-mono opacity-50 leading-none">
            <Trans>pg {String(page.pageNumber)}</Trans>
            {page.sectionCount > 1 && (
              <span className="ml-1 inline-flex items-center justify-center min-w-[14px] h-[12px] px-0.5 rounded bg-black/10 text-[8px] font-semibold not-italic leading-none">
                {page.sectionCount}
              </span>
            )}
          </span>
        </div>
        {showPreview && imgSrc && createPortal(
          <div
            className="fixed z-50 pointer-events-none animate-in fade-in duration-150"
            style={{ top: previewPos.top, left: previewPos.left }}
          >
            <img
              src={imgSrc}
              alt=""
              className="h-[400px] w-auto rounded-lg shadow-xl ring-1 ring-border"
            />
          </div>,
          document.body
        )}
      </button>
      {showSections && (
        <div className={cn(
          "flex flex-wrap gap-0.5 px-2 pb-1.5 -mt-0.5",
          activeStepDef?.bgLight ?? "bg-violet-50"
        )}>
          {Array.from({ length: page.sectionCount }, (_, i) => {
            const pruned = page.prunedSections?.includes(i)
            return (
              <button
                key={i}
                type="button"
                onClick={() => onSelectSection(i)}
                className={cn(
                  "flex items-center justify-center min-w-[18px] h-[18px] px-0.5 rounded text-[9px] font-medium transition-colors",
                  i === (sectionIndex ?? 0)
                    ? cn(activeStepDef?.color ?? "bg-violet-600", pruned ? "text-white/50 line-through" : "text-white")
                    : pruned ? "bg-black/5 text-black/20 line-through hover:bg-black/10 hover:text-black/40" : "bg-black/5 text-black/40 hover:bg-black/10 hover:text-black/60"
                )}
                title={
                  pruned
                    ? i18n._(msg`Section ${i + 1} (pruned)`)
                    : i18n._(msg`Section ${i + 1}`)
                }
              >
                {i + 1}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
