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
import { SettingExplainer } from "./ui/SettingExplainer"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { useActiveConfig } from "@/hooks/use-debug"
import { useStageStatus } from "@/hooks/use-stage-status"
import { useBookRun } from "@/hooks/use-book-run"
import { useApiKey } from "@/hooks/use-api-key"
import { usePersistConfig } from "@/hooks/use-persist-config"
import { prefersReducedMotion } from "@/lib/utils"
import type { TocModeKey } from "@/components/pipeline/stages/toc/components/TocPreview"
import { useVariant } from "@/components/app/lab/variants"
import { TocCanvas } from "./book-canvas/TocCanvas"
import { TocNrCanvas } from "./nr-canvas/stages/Toc"
import { TocModeVisual } from "@/components/pipeline/stages/toc/components/TocModeVisual"

export function TocLanding({ bookLabel, beforeRun }: { bookLabel: string; beforeRun?: ReactNode }) {
  const { t } = useLingui()
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const persist = usePersistConfig(bookLabel)
  const { apiKey } = useApiKey()
  const { queueRun } = useBookRun()
  const status = useStageStatus("toc")
  const storyboardStatus = useStageStatus("storyboard")
  const storyboardReady = storyboardStatus.isCompleted
  const gate = useLandingRunGate(bookLabel, "toc", [
    { ok: storyboardReady, reason: <Trans>Run Storyboard first. The table of contents lists the pages it lays out.</Trans> },
  ])

  const [tocMode, setTocMode] = useState<TocModeKey>("extract")
  const pagesWall = useVariant("nrwall") === "pages"
  const nrcanvas = useVariant("nrcanvas")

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
    queueRun({ fromStage: "toc", toStage: "toc", apiKey })
  }

  const modeOptions = useMemo(
    () => [
      { value: "extract" as const, label: t`Use the book's headings` },
      { value: "dynamic" as const, label: t`Let AI write titles` },
    ],
    [t],
  )


  return (
    <StepLandingShell
      title={<Trans>Table of contents</Trans>}
      description={<Trans>Build a contents list that lets readers jump to any part of the book. Use the book's own headings, or let AI write a short title for each part.</Trans>}
      notice={status.hasError ? <RunErrorNotice label={bookLabel} stage="toc" /> : undefined}
      beforeRun={beforeRun}
      bookLabel={bookLabel}
      stageSlug="toc"
      nothingFacts={{ tocMode }}
      isRunning={status.isRunning}
      isCompleted={status.isCompleted}
      hasError={status.hasError}
      canRun={true}
      extraDisabled={gate.blocked}
      disabledReason={gate.disabledReason}
      rerunLabel={<Trans>Re-run</Trans>}
      onRun={handleRun}
      canvas={
        nrcanvas === "current" ? (
          <TocCanvas bookLabel={bookLabel} dynamic={tocMode === "dynamic"} pagesWall={pagesWall} />
        ) : (
          <TocNrCanvas bookLabel={bookLabel} concept={nrcanvas} dynamic={tocMode === "dynamic"} />
        )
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
        <SettingsField
          label={<Trans>Contents style</Trans>}
          suggest="toc.mode"
          labelAction={<SettingExplainer visual={<TocModeVisual />} />}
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
      </SettingsCard>
    </StepLandingShell>
  )
}
