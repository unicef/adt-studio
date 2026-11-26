import { useEffect, useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { StepLandingShell } from "./StepLandingShell"
import { useKeptSections } from "./book-canvas/useKeptSections"
import { SettingsCard, SettingsField } from "./ui/SettingsCard"
import { SettingExplainer } from "./ui/SettingExplainer"
import { RichSelectItem } from "./ui/RichSelectItem"
import { RunErrorNotice } from "../shared/RunErrorNotice"
import { CascadeWarning } from "@/components/pipeline/components/CascadeWarning"
import {
  LAYOUTS,
  LayoutKindChip,
  RenderStrategyVisual,
  type LayoutEntry,
} from "@/components/pipeline/stages/storyboard/components/RenderStrategyVisual"
import { Select, SelectContent, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PreRunChecklist } from "@/components/app/screens/pipeline/plugins/PreRunChecklist"
import { StoryboardLandingCanvas } from "@/components/app/screens/pipeline/canvas/StoryboardLandingCanvas"
import { StoryboardNrCanvas } from "./nr-canvas/stages/Storyboard"
import { useVariant } from "@/components/app/lab/variants"
import { useActiveConfig } from "@/hooks/use-debug"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useBookRun } from "@/hooks/use-book-run"
import { usePersistConfig } from "@/hooks/use-persist-config"
import { useStageStatus } from "@/hooks/use-stage-status"
import { listDefaultRenderStrategies, normalizeDefaultRenderStrategy } from "@/lib/render-strategy"

export function StoryboardLanding({ bookLabel }: { bookLabel: string }) {
  const { t, i18n } = useLingui()
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const { pages, sectionCount } = useKeptSections(bookLabel)
  const persist = usePersistConfig(bookLabel)
  const { apiKey } = useApiKey()
  const hasProvider = useBookStructuredTextAvailability(bookLabel)
  const { queueRun } = useBookRun()
  const status = useStageStatus("storyboard")
  const sectioningStatus = useStageStatus("sectioning")
  const extractStatus = useStageStatus("extract")
  const extractCovered = extractStatus.isCompleted || extractStatus.isRunning
  const sectioningCovered = sectioningStatus.isCompleted || sectioningStatus.isRunning

  const [strategy, setStrategy] = useState("")
  const nrcanvas = useVariant("nrcanvas")
  const [available, setAvailable] = useState<LayoutEntry[]>([])

  useEffect(() => {
    if (!activeConfigData) return
    const merged = activeConfigData.merged as Record<string, unknown>
    const strategies = (
      merged.render_strategies && typeof merged.render_strategies === "object" ? merged.render_strategies : {}
    ) as Record<string, { render_type?: string }>
    setStrategy(
      normalizeDefaultRenderStrategy(
        typeof merged.default_render_strategy === "string" ? merged.default_render_strategy : "",
        strategies,
      ),
    )
    const selectable = new Set(listDefaultRenderStrategies(strategies))
    setAvailable(LAYOUTS.filter((entry) => selectable.has(entry.id)))
  }, [activeConfigData])

  const current = LAYOUTS.find((entry) => entry.id === strategy)
  const strategyName = current ? i18n._(current.label) : t`the default layout`

  const handleStrategyChange = (value: string) => {
    setStrategy(value)
    persist({ default_render_strategy: value })
  }

  const handleRun = () => {
    if (!hasProvider || status.isRunning) return
    const fromStage = !extractCovered ? "extract" : !sectioningCovered ? "sectioning" : "storyboard"
    queueRun({ fromStage, toStage: "storyboard", apiKey })
  }

  const pageCount = pages.length
  const checklist = [
    { key: "pages", met: pageCount > 0, label: t`Pages read from the PDF — ${plural(pageCount, { one: "# page", other: "# pages" })}` },
    {
      key: "sections",
      met: sectionCount > 0,
      label: sectionCount > 0 ? t`Book split into parts — ${plural(sectionCount, { one: "# part", other: "# parts" })}` : t`Book split into parts`,
    },
    { key: "api-key", met: hasProvider, label: t`AI access set up for this book` },
  ]

  return (
    <StepLandingShell
      title={<Trans>Storyboard</Trans>}
      description={
        <Trans>
          Turn each part of the book into a page the reader sees. Pick a
          layout that suits the book.
        </Trans>
      }
      notice={
        <>
          {status.hasError && <RunErrorNotice label={bookLabel} stage="storyboard" />}
          {sectioningStatus.isCompleted && <CascadeWarning stageSlug="storyboard" />}
        </>
      }
      beforeRun={<PreRunChecklist items={checklist} />}
      bookLabel={bookLabel}
      stageSlug="storyboard"
      isRunning={status.isRunning}
      isCompleted={status.isCompleted}
      hasError={status.hasError}
      canRun={true}
      extraDisabled={!hasProvider}
      disabledReason={!hasProvider ? <Trans>Set up AI access in Book settings to lay out pages.</Trans> : undefined}
      rerunLabel={<Trans>Re-run</Trans>}
      onRun={handleRun}
      canvas={
        nrcanvas === "current" ? (
          <StoryboardLandingCanvas bookLabel={bookLabel} strategyName={strategyName} layout={current} />
        ) : (
          <StoryboardNrCanvas
            bookLabel={bookLabel}
            concept={nrcanvas}
            strategyName={strategyName}
            layout={current}
            fallback={<StoryboardLandingCanvas bookLabel={bookLabel} strategyName={strategyName} layout={current} />}
          />
        )
      }
    >
      <SettingsCard>
        <SettingsField
          label={<Trans>Layout</Trans>}
          labelAction={<SettingExplainer visual={<RenderStrategyVisual ids={available.map((entry) => entry.id)} />} />}
          hint={current ? i18n._(current.description) : <Trans>Used for every part of the book that has no layout of its own.</Trans>}
          htmlFor="storyboard-render-strategy"
        >
          <Select value={strategy} onValueChange={handleStrategyChange}>
            <SelectTrigger id="storyboard-render-strategy" className="h-10 w-full">
              <SelectValue placeholder={t`Pick a layout`}>
                {current && (
                  <span className="flex items-center gap-2">
                    <current.Icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
                    {i18n._(current.label)}
                    <LayoutKindChip usesAi={current.usesAi} />
                  </span>
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent align="start" className="w-[var(--radix-select-trigger-width)] min-w-[320px]">
              {available.map((entry) => (
                <RichSelectItem
                  key={entry.id}
                  value={entry.id}
                  Icon={entry.Icon}
                  label={
                    <span className="flex items-center gap-1.5">
                      {i18n._(entry.label)}
                      <LayoutKindChip usesAi={entry.usesAi} />
                    </span>
                  }
                  description={i18n._(entry.description)}
                />
              ))}
            </SelectContent>
          </Select>
        </SettingsField>
      </SettingsCard>
    </StepLandingShell>
  )
}
