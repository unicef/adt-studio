import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { ArrowRight, TriangleAlert } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { STAGES } from "@/components/pipeline/stage-config"
import { useBookRun } from "@/hooks/use-book-run"
import { STORYBOARD_HEX } from "@/components/app/screens/pipeline/shared/plugins"
import { usePipelineNavigation } from "@/components/app/screens/pipeline/shared/usePipelineNavigation"
import { usePipelineState } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { useStoryboardStaleness } from "@/components/app/screens/pipeline/runs/useStoryboardStaleness"
import { OutcomeNotice } from "@/components/app/screens/pipeline/outcome/OutcomeNotice"
import { useStageOutcome } from "@/components/app/screens/pipeline/outcome/useStageOutcome"
import { QUIET } from "@/components/app/screens/pipeline/outcome/OutcomeDetails"
import { STAGE_BY_NAME, type StageName } from "@adt/types"
import { stageStateKey } from "@/components/app/screens/pipeline/shared/stageMemory"
import { causeOf } from "@/components/app/screens/pipeline/outcome/describeOutcome"
import { Ring, RingButton, type RingModel } from "./StatusRing"

/** One stage's outcome as a card, with "Open {stage}". A stage's own problem, never another's. */
function StageCard({ label, slug }: { label: string; slug: string }) {
  const nav = usePipelineNavigation(label)
  const { outcome } = useStageOutcome({ label, slug, hasOutput: true })
  if (!outcome) return null
  const stage = STAGES.find((candidate) => candidate.slug === slug)
  const name = getStageLabelI18n(slug)
  const open = () => (slug === "storyboard" ? nav.openWorkspace() : nav.openStep(slug))
  return (
    <div className="flex flex-col gap-1">
      <OutcomeNotice outcome={{ ...outcome, action: null, extras: [] }} shape="card" hex={stage?.hex ?? "#52525b"} />
      <button type="button" onClick={open} className={`${QUIET} self-end`}>
        <Trans>Open {name}</Trans>
        <ArrowRight aria-hidden className="size-3.5" />
      </button>
    </div>
  )
}

/**
 * The one attention ring of the top bar (failed-empty design §2.9): merges the failed-stage badge and the
 * out-of-date ring. Red when a stage failed, amber when only pages are out of date. Its popover lists
 * every stage's outcome as a card, failures first.
 */
export function AttentionRing({ label }: { label: string }) {
  const { t } = useLingui()
  const { stageState, stepError, error } = useBookRun()
  const { pages } = usePipelineState(label)
  const staleness = useStoryboardStaleness(label, pages)
  const nav = usePipelineNavigation(label)
  const failed = STAGES.filter((stage) => stage.slug !== "book" && stageState(stageStateKey(stage.slug)) === "error").map((stage) => stage.slug)
  // Accessibility check runs as the `package` stage.
  if (stageState("package") === "error" && !failed.includes("validation")) failed.push("validation")
  const outdated = staleness.outdatedPageIds.size
  const count = failed.length + (staleness.isStale ? 1 : 0)
  if (count === 0) return null

  const first = STAGES.find((stage) => stage.slug === failed[0])
  // Red when a stage failed outright; amber when only some pages failed or the AI was busy (fixed tones).
  const rawOf = (slug: string) => (STAGE_BY_NAME[stageStateKey(slug) as StageName]?.steps ?? []).map((step) => stepError(step.name) ?? "").join("\n") || (failed.length === 1 ? (error ?? "") : "")
  const critical = failed.some((slug) => {
    const raw = rawOf(slug)
    return causeOf(raw) !== "busy" && !/\bpg\d{3,}\b/.test(raw)
  })
  const name = failed.length > 0 ? getStageLabelI18n(failed[0]) : getStageLabelI18n("storyboard")
  const text =
    failed.length > 1
      ? t`${plural(failed.length, { one: "# stage didn't finish", other: "# stages didn't finish" })}`
      : failed.length === 1
        ? t`${name} didn't finish`
        : t`${plural(Math.max(1, outdated), { one: "# page out of date", other: "# pages out of date" })}`
  const model: RingModel = {
    tone: failed.length === 0 ? "stale" : critical ? "critical" : "attention",
    icon: first?.icon ?? TriangleAlert,
    hex: first?.hex ?? STORYBOARD_HEX,
    name: text,
    text,
    fraction: null,
    waiting: 0,
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <RingButton label={t`${text} — show what needs attention`} className="data-[state=open]:bg-muted">
          <Ring model={model} />
        </RingButton>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="flex max-h-[min(70vh,640px)] w-[min(420px,calc(100vw-32px))] flex-col gap-3 overflow-y-auto p-3">
        <p className="text-[12px] font-semibold text-muted-foreground">
          <Trans>Needs your attention</Trans>
        </p>
        {failed.map((slug) => (
          <StageCard key={slug} label={label} slug={slug} />
        ))}
        {staleness.isStale && (
          <div className="flex flex-col gap-1">
            <div className="rounded-xl border border-[#b45309]/40 bg-card p-4 dark:border-[#fbbf24]/40">
              <p className="text-[13.5px] font-semibold text-foreground">
                {t`${plural(Math.max(1, outdated), { one: "# page is out of date", other: "# pages are out of date" })}`}
              </p>
              <p className="mt-1 text-[12.5px] text-muted-foreground">
                <Trans>Sectioning changed after they were built.</Trans>
              </p>
            </div>
            <button type="button" onClick={nav.openWorkspace} className={`${QUIET} self-end`}>
              <Trans>Open Storyboard</Trans>
              <ArrowRight aria-hidden className="size-3.5" />
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
