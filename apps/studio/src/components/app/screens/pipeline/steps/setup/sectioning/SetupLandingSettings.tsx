import { useLingui, Trans } from "@lingui/react/macro"
import type { ReactNode } from "react"
import { ArrowRight, ChevronRight } from "lucide-react"
import type { FigureExtractionMode } from "@adt/types"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { RangeSlider } from "@/components/ui/range-slider"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { useDownstreamWithOutput } from "@/hooks/use-downstream-with-output"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { STAGES } from "@/components/pipeline/stage-config"
import { usePipelineNavigation } from "@/components/app/screens/pipeline/shared/usePipelineNavigation"
import { SettingsCard, SettingsField } from "../../landing/ui/SettingsCard"
import { ToggleCard } from "../../landing/ui/ToggleCard"
import { SplitModeChoice } from "./SplitModeChoice"

const hexOf = (slug: string) => STAGES.find((stage) => stage.slug === slug)?.hex

/** The stage-coloured "what it changes" line under a setting (extract-sectioning design §2.7). */
export function ChangesLine({ slug, children }: { slug: string; children: ReactNode }) {
  return (
    <p
      style={{ ["--chrome-hex" as string]: hexOf(slug) }}
      className="flex items-start gap-1 text-[11.5px] leading-snug font-medium text-[color-mix(in_oklab,var(--chrome-hex)_78%,black)] dark:text-[color-mix(in_oklab,var(--chrome-hex)_62%,white)]"
    >
      <ArrowRight aria-hidden className="mt-px size-3.5 shrink-0" />
      <span>{children}</span>
    </p>
  )
}

function Setting({ slug, title, sentence, changes, children }: { slug: string; title: ReactNode; sentence: ReactNode; changes?: ReactNode; children: ReactNode }) {
  return (
    <SettingsCard>
      <SettingsField label={title} hint={sentence}>
        <div className="flex flex-col gap-2">
          {children}
          {changes && <ChangesLine slug={slug}>{changes}</ChangesLine>}
        </div>
      </SettingsField>
    </SettingsCard>
  )
}

/**
 * The re-run warning as one line (design §2.7): `Reading again rebuilds everything made from this book.` with
 * `What is rebuilt` opening the list of stages that have something to lose (today's wall of stage names).
 */
export function RebuildLine({ stageSlug }: { stageSlug: "extract" | "sectioning" }) {
  const { t } = useLingui()
  const affected = useDownstreamWithOutput(stageSlug)
  if (affected.length === 0) return null
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted-foreground">
      <span>{stageSlug === "extract" ? t`Reading again rebuilds everything made from this book.` : t`Splitting again rebuilds everything made from the parts.`}</span>
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className="inline-flex items-center gap-0.5 rounded-sm font-semibold text-foreground underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <Trans>What is rebuilt</Trans>
            <ChevronRight aria-hidden className="size-3" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" sideOffset={6} className="w-64 p-3">
          <p className="mb-1.5 text-[12px] font-semibold text-foreground">
            <Trans>These run again before the book is ready:</Trans>
          </p>
          <ul className="flex flex-col gap-1 text-[12px] text-muted-foreground">
            {affected.map((slug) => (
              <li key={slug} className="flex items-center gap-1.5">
                <span aria-hidden className="size-1.5 rounded-full" style={{ background: hexOf(slug) }} />
                {getStageLabelI18n(slug)}
              </li>
            ))}
          </ul>
        </PopoverContent>
      </Popover>
    </p>
  )
}

