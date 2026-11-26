import { Check } from "lucide-react"
import { useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { GROUP_NAME, GUIDE_STEPS, type GuideGroup, type GuideStepKey } from "./steps"

export interface GuideStepState {
  key: GuideStepKey
  /** done: ticked · open: n to check (amber) · todo: not done yet. */
  status: "done" | "open" | "todo"
  fact: string
}

/**
 * The Setup guide's steps (extract-sectioning design §4.1): number or tick, name, one fact line, in three groups.
 * The same component on Extract and Sectioning, so the two read as one screen. Narrow (the 72 px strip): numbers
 * only, names in `title` and `aria-label`.
 */
export function StepsRail({ steps, current, onOpen, hex }: { steps: readonly GuideStepState[]; current: GuideStepKey; onOpen: (key: GuideStepKey) => void; hex: string }) {
  const { t, i18n } = useLingui()
  const groups: GuideGroup[] = ["read", "split", "then"]
  return (
    <nav aria-label={t`Set up the book`} style={{ ["--guide-hex" as string]: hex }} className="@container/steps flex h-full min-h-0 flex-col gap-3 overflow-y-auto px-2.5 py-3">
      {groups.map((group) => (
        <div key={group} className="flex flex-col gap-1">
          <p className="px-1.5 text-[10.5px] font-semibold tracking-[0.08em] text-muted-foreground uppercase @max-[140px]/steps:sr-only">{i18n._(GROUP_NAME[group])}</p>
          <ol className="flex flex-col gap-1">
            {GUIDE_STEPS.filter((step) => step.group === group).map((step) => {
              const index = GUIDE_STEPS.indexOf(step)
              const state = steps.find((entry) => entry.key === step.key)
              const on = step.key === current
              const name = i18n._(step.name)
              return (
                <li key={step.key}>
                  <button
                    type="button"
                    onClick={() => onOpen(step.key)}
                    aria-current={on ? "step" : undefined}
                    aria-label={`${index + 1}. ${name}. ${state?.fact ?? ""}`}
                    title={name}
                    className={cn(
                      "flex w-full items-start gap-2.5 rounded-lg px-1.5 py-1.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none @max-[140px]/steps:justify-center",
                      on ? "bg-[color-mix(in_oklab,var(--guide-hex)_10%,var(--card))] outline-2 -outline-offset-2 outline-[color-mix(in_oklab,var(--guide-hex)_70%,black)] dark:outline-[color-mix(in_oklab,var(--guide-hex)_62%,white)]" : "hover:bg-muted",
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "grid size-6 shrink-0 place-items-center rounded-full font-mono text-[11.5px] font-bold",
                        state?.status === "done"
                          ? "bg-emerald-600 text-white dark:bg-emerald-500"
                          : state?.status === "open"
                            ? "bg-[#f59e0b] text-white dark:bg-[#fbbf24] dark:text-[#1b1b20]"
                            : "border border-dashed border-muted-foreground/50 text-muted-foreground",
                      )}
                    >
                      {state?.status === "done" ? <Check className="size-3.5" strokeWidth={3} /> : index + 1}
                    </span>
                    <span aria-hidden className="flex min-w-0 flex-col @max-[140px]/steps:hidden">
                      <span className={cn("truncate text-[12.5px] font-semibold", on ? "text-foreground" : "text-foreground/85")}>{name}</span>
                      <span className={cn("truncate text-[11.5px]", state?.status === "open" ? "font-semibold text-[#b45309] dark:text-[#fbbf24]" : "text-muted-foreground")}>{state?.fact}</span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
        </div>
      ))}
    </nav>
  )
}
