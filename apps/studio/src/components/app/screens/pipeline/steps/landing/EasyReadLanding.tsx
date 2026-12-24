import type { ReactNode } from "react"
import { Link } from "@tanstack/react-router"
import { ChevronRight, PencilLine, ToggleRight, History } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { StepLandingShell } from "./StepLandingShell"
import { SettingsCard } from "./ui/SettingsCard"
import { guideTextId } from "./guides/guide"
import { SettingGuide } from "./guides/SettingGuide"
import { simplifiedGuide } from "./guides/content/easyRead"
import { useLandingRunGate } from "./useLandingRunGate"
import { RunErrorNotice } from "../shared/RunErrorNotice"
import { PrereqGuard } from "@/components/pipeline/components/PrereqGuard"
import {
  FixedLayoutWarningBanner,
  FixedLayoutWarningTitle,
  FixedLayoutWarningDescription,
} from "@/components/pipeline/components/FixedLayoutWarning"
import { useStageStatus } from "@/hooks/use-stage-status"
import { useIsFixedLayout } from "@/hooks/use-fixed-layout"
import { useRunEasyRead } from "@/components/pipeline/stages/easy-read/use-run-easy-read"
import { EasyReadNrCanvas } from "./nr-canvas/stages/EasyRead"

export function EasyReadLanding({ bookLabel, beforeRun }: { bookLabel: string; beforeRun?: ReactNode }) {
  const { runEasyRead } = useRunEasyRead(bookLabel)
  const status = useStageStatus("easy-read")
  const storyboardReady = useStageStatus("storyboard").isCompleted
  const isFixedLayout = useIsFixedLayout(bookLabel)

  const gate = useLandingRunGate(bookLabel, "easy-read", [
    { ok: storyboardReady, reason: <Trans>Run Storyboard first — Easy Read simplifies the text it places on each page.</Trans> },
  ])

  return (
    <StepLandingShell
      title={<Trans>Easy Read</Trans>}
      description={<Trans>Choose what readers get with the simpler text.</Trans>}
      notice={status.hasError ? <RunErrorNotice label={bookLabel} stage="easy-read" /> : undefined}
      beforeRun={beforeRun}
      bookLabel={bookLabel}
      stageSlug="easy-read"
      isRunning={status.isRunning}
      isCompleted={status.isCompleted}
      hasError={status.hasError}
      canRun={true}
      extraDisabled={gate.blocked}
      disabledReason={gate.disabledReason}
      rerunLabel={<Trans>Re-run</Trans>}
      onRun={() => void runEasyRead()}
      canvas={<EasyReadNrCanvas bookLabel={bookLabel} concept="a" />}
      runWarning={
        isFixedLayout
          ? {
              title: <FixedLayoutWarningTitle />,
              description: <FixedLayoutWarningDescription />,
            }
          : null
      }
    >
      <FixedLayoutWarningBanner show={isFixedLayout} stageSlug="easy-read" />

      <PrereqGuard
        upstreamSlug="storyboard"
        stageSlug="easy-read"
        description={
          <Trans>
            Easy Read rewrites the text Storyboard places on each page. Finish
            Storyboard first.
          </Trans>
        }
      />

      <ul className="flex flex-col gap-3.5">
        <FeatureRow
          icon={<ToggleRight className="size-4" strokeWidth={2} aria-hidden />}
          title={<Trans>Readers choose</Trans>}
          body={<Trans>Readers switch between the original and the simpler text in the finished book.</Trans>}
        />
        <FeatureRow
          icon={<PencilLine className="size-4" strokeWidth={2} aria-hidden />}
          title={<Trans>You can edit each one</Trans>}
          body={<Trans>Check each simpler paragraph next to the original and change it if needed.</Trans>}
        />
        <FeatureRow
          icon={<History className="size-4" strokeWidth={2} aria-hidden />}
          title={<Trans>Saved as versions</Trans>}
          body={<Trans>Every edit and every new run is saved, so you can always go back.</Trans>}
        />
      </ul>

      <SettingsCard className="mt-5 border-t">
        <SettingGuide guide={simplifiedGuide} value="change">
          <Link
            to="/pipeline/$label/$step/settings"
            params={{ label: bookLabel, step: "easy-read" }}
            aria-describedby={guideTextId(simplifiedGuide, "change")}
            className="flex items-center gap-3 rounded-lg border bg-background px-3.5 py-3 transition-colors duration-150 outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-[color:var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span data-guide-label="" className="text-[13px] leading-5 font-semibold text-foreground">
                <Trans>How the text is simplified</Trans>
              </span>
              <span className="text-[12.5px] leading-[18px] text-muted-foreground">
                <Trans>See or change the AI instructions</Trans>
              </span>
            </span>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </Link>
        </SettingGuide>
      </SettingsCard>
    </StepLandingShell>
  )
}

function FeatureRow({
  icon,
  title,
  body,
}: {
  icon: ReactNode
  title: ReactNode
  body: ReactNode
}) {
  return (
    <li className="flex items-start gap-3">
      <span className="mt-0.5 shrink-0 text-[var(--tint)]">{icon}</span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[13px] font-semibold text-foreground">{title}</span>
        <p className="text-[12.5px] leading-relaxed text-muted-foreground">{body}</p>
      </div>
    </li>
  )
}
