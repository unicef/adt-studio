import { useLingui } from "@lingui/react/macro"
import { Check } from "lucide-react"
import { cn } from "@/lib/utils"
import type { ExportStepsState } from "./useExportSteps"

export function StepTiles({ steps }: { steps: ExportStepsState }) {
  const { t } = useLingui()
  return (
    <ol className="grid grid-cols-3 gap-6" aria-label={t`Steps`}>
      {steps.steps.map((step, index) => {
        const active = index === steps.index
        const done = index < steps.index
        return (
          <li key={step.key}>
            <button
              type="button"
              onClick={() => steps.setStep(step.key)}
              disabled={!steps.canOpen(step.key)}
              aria-current={active ? "step" : undefined}
              className={cn(
                "relative flex h-[58px] w-full items-center gap-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-(--export)/60 focus-visible:ring-inset disabled:cursor-default",
                "after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:origin-left after:bg-(--export) after:transition-transform after:duration-300 after:ease-out motion-reduce:after:transition-none",
                active ? "after:scale-x-100" : "after:scale-x-0",
              )}
            >
              <span
                className={cn(
                  "grid size-[22px] shrink-0 place-items-center rounded-full text-[12px] font-semibold tabular-nums",
                  active ? "bg-(--export-solid) text-white" : done ? "bg-(--export-wash) text-(--export-ink)" : "bg-muted text-muted-foreground",
                )}
              >
                {done ? <Check aria-hidden className="size-3" strokeWidth={2.5} /> : index + 1}
              </span>
              <span className="flex min-w-0 flex-col leading-[17px]">
                <span className={cn("truncate text-[13px]", active ? "font-semibold" : "font-medium", !active && !done && "text-muted-foreground")}>{step.title}</span>
                <span className="truncate text-[12px] text-muted-foreground">{step.short}</span>
              </span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}