/** Extract's before-run settings in the new words (design §2.7). Same controls, same config values. */
export function ExtractSetupSettings({
  totalPages,
  pageRange,
  onRange,
  onRangeCommit,
  rangeDisabled,
  rangeLocked,
  spreadMode,
  onSpreadMode,
  figureMode,
  onFigureMode,
  removeWatermarks,
  onRemoveWatermarks,
}: {
  totalPages: number
  pageRange: [number, number]
  onRange: (range: [number, number]) => void
  onRangeCommit: (range: [number, number]) => void
  rangeDisabled: boolean
  rangeLocked: boolean
  spreadMode: "single" | "spread"
  onSpreadMode: (value: "single" | "spread") => void
  figureMode: FigureExtractionMode
  onFigureMode: (value: FigureExtractionMode) => void
  removeWatermarks: boolean
  onRemoveWatermarks: (value: boolean) => void
}) {
  const { t } = useLingui()
  return (
    <>
      <Setting
        slug="extract"
        title={<Trans>Pages to use</Trans>}
        sentence={rangeLocked ? <Trans>This book is one part of a bigger PDF, so its pages are fixed.</Trans> : <Trans>Leave out pages you do not want in the book, like blank pages at the end.</Trans>}
        changes={<Trans>Changes how many pages the book has</Trans>}
      >
        <RangeSlider
          label={t`Pages to use`}
          hideLabel
          min={1}
          max={totalPages || 1}
          startLabel={t`From page`}
          endLabel={t`To page`}
          value={pageRange}
          onChange={onRange}
          onCommit={onRangeCommit}
          disabled={rangeDisabled}
          readOnly={rangeLocked}
        />
        {totalPages > 0 && (
          <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
            {t`${pageRange[0]} to ${pageRange[1]} of ${totalPages}`}
          </p>
        )}
      </Setting>
      <Setting
        slug="extract"
        title={<Trans>Page layout</Trans>}
        sentence={<Trans>Pick Facing pages when pictures run across two pages of the printed book.</Trans>}
        changes={spreadMode === "spread" ? <Trans>Facing pages are read and split as one page</Trans> : undefined}
      >
        <SegmentedControl
          options={[
            { value: "single" as const, label: t`One page at a time` },
            { value: "spread" as const, label: t`Facing pages` },
          ]}
          value={spreadMode}
          onValueChange={onSpreadMode}
        />
      </Setting>
      <Setting
        slug="extract"
        title={<Trans>Charts and diagrams</Trans>}
        sentence={<Trans>A chart with labels is kept as one picture, so its labels stay in place.</Trans>}
        changes={<Trans>Changes which pictures get a description</Trans>}
      >
        <SegmentedControl
          options={[
            { value: "auto" as const, label: t`Keep as one picture` },
            { value: "all" as const, label: t`Keep every one` },
            { value: "off" as const, label: t`Off` },
          ]}
          value={figureMode}
          onValueChange={onFigureMode}
        />
      </Setting>
      <ToggleCard
        title={<Trans>Remove repeated stamps</Trans>}
        description={<Trans>Takes out text printed the same way on every page, like “Not for sale”.</Trans>}
        checked={removeWatermarks}
        onCheckedChange={onRemoveWatermarks}
      />
    </>
  )
}

/** Sectioning's before-run settings in the new words (design §2.7). */
export function SectioningSetupSettings({
  label,
  mode,
  onMode,
  findExercises,
  findExercisesDisabled,
  onFindExercises,
}: {
  label: string
  mode: "page" | "dynamic"
  onMode: (value: "page" | "dynamic") => void
  findExercises: boolean
  findExercisesDisabled: boolean
  onFindExercises: (value: boolean) => void
}) {
  const nav = usePipelineNavigation(label)
  return (
    <>
      <SettingsCard>
        <div style={{ ["--chrome-hex" as string]: hexOf("sectioning") }}>
          <SplitModeChoice label={label} value={mode} onChange={onMode} />
        </div>
      </SettingsCard>
      <ToggleCard
        title={<Trans>Find exercises</Trans>}
        description={
          <>
            <Trans>Questions and exercises printed in the book become their own parts, so readers can answer them on screen.</Trans>{" "}
            <span className="font-medium">
              <Trans>Adds activity pages to the Storyboard.</Trans>
            </span>
          </>
        }
        checked={findExercises}
        disabled={findExercisesDisabled}
        onCheckedChange={onFindExercises}
      />
      <Setting
        slug="sectioning"
        title={<Trans>Parts that are left out</Trans>}
        sentence={<Trans>Inside cover, back cover and credits are read but not shown to readers. You can bring any part back after the split.</Trans>}
      >
        <button
          type="button"
          onClick={() => nav.openStepSettings("sectioning")}
          className="inline-flex w-fit items-center gap-1 rounded-sm text-[12px] font-semibold text-foreground underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Trans>Choose which kinds are left out</Trans>
          <ChevronRight aria-hidden className="size-3.5" />
        </button>
      </Setting>
    </>
  )
}
