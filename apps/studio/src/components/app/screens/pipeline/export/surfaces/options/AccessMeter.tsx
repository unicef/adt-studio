import { useId } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { useNavigate } from "@tanstack/react-router"
import { Check } from "lucide-react"
import { cn } from "@/lib/utils"
import { EXPORT_FOCUS } from "../ExportParts"
import { stageLook, useOptionText } from "./optionMeta"
import type { ExportOptions } from "./useExportOptions"

const RADIUS = 34
const LENGTH = 2 * Math.PI * RADIUS
const GAP = 16

function ReadyRing({ done, total }: { done: number; total: number }) {
  const arc = LENGTH / total - GAP
  return (
    <svg viewBox="0 0 80 80" className="size-9 shrink-0 -rotate-90" aria-hidden>
      {Array.from({ length: total }, (_, index) => (
        <circle
          key={index}
          cx="40"
          cy="40"
          r={RADIUS}
          fill="none"
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={`${arc} ${LENGTH - arc}`}
          strokeDashoffset={-index * (arc + GAP)}
          className={index < done ? "stroke-emerald-600 dark:stroke-emerald-400" : "stroke-muted-foreground/30"}
        />
      ))}
    </svg>
  )
}

export function AccessMeter({ options, label, onNavigate }: { options: ExportOptions; label: string; onNavigate: () => void }) {
  const { t } = useLingui()
  const text = useOptionText()
  const navigate = useNavigate()
  const id = useId()
  const done = options.readiness.filter((item) => item.done).length
  const total = options.readiness.length
  return (
    <div role="group" className="flex flex-col gap-2.5" aria-labelledby={id}>
      <div className="flex items-center gap-3">
        <ReadyRing done={done} total={total} />
        <span className="flex flex-col text-[13px] leading-[17px]">
          <span id={id} className="font-semibold">
            <Trans>Accessibility</Trans>
          </span>
          <span className="text-[12.5px] text-muted-foreground">
            {done === total ? t`Every step is ready` : t`${done} of ${total} ready. The others help readers with disabilities.`}
          </span>
        </span>
      </div>
      <ul className="flex flex-wrap gap-2">
        {options.readiness.map((item) => {
          const look = stageLook(item.slug)
          return (
            <li key={item.slug}>
              {item.done ? (
                <span className="flex h-[34px] items-center gap-2 rounded-lg bg-muted/70 px-3 text-[13px]">
                  <Check aria-hidden className="size-3.5 text-emerald-700 dark:text-emerald-400" strokeWidth={2.5} />
                  {text.name(item.slug)}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    onNavigate()
                    void navigate({ to: "/pipeline/$label/$step", params: { label, step: item.slug } })
                  }}
                  aria-label={t`${text.name(item.slug)} has not run yet. Opens that step and closes Export.`}
                  className={cn("flex h-[34px] items-center gap-2 rounded-lg border border-dashed border-muted-foreground/40 px-3 text-[13px] transition-colors hover:border-solid hover:bg-muted/50", EXPORT_FOCUS)}
                >
                  <look.icon aria-hidden className="size-3.5" style={{ color: look.hex }} />
                  {text.name(item.slug)}
                  <span className="text-muted-foreground">
                    <Trans>Not run</Trans>
                  </span>
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {done < total && (
        <p className="text-[12.5px] text-muted-foreground">
          <Trans>Opening a step closes Export. Your choices are kept.</Trans>
        </p>
      )}
    </div>
  )
}
