import { Trans } from "@lingui/react/macro"
import { RotateCcw } from "lucide-react"
import { STAGES } from "@/components/pipeline/stage-config"
import { useStageRerun } from "@/components/app/screens/pipeline/runs/useStageRerun"
import { useRerunConfirm } from "@/components/app/screens/pipeline/runs/useRerunConfirm"

/**
 * The bar at the bottom of Extract / Sectioning settings (extract-sectioning design §2.7): when the settings apply,
 * what running again rebuilds, and the run-again button (through the usual re-run confirm).
 */
export function SettingsRerunBar({ label, slug }: { label: string; slug: "extract" | "sectioning" }) {
  const confirm = useRerunConfirm(slug, useStageRerun(label, slug))
  const hex = STAGES.find((stage) => stage.slug === slug)?.hex
  return (
    <div className="sticky bottom-0 z-10 mx-4 mt-6 flex items-center gap-3 rounded-xl border bg-card/95 px-4 py-2.5 shadow-sm backdrop-blur-sm">
      <p className="min-w-0 flex-1 text-[12.5px] leading-snug text-muted-foreground">
        {slug === "extract" ? (
          <>
            <span className="font-semibold text-foreground">
              <Trans>These apply when you read the PDF again.</Trans>
            </span>{" "}
            <Trans>Reading again rebuilds the parts and the Storyboard.</Trans>
          </>
        ) : (
          <>
            <span className="font-semibold text-foreground">
              <Trans>These apply when you split the book again.</Trans>
            </span>{" "}
            <Trans>Splitting again rebuilds the Storyboard.</Trans>
          </>
        )}
      </p>
      <button
        type="button"
        disabled={!confirm.canRun}
        onClick={confirm.request}
        style={{ background: hex }}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-3 text-[12.5px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        <RotateCcw aria-hidden className="size-3.5" />
        {slug === "extract" ? <Trans>Read again</Trans> : <Trans>Split again</Trans>}
      </button>
      {confirm.dialogs}
    </div>
  )
}
