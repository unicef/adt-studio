import { Check } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { GUIDE_STEPS, type GuideStepKey } from "./steps"
import type { GuideStepState } from "./StepsRail"

/** Setup guide step 7 (extract-sectioning design §4.2): one row per step with its result and `Change`. */
export function SummaryStep({ steps, onOpen }: { steps: readonly GuideStepState[]; onOpen: (key: GuideStepKey) => void }) {
  const { i18n } = useLingui()
  return (
    <div className="flex h-full min-h-0 flex-col gap-2 overflow-y-auto pb-24">
      <p className="text-[15px] font-semibold text-foreground">
        <Trans>The book is ready to lay out.</Trans>
      </p>
      <ol className="flex flex-col divide-y rounded-xl border bg-card">
        {GUIDE_STEPS.filter((step) => step.key !== "summary").map((step, index) => {
          const state = steps.find((entry) => entry.key === step.key)
          return (
            <li key={step.key} className="flex min-h-14 items-center gap-3 px-4 py-2">
              <span
                aria-hidden
                className={cn(
                  "grid size-6 shrink-0 place-items-center rounded-full font-mono text-[11.5px] font-bold",
                  state?.status === "done" ? "bg-emerald-600 text-white" : state?.status === "open" ? "bg-[#f59e0b] text-white dark:text-[#1b1b20]" : "border border-dashed text-muted-foreground",
                )}
              >
                {state?.status === "done" ? <Check className="size-3.5" strokeWidth={3} /> : index + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-semibold text-foreground">{i18n._(step.name)}</span>
                <span className={cn("block text-[12.5px]", state?.status === "open" ? "font-semibold text-[#b45309] dark:text-[#fbbf24]" : "text-muted-foreground")}>{state?.fact}</span>
              </span>
              <button type="button" onClick={() => onOpen(step.key)} className="h-8 shrink-0 rounded-md px-2.5 text-[12.5px] font-semibold text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                <Trans>Change</Trans>
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
