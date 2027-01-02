import { useState, useEffect, useMemo , type ReactNode } from "react"
import { flushSync } from "react-dom"
import { Trans, useLingui } from "@lingui/react/macro"
import { StepLandingShell } from "./StepLandingShell"
import { useLandingRunGate } from "./useLandingRunGate"
import { RunErrorNotice } from "../shared/RunErrorNotice"
import { PrereqGuard } from "@/components/pipeline/components/PrereqGuard"
import {
  SettingsCard,
  SettingsField,
} from "./ui/SettingsCard"
import { guideTextId } from "./guides/guide"
import { SettingGuide } from "./guides/SettingGuide"
import { titlesGuide } from "./guides/content/toc"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { useActiveConfig } from "@/hooks/use-debug"
import { useToc } from "@/hooks/use-toc"
import { useStageStatus } from "@/hooks/use-stage-status"
import { useApiKey } from "@/hooks/use-api-key"
import { usePersistConfig } from "@/hooks/use-persist-config"
import { useSavedBefore } from "@/hooks/config-draft"
import { useWasWords } from "./ui/WasChip"
import { prefersReducedMotion } from "@/lib/utils"
import type { TocModeKey } from "@/components/pipeline/stages/toc/components/TocPreview"
import { TocNrCanvas } from "./nr-canvas/stages/Toc"
import { useConsentedQueueRun } from "@/components/app/screens/pipeline/runs/ProtectedRunConsent"

export function TocLanding({ bookLabel, beforeRun }: { bookLabel: string; beforeRun?: ReactNode }) {
  const { t } = useLingui()
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const persist = usePersistConfig(bookLabel)
  const { apiKey } = useApiKey()
  const queueRun = useConsentedQueueRun()
  const status = useStageStatus("toc")
  const { data: toc } = useToc(bookLabel)
  const savedEmpty = !!toc && toc.entries.length === 0 && toc.source !== "ai"
  const storyboardStatus = useStageStatus("storyboard")
  const storyboardReady = storyboardStatus.isCompleted
  const gate = useLandingRunGate(bookLabel, "toc", [
    { ok: storyboardReady, reason: <Trans>Run Storyboard first. The table of contents lists the pages it lays out.</Trans> },
  ])

  const [tocMode, setTocMode] = useState<TocModeKey>("extract")

  useEffect(() => {
    if (!activeConfigData) return
    const m = activeConfigData.merged as Record<string, unknown>
    if (m.toc_mode === "extract" || m.toc_mode === "dynamic") {
      setTocMode(m.toc_mode)
    }
  }, [activeConfigData])

  const handleModeChange = (value: TocModeKey) => {
    const update = () => {
      setTocMode(value)
      persist({ toc_mode: value })
    }
    const reduceMotion = prefersReducedMotion()
    const doc = typeof document !== "undefined" ? document : null
    if (!doc || typeof doc.startViewTransition !== "function" || reduceMotion) {
      update()
      return
    }
    doc.startViewTransition(() => {
      flushSync(update)
    })
  }

  const handleRun = () => {
    if (gate.blocked || status.isRunning) return
    void queueRun({ fromStage: "toc", toStage: "toc", apiKey })
  }

  const modeOptions = useMemo(
    () => [
      { value: "extract" as const, label: t`Book's headings`, describedBy: guideTextId(titlesGuide, "extract") },
      { value: "dynamic" as const, label: t`Written by AI`, describedBy: guideTextId(titlesGuide, "dynamic") },
    ],
    [t],
  )
  const wasWords = useWasWords()
  const modeBefore = useSavedBefore(bookLabel)("toc_mode")
  const nameBefore = modeBefore && modeOptions.find((option) => option.value === modeBefore.value)?.label

  return (
    <StepLandingShell
      title={<Trans>Table of contents</Trans>}
      description={<Trans>Use the book's headings, or let AI write the titles.</Trans>}
      notice={status.hasError ? <RunErrorNotice label={bookLabel} stage="toc" /> : undefined}
      beforeRun={beforeRun}
      bookLabel={bookLabel}
      stageSlug="toc"
      nothingFacts={{ tocMode, savedEmpty }}
      isRunning={status.isRunning}
      isCompleted={status.isCompleted}
      hasError={status.hasError}
      canRun={true}
      extraDisabled={gate.blocked}
      disabledReason={gate.disabledReason}
      rerunLabel={<Trans>Re-run</Trans>}
      onRun={handleRun}
      canvas={
        <TocNrCanvas bookLabel={bookLabel} concept="a" dynamic={tocMode === "dynamic"} />
      }
    >

      <PrereqGuard
        upstreamSlug="storyboard"
        stageSlug="toc"
        description={
          <Trans>
            The table of contents lists the pages Storyboard lays out.
            Finish Storyboard first.
          </Trans>
        }
      />

      <SettingsCard>
        <SettingGuide guide={titlesGuide} value={tocMode}>
          <SettingsField
            label={<Trans>Titles</Trans>}
            suggest="toc.mode"
            was={nameBefore && wasWords.was(nameBefore)}
            hint={
              tocMode === "extract" ? (
                <Trans>Use the headings as they are in the book. Quick, no AI.</Trans>
              ) : (
                <Trans>
                  The AI writes a short title for each part of the book. Best for
                  storybooks or books without headings.
                </Trans>
              )
            }
          >
            <SegmentedControl
              options={modeOptions}
              value={tocMode}
              onValueChange={handleModeChange}
            />
          </SettingsField>
        </SettingGuide>
      </SettingsCard>
    </StepLandingShell>
  )
}
