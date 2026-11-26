import type { ReactNode } from "react"
import { Link } from "@tanstack/react-router"
import { PencilLine, ToggleRight, History } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { StepLandingShell } from "./StepLandingShell"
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
import { EasyReadTextCanvas } from "./book-canvas/EasyReadTextCanvas"
import { EasyReadNrCanvas } from "./nr-canvas/stages/EasyRead"
import { useVariant } from "@/components/app/lab/variants"

export function EasyReadLanding({ bookLabel, beforeRun }: { bookLabel: string; beforeRun?: ReactNode }) {
  const { runEasyRead } = useRunEasyRead(bookLabel)
  const status = useStageStatus("easy-read")
  const storyboardReady = useStageStatus("storyboard").isCompleted
  const isFixedLayout = useIsFixedLayout(bookLabel)
  const nrcanvas = useVariant("nrcanvas")

  const gate = useLandingRunGate(bookLabel, "easy-read", [
    { ok: storyboardReady, reason: <Trans>Run Storyboard first — Easy Read simplifies the text it places on each page.</Trans> },
  ])

  return (
    <StepLandingShell
      title={<Trans>Easy Read</Trans>}
      description={<Trans>Write a simpler version of every paragraph. Readers can switch to it in the finished book; you can check and edit each one first.</Trans>}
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
      canvas={nrcanvas === "current" ? <EasyReadTextCanvas bookLabel={bookLabel} /> : <EasyReadNrCanvas bookLabel={bookLabel} concept={nrcanvas} />}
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

      <p className="mt-5 text-[13px] text-muted-foreground leading-relaxed">
        <Trans>
          Change how text is simplified in{" "}
          <Link
            to="/pipeline/$label/$step/settings"
            params={{ label: bookLabel, step: "easy-read" }}
            className="font-medium text-foreground underline underline-offset-2 hover:text-[var(--tint)] focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Advanced settings
          </Link>
          . After it runs, you can edit each paragraph in this step.
        </Trans>
      </p>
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
