import type { MessageDescriptor } from "@lingui/core"
import { msg } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { STEPS, type StepId } from "./steps"

const NAME: Record<StepId, MessageDescriptor> = {
  upload: msg`Upload`,
  reading: msg`Reading`,
  check: msg`Check`,
  create: msg`Set up`,
}

/**
 * Upload · Reading · Check · Set up, as one quiet line: "Step 3 of 4 · Check", with four dots on the
 * right. The steps already done open again from their dot (unless the book is being created).
 * `failed` marks the current step when something went wrong there, `complete` fills every dot once
 * the book is made. On Check, `checkPlace` makes its pill longer and fills it as Check's screens are
 * passed, so Check's progress needs no indicator of its own. `ahead` is a step
 * past the current one that opens too (Set up, once every Check screen is passed).
 */
export function Stepper({ at, shown, failed, locked, complete, ahead = null, onGo, checkPlace = null }: { at: StepId; shown: StepId; failed: boolean; locked: boolean; complete: boolean; ahead?: StepId | null; onGo: (step: StepId) => void; checkPlace?: { n: number; total: number; passed: number } | null }) {
  const { t, i18n } = useLingui()
  const atIndex = STEPS.indexOf(at)
  const n = STEPS.indexOf(shown) + 1
  const total = STEPS.length
  return (
    <nav aria-label={t`Add Book steps`} className="flex items-center gap-3">
      <span className="text-[13px] tabular-nums text-muted-foreground lg:text-[14px]">
        <Trans>
          Step {n} of {total}
        </Trans>
      </span>
      <span className="text-[15px] font-semibold lg:text-[16.5px]">{i18n._(NAME[shown])}</span>
      <ol className="ml-auto flex items-center gap-1.5">
        {STEPS.map((step, i) => {
          const done = i < atIndex || complete
          const onScreen = step === shown
          const canGo = !onScreen && (step === at || step === ahead || (done && !locked))
          const bad = step === at && failed
          const fill = onScreen && step === "check" && checkPlace ? checkPlace : null
          const name = i18n._(NAME[step])
          return (
            <li key={step}>
              {/* The dot is 8px; its hit area (::before) reaches into the gaps and 8px above and below it. */}
              <button
                type="button"
                onClick={() => onGo(step)}
                disabled={!canGo}
                aria-current={onScreen ? "step" : undefined}
                aria-label={fill ? t`${name}, screen ${fill.n} of ${fill.total}` : name}
                title={fill ? t`${name}, screen ${fill.n} of ${fill.total}` : name}
                style={onScreen ? { viewTransitionName: "gd-step-dot" } : undefined}
                className={cn("relative block h-2 rounded-full transition-[width,background-color] before:absolute before:-inset-x-[3px] before:-inset-y-2 duration-300 disabled:cursor-default motion-reduce:transition-none", fill ? "w-12 overflow-hidden bg-[var(--gd-step)]/25" : onScreen ? "w-6" : "w-2", !fill && (bad ? "bg-destructive" : onScreen || done ? "bg-[var(--gd-step)]" : "bg-border"), canGo && "hover:opacity-70")}
              >
                {/* Check's screens: the part passed, plus a sliver for the one on view. */}
                {fill && <span aria-hidden className="absolute inset-y-0 left-0 block rounded-full bg-[var(--gd-step)] transition-[width] duration-500 ease-out motion-reduce:transition-none" style={{ width: `${Math.max(fill.passed, fill.n - 0.5) / fill.total * 100}%` }} />}
              </button>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
