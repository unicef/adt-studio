import { useState, useEffect, useMemo, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { StepLandingShell } from "./StepLandingShell"
import { useLandingRunGate } from "./useLandingRunGate"
import { RunErrorNotice } from "../shared/RunErrorNotice"
import { CascadeWarning } from "@/components/pipeline/components/CascadeWarning"
import { LandingPageWarning } from "@/components/pipeline/components/LandingPageWarning"
import { SettingsCard, SettingsField } from "./ui/SettingsCard"
import { SettingExplainer } from "./ui/SettingExplainer"
import { ToggleCard } from "./ui/ToggleCard"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { useBookConfig } from "@/hooks/use-book-config"
import { usePages } from "@/hooks/use-pages"
import { useSplitStatus } from "@/hooks/use-parts"
import { useActiveConfig } from "@/hooks/use-debug"
import { useStageStatus } from "@/hooks/use-stage-status"
import { useBookRun } from "@/hooks/use-book-run"
import { useApiKey } from "@/hooks/use-api-key"
import { usePersistConfig } from "@/hooks/use-persist-config"
import { SectioningModeVisual } from "@/components/pipeline/stages/sectioning/components/SectioningModeVisual"
import { resolveSectioningStartStage } from "@/components/pipeline/stages/sectioning/SectioningLandingPage.helpers"
import { SectioningLandingCanvas } from "../sectioning/SectioningLandingCanvas"
import { SectioningNrCanvas } from "./nr-canvas/stages/Sectioning"
import { useVariant } from "@/components/app/lab/variants"
import { RebuildLine, SectioningSetupSettings } from "../setup/sectioning/SetupLandingSettings"
import { STAGE_LINE } from "../setup/copy"

type SectioningModeKey = "dynamic" | "page"

export function SectioningLanding({ bookLabel, beforeRun }: { bookLabel: string; beforeRun?: ReactNode }) {
  const { t } = useLingui()
  const { data: bookConfigData } = useBookConfig(bookLabel)
  const { data: pages, isLoading: pagesLoading } = usePages(bookLabel)
  const { data: splitStatus, isLoading: splitStatusLoading } = useSplitStatus(bookLabel)
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const persist = usePersistConfig(bookLabel)
  const { apiKey } = useApiKey()
  const { queueRun } = useBookRun()
  const status = useStageStatus("sectioning")
  const gate = useLandingRunGate(bookLabel, "sectioning")
  const extractStatus = useStageStatus("extract")
  const extractReady = extractStatus.isCompleted
  const extractCovered = extractStatus.isCompleted || extractStatus.isRunning
  const hasExtractedPages = (pages?.length ?? 0) > 0
  const hasAssembledPages = hasExtractedPages && splitStatus?.hasMergeActivity === true
  const resolvingStoredState =
    !extractCovered && (pagesLoading || (hasExtractedPages && splitStatusLoading))

  const [sectioningMode, setSectioningMode] = useState<SectioningModeKey>("dynamic")
  const [generateActivities, setGenerateActivities] = useState(true)
  const nrcanvas = useVariant("nrcanvas")
  // Lab `setupux` a/b: the plain wording of the before-run panel (extract-sectioning design §2.7).
  const plain = useVariant("setupux") !== "current"

  const merged = activeConfigData?.merged as Record<string, unknown> | undefined

  const activityNames = useMemo(() => {
    if (!merged) return [] as string[]
    const sectionTypes = (merged.section_types ?? {}) as Record<string, unknown>
    const strategies = (merged.render_strategies ?? {}) as Record<string, { render_type?: string }>
    const names = new Set<string>()
    for (const key of Object.keys(sectionTypes)) {
      if (key.startsWith("activity_")) names.add(key)
    }
    for (const [name, strat] of Object.entries(strategies)) {
      if (strat?.render_type === "activity") names.add(name)
    }
    return Array.from(names)
  }, [merged])

  const activitiesEnabled = activityNames.length > 0 && generateActivities

  useEffect(() => {
    if (!activeConfigData) return
    const m = activeConfigData.merged as Record<string, unknown>
    if (m.page_sectioning && typeof m.page_sectioning === "object") {
      const ps = m.page_sectioning as Record<string, unknown>
      if (ps.mode === "page" || ps.mode === "dynamic") setSectioningMode(ps.mode)
    }
    setGenerateActivities(m.generate_activities !== false)
  }, [activeConfigData])

  const handleModeChange = (value: SectioningModeKey) => {
    setSectioningMode(value)
    const existingPS = (bookConfigData?.config?.page_sectioning ?? {}) as Record<string, unknown>
    persist({ page_sectioning: { ...existingPS, mode: value } })
  }

  const handleActivityDetectionChange = (next: boolean) => {
    if (activityNames.length === 0) return
    setGenerateActivities(next)
    persist({ generate_activities: next })
  }

  const handleRun = () => {
    if (gate.blocked || status.isRunning || resolvingStoredState) return
    const fromStage = resolveSectioningStartStage(extractCovered, hasAssembledPages)
    queueRun({ fromStage, toStage: "sectioning", apiKey })
  }

  const modeOptions = useMemo(
    () => [
      { value: "dynamic" as const, label: t`Dynamic` },
      { value: "page" as const, label: t`By Page` },
    ],
    [t],
  )

  return (
    <StepLandingShell
      title={<Trans>Sectioning</Trans>}
      description={
        plain ? (
          t(STAGE_LINE.sectioning)
        ) : (
          <Trans>
            Group each page's text and images into typed sections with a
            structured content tree. Sections drive how downstream stages
            render, translate, and read the book aloud.
          </Trans>
        )
      }
      notice={
        <>
          {status.hasError && <RunErrorNotice label={bookLabel} stage="sectioning" />}
          {extractReady ? (
            plain ? <RebuildLine stageSlug="sectioning" /> : <CascadeWarning stageSlug="sectioning" />
          ) : !extractCovered && hasAssembledPages ? (
            <LandingPageWarning
              stageSlug="sectioning"
              variant="prereq"
              title={<Trans>Book hierarchy needs rebuilding</Trans>}
              description={
                <Trans>
                  Running Sectioning will rebuild the book-wide outline from the
                  merged pages, then apply it without re-running PDF extraction.
                </Trans>
              }
            />
          ) : !extractCovered ? (
            <LandingPageWarning
              stageSlug="sectioning"
              variant="prereq"
              title={<Trans>Extract hasn't run yet</Trans>}
              description={
                <Trans>
                  Running Sectioning will run Extract first, then section the
                  extracted pages.
                </Trans>
              }
            />
          ) : null}
        </>
      }
      beforeRun={beforeRun}
      bookLabel={bookLabel}
      stageSlug="sectioning"
      isRunning={status.isRunning}
      isCompleted={status.isCompleted}
      hasError={status.hasError}
      canRun={true}
      extraDisabled={gate.blocked || resolvingStoredState}
      disabledReason={gate.disabledReason}
      rerunLabel={plain ? <Trans>Split again</Trans> : <Trans>Re-run</Trans>}
      onRun={handleRun}
      canvas={
        nrcanvas === "current" ? (
          <SectioningLandingCanvas bookLabel={bookLabel} mode={sectioningMode} />
        ) : (
          <SectioningNrCanvas
            bookLabel={bookLabel}
            concept={nrcanvas}
            mode={sectioningMode}
            fallback={<SectioningLandingCanvas bookLabel={bookLabel} mode={sectioningMode} />}
          />
        )
      }
    >
      {plain ? (
        <SectioningSetupSettings
          label={bookLabel}
          mode={sectioningMode}
          onMode={handleModeChange}
          findExercises={activitiesEnabled}
          findExercisesDisabled={activityNames.length === 0}
          onFindExercises={handleActivityDetectionChange}
        />
      ) : (
      <>
      <SettingsCard>
        <SettingsField
          label={<Trans>Sectioning Mode</Trans>}
          labelAction={
            <SettingExplainer
              visual={<SectioningModeVisual />}
            />
          }
          hint={
            sectioningMode === "page" ? (
              <Trans>
                Treat each page as a single section. Best for storybooks and
                self-contained pages.
              </Trans>
            ) : (
              <Trans>
                Keep pages whole by default, but split when distinct activity
                types are detected on the same page.
              </Trans>
            )
          }
        >
          <SegmentedControl
            options={modeOptions}
            value={sectioningMode}
            onValueChange={handleModeChange}
          />
        </SettingsField>
      </SettingsCard>

      <ToggleCard
        title={<Trans>Activity Detection</Trans>}
        description={
          <Trans>
            Detects exercises and quizzes embedded in the book and classifies
            them as their own sections so they can render as interactive
            elements downstream.
          </Trans>
        }
        checked={activitiesEnabled}
        disabled={activityNames.length === 0}
        onCheckedChange={handleActivityDetectionChange}
      />
      </>
      )}
    </StepLandingShell>
  )
}
