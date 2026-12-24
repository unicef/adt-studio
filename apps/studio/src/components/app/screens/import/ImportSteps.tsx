import { Fragment } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Check, X } from "lucide-react"
import { cn } from "@/lib/utils"

export type ImportStep = 1 | 2 | 3

/** Where the import is. `failed` marks the step it stopped at: a file that can't be read stops at the first one. */
export function ImportSteps({ current, failed = null }: { current: ImportStep; failed?: ImportStep | null }) {
  const { t } = useLingui()
  const steps = [t`Select archive`, t`Review`, t`Import`]
  return (
    <ol aria-label={t`Import progress`} className="flex shrink-0 items-center gap-2.5 text-[13px]">
      {steps.map((label, index) => {
        const number = index + 1
        const done = number < current
        const stopped = number === failed
        const here = number === current
        return (
          <Fragment key={label}>
            {index > 0 && <li aria-hidden className="h-px w-7 bg-border" />}
            <li
              aria-current={here ? "step" : undefined}
              className={cn(
                "flex items-center gap-2 whitespace-nowrap",
                stopped ? "font-semibold text-red-700 dark:text-red-300" : here ? "font-semibold" : "text-muted-foreground",
              )}
            >
              <span
                className={cn(
                  "grid size-[22px] place-items-center rounded-full border text-[11.5px] font-semibold tabular-nums transition-colors duration-200 motion-reduce:transition-none",
                  stopped
                    ? "border-red-700 bg-red-700 text-white"
                    : done
                      ? "border-emerald-300 bg-emerald-100 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300"
                      : here ? "border-brand-700 bg-brand-700 text-white dark:text-neutral-950" : "bg-card",
                )}
              >
                {stopped ? <X aria-hidden className="size-3" /> : done ? <Check aria-hidden className="size-3" /> : number}
              </span>
              {label}
              {stopped && <span className="sr-only"><Trans>Failed</Trans></span>}
              {done && <span className="sr-only"><Trans>Completed</Trans></span>}
            </li>
          </Fragment>
        )
      })}
    </ol>
  )
}
