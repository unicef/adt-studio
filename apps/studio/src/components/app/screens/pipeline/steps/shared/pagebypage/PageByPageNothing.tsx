import type { ReactNode } from "react"
import { ImageOff, RefreshCw, SearchX } from "lucide-react"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { PluginRailEmpty } from "@/components/app/screens/pipeline/plugins/PluginRailEmpty"
import { useStageOutcome, type OutcomeRetry } from "@/components/app/screens/pipeline/outcome/useStageOutcome"
import { useStageRun } from "@/components/app/screens/pipeline/runs/useStageRun"
import { usePageByPageHelp } from "./help"
import { StepShell } from "../StepShell"
import type { StepProps } from "../types"
import { ResultsFrame } from "../results/ResultsFrame"
import { SaveStatusProvider } from "../results/SaveTick"
import { HEADER_BUTTON, PageByPageHeader } from "./PageByPageHeader"

// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const FULL_BODY = "px-0 [&>div]:h-full [&>div]:w-full"

/**
 * A page-by-page step whose run finished and found nothing (results figma round 10, "Found nothing"): the
 * one-row header with only the count and ⋯, and the empty state as the content. The wording is the stage's
 * own nothing-found outcome (`nothingFound.ts`), the same the landing and the dock say. When the outcome is
 * not "nothing" (the run is not done, or it failed) the step's own view is shown instead (`fallback`).
 */
export function PageByPageNothing({
  stepProps,
  count,
  retry: ownRetry,
  fallback,
}: {
  stepProps: StepProps
  /** "0 pictures". */
  count: ReactNode
  /** The step's rerun; the stage's own run when left out. */
  retry?: OutcomeRetry
  fallback: ReactNode
}) {
  const { label, plugin, pages, frame } = stepProps
  const help = usePageByPageHelp(plugin.slug)
  const stageRun = useStageRun(label, plugin.slug)
  const retry = ownRetry ?? { run: stageRun.run, canRun: stageRun.canRun }
  const { outcome } = useStageOutcome({ label, slug: plugin.slug, hasOutput: false, outputEmpty: true, always: true, silent: true, retry })
  if (!outcome || outcome.kind !== "nothing") return <>{fallback}</>
  const Icon = plugin.slug === "captions" ? ImageOff : SearchX
  const action = outcome.action
  return (
    <StepShell
      {...stepProps}
      chips={[]}
      railEmpty
      bodyViewportClassName={FULL_BODY}
      rail={<PluginRailEmpty hex={plugin.hex} title={getStageLabelI18n(plugin.slug)} pageCount={pages.length} sectionCount={frame.sectionCount} />}
    >
      <SaveStatusProvider>
        <ResultsFrame oneRow hex={plugin.hex} header={<PageByPageHeader slug={plugin.slug} title={getStageLabelI18n(plugin.slug)} count={count} help={help} />} status={null}>
          <section data-found-nothing="" aria-labelledby="pbp-nothing-title" className="flex h-full min-h-0 flex-col items-center justify-center gap-1.5 pb-[12vh] text-center">
            <span aria-hidden className="mb-2.5 grid size-10 place-items-center rounded-lg border bg-card text-muted-foreground">
              <Icon className="size-5" />
            </span>
            <h2 id="pbp-nothing-title" className="text-[15px] font-semibold text-foreground">
              {outcome.title}
            </h2>
            <p className="max-w-[460px] text-[13px] leading-5 text-muted-foreground">{outcome.body}</p>
            {action === "run" ? (
              <button type="button" onClick={retry.run} disabled={!retry.canRun} title={retry.canRun ? undefined : (retry.reason ?? undefined)} className={`${HEADER_BUTTON} mt-3`}>
                <RefreshCw aria-hidden />
                {outcome.runText}
              </button>
            ) : action ? (
              <button type="button" onClick={action.onClick} disabled={action.disabled} className={`${HEADER_BUTTON} mt-3`}>
                {action.icon && <action.icon aria-hidden />}
                {action.label}
              </button>
            ) : null}
          </section>
        </ResultsFrame>
      </SaveStatusProvider>
    </StepShell>
  )
}
