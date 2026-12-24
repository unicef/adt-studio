import { useState, useEffect, useMemo, useRef, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { StepLandingShell } from "./StepLandingShell"
import { useLandingRunGate } from "./useLandingRunGate"
import { RunErrorNotice } from "../shared/RunErrorNotice"
import { CascadeWarning } from "@/components/pipeline/components/CascadeWarning"
import { LandingPageWarning } from "@/components/pipeline/components/LandingPageWarning"
import { SettingsCard, SettingsField } from "./ui/SettingsCard"
import { ToggleCard } from "./ui/ToggleCard"
import { guideTextId } from "./guides/guide"
import { SettingGuide } from "./guides/SettingGuide"
import { activitiesGuide, splitGuide } from "./guides/content/sectioning"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { useBookConfig } from "@/hooks/use-book-config"
import { usePages } from "@/hooks/use-pages"
import { useSplitStatus } from "@/hooks/use-parts"
import { useActiveConfig } from "@/hooks/use-debug"
import { useStageStatus } from "@/hooks/use-stage-status"
import { useApiKey } from "@/hooks/use-api-key"
import { useSectioningModeConfirmation } from "@/hooks/use-sectioning-mode-confirmation"
import { usePersistConfig } from "@/hooks/use-persist-config"
import { useSavedBefore } from "@/hooks/config-draft"
import { useWasWords } from "./ui/WasChip"
import { resolveSectioningStartStage } from "@/components/pipeline/stages/sectioning/SectioningLandingPage.helpers"
import { SectioningLandingCanvas } from "../sectioning/SectioningLandingCanvas"
import { SectioningNrCanvas } from "./nr-canvas/stages/Sectioning"
import { useConsentedQueueRun } from "@/components/app/screens/pipeline/runs/ProtectedRunConsent"

type SectioningModeKey = "dynamic" | "page"

export function SectioningLanding({ bookLabel, beforeRun }: { bookLabel: string; beforeRun?: ReactNode }) {
  const { t } = useLingui()
  const { data: bookConfigData } = useBookConfig(bookLabel)
  const { data: pages, isLoading: pagesLoading, isError: pagesError } = usePages(bookLabel)
  const { data: splitStatus, isLoading: splitStatusLoading } = useSplitStatus(bookLabel)
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const persist = usePersistConfig(bookLabel)
  const { apiKey } = useApiKey()
  const queueRun = useConsentedQueueRun()
  const status = useStageStatus("sectioning")
  const gate = useLandingRunGate(bookLabel, "sectioning")
  const extractStatus = useStageStatus("extract")
  const extractReady = extractStatus.isCompleted
  const extractCovered = extractStatus.isCompleted || extractStatus.isRunning
  const hasExtractedPages = (pages?.length ?? 0) > 0
  const hasAssembledPages = hasExtractedPages && splitStatus?.hasMergeActivity === true
  const resolvingStoredState =
    !extractCovered && (pagesLoading || (!hasExtractedPages && pagesError) || (hasExtractedPages && splitStatusLoading))

  const [sectioningMode, setSectioningMode] = useState<SectioningModeKey>("dynamic")
  const [generateActivities, setGenerateActivities] = useState(true)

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
    // Any other stored mode runs as Dynamic, so that is what it shows (as develop).
    setSectioningMode((m.page_sectioning as { mode?: unknown } | undefined)?.mode === "page" ? "page" : "dynamic")
    setGenerateActivities(m.generate_activities !== false)
  }, [activeConfigData])

  // Develop's question before the mode of a book that already has parts is changed. It opens after the click, so the
  // save reads the config as it is once confirmed.
  const persistRef = useRef(persist)
  persistRef.current = persist
  const configRef = useRef(bookConfigData)
  configRef.current = bookConfigData
  const modeConfirmation = useSectioningModeConfirmation(bookLabel, !bookConfigData)
  const savedBefore = useSavedBefore(bookLabel)
  const modeBefore = savedBefore("page_sectioning.mode")
  const handleModeChange = (value: SectioningModeKey) => {
    if (value === sectioningMode) return
    const change = () => {
      setSectioningMode(value)
      const existingPS = (configRef.current?.config?.page_sectioning ?? {}) as Record<string, unknown>
      persistRef.current({ page_sectioning: { ...existingPS, mode: value } })
    }
    // In Settings, going back to the saved mode changes nothing in the book: there is nothing to ask.
    if (modeBefore?.value === value) change()
    else modeConfirmation.request(value, change)
  }

  const handleActivityDetectionChange = (next: boolean) => {
    if (activityNames.length === 0) return
    setGenerateActivities(next)
    persist({ generate_activities: next })
  }

  const handleRun = () => {
    if (gate.blocked || status.isRunning || resolvingStoredState) return
    // As develop: any extracted page means Sectioning runs on it (starting at Extract is refused with 409).
    const fromStage = resolveSectioningStartStage(extractCovered, hasExtractedPages)
    void queueRun({ fromStage, toStage: "sectioning", apiKey })
  }

  const modeOptions = useMemo(
    () => [
      { value: "dynamic" as const, label: t`By activity`, describedBy: guideTextId(splitGuide, "dynamic") },
      { value: "page" as const, label: t`One part per page`, describedBy: guideTextId(splitGuide, "page") },
    ],
    [t],
  )
  const wasWords = useWasWords()
  const nameBefore = modeBefore && modeOptions.find((option) => option.value === modeBefore.value)?.label

  return (
    <StepLandingShell
      title={<Trans>Sectioning</Trans>}
      description={<Trans>Groups each page's text and pictures into parts.</Trans>}
      notice={
        <>
          {status.hasError && <RunErrorNotice label={bookLabel} stage="sectioning" />}
          {extractReady ? (
            <CascadeWarning stageSlug="sectioning" />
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
      disabledReason={gate.disabledReason ?? (!hasExtractedPages && pagesError ? <Trans>Unable to load pages. Refresh and try again.</Trans> : undefined)}
      rerunLabel={<Trans>Re-run</Trans>}
      onRun={handleRun}
      canvas={
        <SectioningNrCanvas
            bookLabel={bookLabel}
            concept="a"
            mode={sectioningMode}
            fallback={<SectioningLandingCanvas bookLabel={bookLabel} mode={sectioningMode} />}
          />
      }
    >
      {modeConfirmation.state?.preferenceChanged && (
        <p role="status" className="text-[13px] leading-5 text-muted-foreground">
          <Trans>Generation preferences changed or their history is unknown. Saved content remains usable. Existing pages are kept unless you explicitly replace them.</Trans>
        </p>
      )}
      <SettingsCard>
        <SettingGuide guide={splitGuide} value={sectioningMode}>
          <SettingsField
            label={<Trans>How to split</Trans>}
            was={nameBefore && wasWords.was(nameBefore)}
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
              options={modeOptions.map((option) => ({ ...option, disabled: modeConfirmation.busy }))}
              value={sectioningMode}
              onValueChange={handleModeChange}
            />
          </SettingsField>
        </SettingGuide>
      </SettingsCard>
      {modeConfirmation.dialog}

      <ToggleCard
        title={<Trans>Find activities</Trans>}
        description={
          <Trans>
            Detects exercises and quizzes embedded in the book and classifies
            them as their own sections so they can render as interactive
            elements downstream.
          </Trans>
        }
        checked={activitiesEnabled}
        disabled={activityNames.length === 0}
        changed={savedBefore("generate_activities") !== null}
        onCheckedChange={handleActivityDetectionChange}
        guide={activitiesGuide(activitiesEnabled)}
      />
    </StepLandingShell>
  )
}
