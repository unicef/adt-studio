import { useEffect, useId, useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { StepLandingShell } from "./StepLandingShell"
import { useKeptSections } from "./book-canvas/useKeptSections"
import { SettingsCard, SettingsField } from "./ui/SettingsCard"
import { RichSelectItem } from "./ui/RichSelectItem"
import { guideTextId } from "./guides/guide"
import { SettingGuide } from "./guides/SettingGuide"
import { isLayoutId, layoutGuide } from "./guides/content/storyboard"
import { RunErrorNotice } from "../shared/RunErrorNotice"
import { CascadeWarning } from "@/components/pipeline/components/CascadeWarning"
import {
  LAYOUTS,
  LayoutKindChip,
  type LayoutEntry,
} from "@/components/pipeline/stages/storyboard/components/RenderStrategyVisual"
import { Select, SelectContent, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PreRunChecklist } from "@/components/app/screens/pipeline/plugins/PreRunChecklist"
import { StoryboardLandingCanvas } from "@/components/app/screens/pipeline/canvas/StoryboardLandingCanvas"
import { StoryboardNrCanvas } from "./nr-canvas/stages/Storyboard"
import { useActiveConfig } from "@/hooks/use-debug"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { usePages } from "@/hooks/use-pages"
import { usePersistConfig } from "@/hooks/use-persist-config"
import { useConfigDraft, useSavedBefore } from "@/hooks/config-draft"
import { SettingsGroup } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { StyleGuideRow } from "@/components/pipeline/stages/storyboard/settings/StyleGuideRow"
import { titleCase } from "@/components/pipeline/stages/storyboard/settings/labels"
import { ChoiceCards } from "./ui/ChoiceCards"
import { useWasWords, WasChip } from "./ui/WasChip"
import { useStageStatus } from "@/hooks/use-stage-status"
import { isFixedLayoutConfig, listDefaultRenderStrategies, normalizeDefaultRenderStrategy } from "@/lib/render-strategy"
import { resolveStoryboardStartStage } from "@/components/app/screens/pipeline/runs/useStoryboardRun"
import { useConsentedQueueRun } from "@/components/app/screens/pipeline/runs/ProtectedRunConsent"

export function StoryboardLanding({ bookLabel }: { bookLabel: string }) {
  const { t, i18n } = useLingui()
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const { pages, sectionCount } = useKeptSections(bookLabel)
  const persist = usePersistConfig(bookLabel)
  const { apiKey } = useApiKey()
  const queueRun = useConsentedQueueRun()
  const status = useStageStatus("storyboard")
  const sectioningStatus = useStageStatus("sectioning")
  const extractStatus = useStageStatus("extract")
  const extractCovered = extractStatus.isCompleted || extractStatus.isRunning
  const sectioningCovered = sectioningStatus.isCompleted || sectioningStatus.isRunning
  const { data: bookPages } = usePages(bookLabel)
  // As develop: pages that were read are never read again, and a fixed layout is placed without AI.
  const fromStage = resolveStoryboardStartStage(extractCovered || (bookPages?.length ?? 0) > 0, sectioningCovered)
  const needsProvider = fromStage !== "storyboard" || !isFixedLayoutConfig(activeConfigData?.merged)
  const providerReady = useBookStructuredTextAvailability(bookLabel)
  const hasProvider = providerReady || !needsProvider

  const [strategy, setStrategy] = useState("")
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
  const guideValue = current && isLayoutId(current.id) ? current.id : undefined
  const strategyName = current ? i18n._(current.label) : t`the default layout`

  const handleStrategyChange = (value: string) => {
    setStrategy(value)
    persist({ default_render_strategy: value })
  }

  const inSettings = useConfigDraft(bookLabel) !== null
  const savedBefore = useSavedBefore(bookLabel)
  const wasWords = useWasWords()
  const layoutLabelId = useId()
  const layoutBefore = savedBefore("default_render_strategy")
  const layoutNameBefore = LAYOUTS.find((entry) => entry.id === layoutBefore?.value)?.label
  const styleBefore = savedBefore("styleguide")
  const styleNameBefore = typeof styleBefore?.value === "string" && styleBefore.value ? titleCase(styleBefore.value) : t`None`
  const styleguide = activeConfigData?.merged.styleguide

  const handleRun = () => {
    if (!hasProvider || status.isRunning) return
    void queueRun({ fromStage, toStage: "storyboard", apiKey })
  }

  const pageCount = pages.length
  const checklist = [
    { key: "pages", met: pageCount > 0, label: t`Pages read from the PDF — ${plural(pageCount, { one: "# page", other: "# pages" })}` },
    {
      key: "sections",
      met: sectionCount > 0,
      label: sectionCount > 0 ? t`Book split into parts — ${plural(sectionCount, { one: "# part", other: "# parts" })}` : t`Book split into parts`,
    },
    ...(needsProvider ? [{ key: "api-key", met: hasProvider, label: t`AI access set up for this book` }] : []),
  ]

  return (
    <StepLandingShell
      title={<Trans>Storyboard</Trans>}
      description={<Trans>Pick a layout. You can change any page after the run.</Trans>}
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
        <StoryboardNrCanvas
            bookLabel={bookLabel}
            concept="a"
            strategyName={strategyName}
            layout={current}
            fallback={<StoryboardLandingCanvas bookLabel={bookLabel} strategyName={strategyName} layout={current} />}
          />
      }
    >
      {inSettings ? (
        <>
          <SettingsField
            label={<span id={layoutLabelId}><Trans>Layout</Trans></span>}
            was={layoutBefore && (layoutNameBefore ? wasWords.was(i18n._(layoutNameBefore)) : wasWords.changed)}
            labelAction={<span className="ml-auto text-[13px] text-muted-foreground"><Trans>For sections with no layout of their own</Trans></span>}
          >
            <ChoiceCards
              name="storyboard-layout"
              labelledBy={layoutLabelId}
              value={strategy}
              onChange={handleStrategyChange}
              options={available.map((entry) => ({
                value: entry.id,
                Icon: entry.Icon,
                label: (
                  <>
                    {i18n._(entry.label)}
                    <LayoutKindChip usesAi={entry.usesAi} />
                  </>
                ),
                description: i18n._(entry.description),
              }))}
            />
          </SettingsField>
          <SettingsGroup title={<span className="text-[14px] text-foreground">{t`Style`}</span>}>
            <StyleGuideRow
              bookLabel={bookLabel}
              value={typeof styleguide === "string" ? styleguide : ""}
              onChange={(name) => persist({ styleguide: name || undefined })}
              mark={<WasChip>{styleBefore && wasWords.was(styleNameBefore)}</WasChip>}
            />
          </SettingsGroup>
        </>
      ) : (
        <SettingsCard>
          <SettingGuide guide={layoutGuide} value={guideValue}>
            <SettingsField
              label={<Trans>Layout</Trans>}
              hint={current ? i18n._(current.description) : <Trans>Used for every part of the book that has no layout of its own.</Trans>}
              htmlFor="storyboard-render-strategy"
            >
              <Select value={strategy} onValueChange={handleStrategyChange}>
                <SelectTrigger id="storyboard-render-strategy" aria-describedby={guideValue && guideTextId(layoutGuide, guideValue)} className="h-10 w-full">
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
                      describedBy={isLayoutId(entry.id) ? guideTextId(layoutGuide, entry.id) : undefined}
                    />
                  ))}
                </SelectContent>
              </Select>
            </SettingsField>
          </SettingGuide>
        </SettingsCard>
      )}
    </StepLandingShell>
  )
}
