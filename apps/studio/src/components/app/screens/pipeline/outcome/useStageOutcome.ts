import { useEffect, useMemo, useRef } from "react"
import { useNavigate } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import { useProviderCredentials } from "@/hooks/use-provider-credentials"
import { useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { CirclePlay, FileText, KeyRound, ListFilter, Lock, RotateCcw, SearchX, Settings, TriangleAlert, ArrowRight, Hourglass } from "lucide-react"
import { PIPELINE, STAGE_BY_NAME, type StageName } from "@adt/types"
import { useAnnouncer } from "@/components/a11y/LiveRegionAnnouncer"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { useBookRun } from "@/hooks/use-book-run"
import { usePages } from "@/hooks/use-pages"
import { useBookConfig } from "@/hooks/use-book-config"
import { useBook } from "@/hooks/use-books"
import { useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useOptionalStageActivity, type RunStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { useStepPrereq } from "@/components/app/screens/pipeline/runs/useStepPrereq"
import { isDockSlug } from "@/components/app/screens/pipeline/shared/dockSlugs"
import { stageStateKey } from "@/components/app/screens/pipeline/shared/stageMemory"
import { stepPrereqReason } from "@/components/app/screens/pipeline/shared/stepPrereq"
import { usePipelineNavigation } from "@/components/app/screens/pipeline/shared/usePipelineNavigation"
import { useKeptSections } from "@/components/app/screens/pipeline/steps/landing/book-canvas/useKeptSections"
import { useStageError } from "@/components/app/screens/pipeline/steps/shared/RunErrorNotice"
import type { ProblemPage, ProblemStage } from "@/components/app/screens/pipeline/steps/shared/problems/useDescribeProblem"
import { describeStepWarning } from "@/lib/step-warnings"
import { countText } from "@/components/app/screens/pipeline/runs/view/stepCopy"
import { useRunHeld } from "@/components/app/screens/pipeline/runs/view/useRunHold"
import type { PageSummaryItem } from "@/api/client"
import { pagesIn, useDescribeFailure } from "./describeOutcome"
import { hasNothingState, useNothingFound, type NothingFacts } from "./nothingFound"
import { looksStopped, outcomePriority, type StageOutcome } from "./outcome"

export interface OutcomeRetry {
  run: () => void
  canRun: boolean
  reason?: string | null
}

export interface StageOutcomeOptions {
  label: string
  slug: string
  /** Known pages, to name failed pages ("pg005" → page 5). Defaults to the book's page list. */
  pages?: readonly ProblemPage[]
  /** The stage shows results (a results screen), so "nothing" can't apply and failures keep old results. */
  hasOutput: boolean
  /** The stage is done and its output is empty (the landing is shown for a done stage). */
  outputEmpty?: boolean
  nothingFacts?: Partial<NothingFacts>
  retry?: OutcomeRetry
  /** Resume after a stop (defaults to `retry`). */
  resume?: OutcomeRetry
  onShowFailed?: () => void
  onOpenPage?: (pageId: string) => void
  /** Failed items that are not pages (Read aloud clips). */
  failedItems?: number
  /** Progress the page data really knows (gap 2). Defaults from the page list for page stages. */
  progress?: { done: number; total: number }
  /** Activity override (Accessibility check runs as a task). */
  activity?: RunStageActivity | null
  /** Error override (a task's error). */
  error?: string | null
  failed?: boolean
  enabled?: boolean
  /** Show the outcome (the results frame's status row always has it). */
  always?: boolean
  /** Read the outcome only (the left rail's marks): never announce it or move focus. */
  silent?: boolean
}

export interface StageOutcomeResult {
  outcome: StageOutcome | null
  others: number
  all: StageOutcome[]
  /** The stage is running: no outcome, the meter owns the box. */
  active: boolean
}

/** Done / total from the page list, only where the page data says which pages are done. */
function pageProgress(slug: string, pages: readonly PageSummaryItem[] | undefined): { done: number; total: number; doneIds?: ReadonlySet<string> } | undefined {
  if (!pages || pages.length === 0) return undefined
  const count = (list: readonly PageSummaryItem[], isDone: (page: PageSummaryItem) => boolean) => {
    const doneIds = new Set(list.filter(isDone).map((page) => page.pageId))
    return { done: doneIds.size, total: list.length, doneIds }
  }
  if (slug === "captions") return count(pages.filter((page) => (page.keptImageCount ?? page.imageCount) > 0), (page) => page.hasCaptioning)
  if (slug === "storyboard") return count(pages, (page) => page.hasRendering)
  if (slug === "sectioning") return count(pages, (page) => page.sectionCount > 0)
  return undefined
}

/**
 * Stages where an idle stage with output is normal (tasks, no run, pages rebuilt one by one), so output
 * alone never means a stopped run there.
 */
const TASK_STAGES = new Set(["validation", "sign-language", "storyboard"])

function upstreamDone(stage: string, stepState: (step: string) => string): boolean {
  const def = STAGE_BY_NAME[stage as StageName]
  return !!def && def.steps.some((step) => stepState(step.name) === "done")
}

/**
 * One outcome per stage (failed-empty design §2.1, §8.2): composes the stage error (failed / busy /
 * partial / setup by cause), the interrupted run (stopped), AI access and the prerequisite (setup) and a
 * done stage with an empty output (nothing). Priority is fixed; the rest are counted. A fresh outcome
 * (the stage went running → this while the screen was open) is announced once, and focus moves to its
 * action if it was in the meter.
 */
export function useStageOutcome(options: StageOutcomeOptions): StageOutcomeResult {
  const { label, slug, hasOutput, outputEmpty = false, retry, onShowFailed, onOpenPage, failedItems, enabled = true } = options
  const { t, i18n } = useLingui()
  const on = enabled
  const nav = usePipelineNavigation(label)
  const { stageState, stepState, stepWarnings, sourceUpdateStages = [] } = useBookRun()
  // The polled run status is not on the context; read it from the step-status cache (kept fresh by useBookRun).
  const statusData = useQueryClient().getQueryData<{ runStatus?: string }>(["books", label, "step-status"])
  const runStatus = statusData?.runStatus
  // "Needs AI access" and "stopped" are only decided once the step status (and, for access, the provider list)
  // is in: before that every stage reads idle, a stage that ran looks not run, and a book with AI access
  // looks like it has none.
  const statusKnown = statusData !== undefined
  const providersLoading = useProviderCredentials().isLoading
  const accessKnown = statusKnown && !providersLoading
  const ownActivity = useOptionalStageActivity(slug as StageName)
  const activity = options.activity !== undefined ? options.activity : ownActivity
  const active = activity?.isActive ?? false
  const stageError = useStageError(stageStateKey(slug) as ProblemStage)
  const error = options.error !== undefined ? options.error : stageError
  const prereq = useStepPrereq(label, isDockSlug(slug) ? slug : "extract")
  const hasAi = useBookStructuredTextAvailability(label)
  const { data: bookPages } = usePages(label)
  const kept = useKeptSections(label)
  // FE08: Extract's found-nothing range comes from the page-range setting, wherever the outcome is shown.
  const bookConfig = useBookConfig(label).data?.config as { start_page?: unknown; end_page?: unknown } | undefined
  const bookPageCount = useBook(label).data?.pageCount ?? 0
  const describe = useDescribeFailure()
  const nothingFor = useNothingFound()
  const { announce } = useAnnouncer()

  const state = stageState(stageStateKey(slug))
  const hasError = options.failed ?? state === "error"
  const known = options.pages ?? bookPages ?? []
  const progress: { done: number; total: number; doneIds?: ReadonlySet<string> } | undefined = options.progress ?? pageProgress(slug, bookPages)
  const stageName = getStageLabelI18n(slug)
  const runnable = !!STAGE_BY_NAME[slug as StageName] && !["extract", "sign-language"].includes(slug)

  const list: StageOutcome[] = []
  if (on && !active) {
    const base = { slug, extras: [], details: null, pages: [], items: 0, fresh: false } satisfies Partial<StageOutcome>
    const tryAgain = retry
      ? { label: t`Try again`, icon: RotateCcw, onClick: retry.run, disabled: !retry.canRun, disabledReason: retry.canRun ? undefined : (retry.reason ?? undefined) }
      : null
    const lockAfterRun = t`Settings from this run. You can change them before you try again.`

    // Setup: prerequisite missing or running, no AI access — only before the stage ran (R12: a finished
    // stage is never told to run something first).
    const ran = state === "done"
    if (!hasOutput && !ran && isDockSlug(slug) && prereq.upstream && !prereq.isMet) {
      const upstream = prereq.upstream
      const upstreamLabel = prereq.upstreamLabel
      const reason = stepPrereqReason(slug)
      list.push({
        ...base,
        kind: "setup",
        tone: "neutral",
        icon: prereq.upstreamInFlight ? Hourglass : Lock,
        title: prereq.upstreamInFlight ? t`Waiting for ${upstreamLabel}` : t`Run ${upstreamLabel} first`,
        body: prereq.upstreamInFlight
          ? t`You can start ${stageName} now. It begins when ${upstreamLabel} finishes.`
          : reason
            ? i18n._(reason)
            : t`${stageName} needs ${upstreamLabel} first.`,
        action: prereq.upstreamInFlight
          ? "run"
          : {
              label: t`Open ${upstreamLabel}`,
              icon: ArrowRight,
              onClick: () => (upstream === "storyboard" ? nav.openWorkspace() : nav.openStep(upstream)),
            },
        then: !prereq.upstreamInFlight,
        need: prereq.upstreamInFlight ? t`Waiting for ${upstreamLabel} to finish` : t`Run ${upstreamLabel} first`,
      })
    } else if (!ran && runnable && !hasAi && accessKnown) {
      // FE02: missing AI access comes first on a results screen too (a stopped or failed stage can't
      // resume without it), so it wins over "stopped · Resume".
      list.push({
        ...base,
        kind: "setup",
        tone: hasError ? "critical" : "neutral",
        icon: KeyRound,
        title: t`${stageName} needs AI access`,
        body: t`This book has no AI service set up yet. You add a key once; every stage uses it.`,
        action: {
          label: t`Set up AI access`,
          icon: KeyRound,
          onClick: () => nav.openBookSettings("models"),
        },
        then: true,
        need: t`Needs AI access first`,
      })
    }

    // Clips that failed are partial even when the stage itself finished (Read aloud keeps per-clip data).
    if (hasError || (failedItems ?? 0) > 0) {
      // A failed page is never "done", whatever its older data says.
      const failedIds = pagesIn(error ?? "", known).pages.map((page) => page.pageId)
      const doneNow = progress ? progress.done - failedIds.filter((id) => progress.doneIds?.has(id)).length : undefined
      const failure = describe(slug, error, known, { hasOutput, total: progress?.total, done: doneNow, failedItems })
      const n = failedItems && failedItems > 0 ? failedItems : failure.ids.length
      const extras = []
      // "Show the n" filters items; Read aloud's filter knows failed clips, not failed pages.
      if (failure.kind === "partial" && onShowFailed && (slug !== "speech" || (failedItems ?? 0) > 0)) {
        extras.push({ key: "show", label: t`Show the ${n}`, icon: ListFilter, onClick: onShowFailed })
      } else if (failure.kind === "partial" && onOpenPage && failure.pages[0]) {
        const first = failure.pages[0]
        extras.push({ key: "open", label: t`Open page ${first.pageNumber}`, icon: FileText, onClick: () => onOpenPage(first.pageId) })
      }
      // FE05: every page accounted for. Pages neither done nor failed weren't reached; then the one action
      // runs the whole stage again ("Try again"), not just the failed ones.
      const doneCount = doneNow != null ? Math.max(0, doneNow) : undefined
      const notReached = failure.kind === "partial" && progress && doneCount != null ? Math.max(0, progress.total - doneCount - n) : 0
      const action =
        failure.kind === "setup"
          ? failure.cause === "pdf"
            ? { label: t`Book settings`, icon: Settings, onClick: nav.openBookInfo }
            : {
                label: t`Set up AI access`,
                icon: KeyRound,
                onClick: () => nav.openBookSettings("models"),
              }
          : tryAgain && failure.kind === "partial" && notReached === 0
            ? { ...tryAgain, label: t`${plural(n, { one: "Try the # again", other: "Try the # again" })}` }
            : tryAgain
              ? { ...tryAgain, label: t`Try again` }
              : null
      const reachedLine = t`${plural(notReached, { one: "# wasn't reached.", other: "# weren't reached." })}`
      list.push({
        ...base,
        kind: failure.kind,
        tone: failure.tone,
        icon: failure.icon,
        title: failure.title,
        body: notReached > 0 ? `${reachedLine} ${t`Try again to finish them; what is done is kept.`}` : failure.body,
        details: failure.details,
        pages: failure.pages,
        items: failedItems ?? 0,
        action,
        extras,
        done: failure.kind === "partial" ? doneCount : undefined,
        failed: failure.kind === "partial" ? n : undefined,
        total: failure.kind === "partial" ? progress?.total : undefined,
        lock: lockAfterRun,
        canvas: {
          headline:
            failure.kind === "partial" && progress && doneCount != null
              ? notReached > 0
                ? `${failure.title}. ${reachedLine}`
                : doneCount > 0
                  ? t`${doneCount} of ${progress.total} done. ${n} couldn't be.`
                  : `${failure.title}.`
              : t`${stageName} didn't finish.`,
          sub: failure.body,
        },
      })
    } else if (
      state === "idle" &&
      statusKnown &&
      looksStopped({
        hasOutput,
        task: TASK_STAGES.has(slug),
        sourceChanged: sourceUpdateStages.includes(stageStateKey(slug)),
        cancelled: runStatus === "cancelled" && upstreamDone(stageStateKey(slug), stepState),
      })
    ) {
      const resume = options.resume ?? retry
      const count = progress && progress.total > 0 && progress.done < progress.total ? countText(i18n, progress.done, progress.total, "page") : null
      list.push({
        ...base,
        kind: "stopped",
        tone: "attention",
        icon: CirclePlay,
        title: count ? t`Stopped at ${count}` : t`${stageName} stopped before it finished`,
        body: t`Everything already done is kept.`,
        action: resume ? { label: t`Resume`, icon: CirclePlay, onClick: resume.run, disabled: !resume.canRun, disabledReason: resume.canRun ? undefined : (resume.reason ?? undefined) } : null,
        done: progress?.done,
        total: progress?.total,
        lock: lockAfterRun,
        canvas: { headline: count ? t`Stopped at ${count}.` : t`${stageName} stopped before it finished.`, sub: t`Everything already done is kept.` },
      })
    } else if (state === "done" && outputEmpty && !hasOutput && hasNothingState(slug)) {
      const keptPictures = (bookPages ?? []).reduce((sum, page) => sum + (page.keptImageCount ?? page.imageCount), 0)
      const start = bookConfig?.start_page != null ? Number(bookConfig.start_page) : 1
      const end = bookConfig?.end_page != null ? Number(bookConfig.end_page) : Math.max(start, bookPageCount || 1)
      const found = nothingFor(slug, { parts: kept.sectionCount, pages: kept.pageCount || (bookPages?.length ?? 0), keptPictures, range: [start, end], ...options.nothingFacts })
      if (found) {
        const action = found.action
        list.push({
          ...base,
          kind: "nothing",
          tone: "neutral",
          icon: SearchX,
          title: found.title,
          body: found.body,
          countLine: found.countLine,
          runText: action.kind === "run" ? action.label : undefined,
          onRun: retry?.run,
          itemTag: found.itemTag,
          action:
            action.kind === "run"
              ? "run"
              : { label: action.label, icon: ArrowRight, onClick: () => (action.stage === "storyboard" ? nav.openWorkspace() : nav.openStep(action.stage)) },
          suggest: found.suggest,
          lock: t`Settings from the last run. Change one, then build again.`,
          canvas: {
            headline: found.headline,
            sub: found.sub,
            zero: { tag: found.zeroTag, title: found.zeroTitle, body: found.zeroBody, changes: found.changes },
          },
        })
      }
    }
  }

  // A finished stage whose steps left a warning (develop's "Completed with a warning"): what it says, with the
  // pages and the provider's words behind Details. With nothing found, the empty outcome carries it instead.
  if (on && !active && state === "done") {
    const texts = (STAGE_BY_NAME[stageStateKey(slug) as StageName]?.steps ?? []).flatMap((step) => stepWarnings(step.name)).map((warning) => describeStepWarning(warning, i18n))
    if (texts.length > 0) {
      const full = texts.map((text) => [text.summary, ...text.details, ...text.technical.map((technical) => t`Technical details: ${technical}`)].join("\n")).join("\n\n")
      const more = texts.length > 1 || texts[0].details.length > 0 || texts[0].technical.length > 0
      const nothing = list.find((item) => item.kind === "nothing")
      if (nothing) nothing.details = full
      else if (hasOutput)
        list.push({
          slug,
          kind: "warning",
          tone: "attention",
          icon: TriangleAlert,
          title: t`Completed with a warning`,
          body: texts.map((text) => text.summary).join(" "),
          action: null,
          extras: [],
          details: more ? full : null,
          pages: [],
          items: 0,
          fresh: false,
        })
    }
  }

  // Fresh: the stage went running → this outcome while this screen was open (design §2.6).
  const wasActive = useRef(active)
  const freshKind = useRef<string | null>(null)
  const focusInMeter = useRef(false)
  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      if (!active) return
      focusInMeter.current = !!(event.target as Element | null)?.closest?.("[data-run-meter]")
    }
    document.addEventListener("focusin", onFocus)
    return () => document.removeEventListener("focusin", onFocus)
  }, [active])

  const picked = outcomePriority(list)
  const top = picked.outcome
  if (wasActive.current && !active && top) freshKind.current = top.kind
  if (active) freshKind.current = null
  wasActive.current = active
  const fresh = !!top && freshKind.current === top.kind
  const outcome = useMemo(() => (top ? { ...top, fresh } : null), [top, fresh])

  const announced = useRef<string | null>(null)
  // R15: one announcement per run end. A run that ended "done" in a held run view is announced by that
  // view (useRunEnd: "{Stage} finished."), so a found-nothing outcome for the same end stays quiet. A
  // failure still announces itself (the run view says nothing for it).
  const held = useRunHeld(slug)
  const quiet = outcome?.kind === "nothing" && held !== null
  const announceKey = outcome && outcome.fresh && !quiet && !options.silent ? `${slug}:${outcome.kind}` : null
  useEffect(() => {
    if (!announceKey || !outcome || announced.current === announceKey) return
    announced.current = announceKey
    announce(`${outcome.title}. ${outcome.body}`, outcome.kind === "failed" || outcome.kind === "setup" ? "assertive" : "polite")
    if (focusInMeter.current) {
      focusInMeter.current = false
      window.requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-outcome-primary="${slug}"] button`)?.focus({ preventScroll: true }))
    }
  }, [announceKey, outcome, announce, slug])

  return { outcome, others: picked.others, all: list, active }
}

/** Every pipeline stage, for the top-bar list. */
export const OUTCOME_STAGES: readonly string[] = PIPELINE.map((stage) => stage.name)
