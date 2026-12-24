import { type CSSProperties, type ReactNode } from "react"
import { Loader2 } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { RunMeterBar } from "@/components/app/screens/pipeline/runs/view/RunMeterBar"
import { countText } from "@/components/app/screens/pipeline/runs/view/stepCopy"
import { useRunProgress } from "@/components/app/screens/pipeline/runs/view/useRunProgress"
import { tint } from "@/components/app/screens/pipeline/shared/tint"
import { STAGES } from "@/components/pipeline/stage-config"
import { cn } from "@/lib/utils"
import { LandingStageContext } from "./landingStage"
import { NrOutcomeContext } from "./nr-canvas/outcomeModel"

/** In the window a start page's cards are plain blocks: the window is the card. */
const PLAIN_CARDS = cn(
  "flex flex-col gap-7 [&_[data-settings-card]]:rounded-none [&_[data-settings-card]]:border-0 [&_[data-settings-card]]:bg-transparent [&_[data-settings-card]]:p-0 [&_[data-settings-card]]:shadow-none",
)

/** A start page's choices on their own, in the step's Settings window: no picture, no run button; the window has the footer. */
export function ChoicesPanel({ stageSlug, isRunning, alert, accentInk, children }: { stageSlug: string; isRunning: boolean; alert?: ReactNode; accentInk: string; children: ReactNode }) {
  const { t, i18n } = useLingui()
  const hex = STAGES.find((stage) => stage.slug === stageSlug)?.hex ?? "#4b5563"
  const progress = useRunProgress(stageSlug)
  const running = isRunning || (!!progress && progress.phase !== "idle")
  const waitingName = progress?.waitingFor?.label ?? t`another stage`
  const step = progress?.stepLabel ?? ""
  const counted = progress?.done != null && progress.total != null ? countText(i18n, progress.done, progress.total, progress.unit) : null
  const title = progress?.phase === "queued" ? t`Waiting for ${waitingName}` : progress?.phase === "cancelling" ? t`Stopping…` : counted ? `${step} · ${counted}` : `${step}…`

  return (
    <div
      className={cn("flex flex-col gap-7 pb-2", accentInk)}
      style={{ "--tint": hex, "--accent-color": hex, "--ring": hex, "--run-hex": hex, "--accent-color-soft": tint(hex, 0.12) } as CSSProperties}
    >
      <LandingStageContext.Provider value={stageSlug}>
        <NrOutcomeContext.Provider value={{ outcome: null, view: "a" }}>
          {running ? (
            <div role="status" className="flex items-center gap-3.5 rounded-xl border border-[color:color-mix(in_oklab,var(--accent-color)_35%,transparent)] bg-[var(--accent-color-soft)] px-4 py-3">
              <Loader2 aria-hidden className="size-4 shrink-0 animate-spin text-[color:var(--accent-ink)] motion-reduce:animate-none" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-[14px] leading-[18px] font-semibold text-foreground">{title}</span>
                <span className="text-[13px] leading-[18px] text-muted-foreground">
                  <Trans>Settings used for this run. They unlock when it finishes.</Trans>
                </span>
              </span>
              {counted && (
                <span aria-hidden className="w-[180px] shrink-0">
                  <RunMeterBar done={progress?.done} total={progress?.total} queued={false} frozen={false} />
                </span>
              )}
            </div>
          ) : (
            alert
          )}
          <div inert={running} className={cn(PLAIN_CARDS, "transition-opacity duration-200 motion-reduce:transition-none", running && "opacity-50")}>
            {children}
          </div>
        </NrOutcomeContext.Provider>
      </LandingStageContext.Provider>
    </div>
  )
}
