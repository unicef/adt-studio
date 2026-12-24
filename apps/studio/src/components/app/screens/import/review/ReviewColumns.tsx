import { useId, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Check as CheckIcon, CircleAlert, Minus, X } from "lucide-react"
import type { AnyImportPreview } from "@/api/client"
import { groupFeatures } from "@/components/import/ImportReview/helpers"
import type { Check, CheckState, ReviewModel, Step } from "@/components/import/ImportReview/use-review-model"
import { cn } from "@/lib/utils"
import { CARD, Pill, TONE_TEXT } from "../importLook"

/** The review's columns, in one card. They stack where the page is too narrow for them. */
export function Columns({ count, dimmed, children }: { count: 2 | 3; dimmed: boolean; children: ReactNode }) {
  return (
    <div
      // Off while the book is being imported: there is nothing left to decide.
      inert={dimmed}
      className={cn(
        CARD,
        "grid shrink-0 divide-y transition-opacity duration-200 motion-reduce:transition-none @min-[760px]:divide-x @min-[760px]:divide-y-0",
        count === 3 ? "@min-[760px]:grid-cols-3" : "@min-[760px]:grid-cols-2",
        dimmed && "opacity-55",
      )}
    >
      {children}
    </div>
  )
}

export function Column({ title, children }: { title: ReactNode; children: ReactNode }) {
  const titleId = useId()
  return (
    <section aria-labelledby={titleId} className="flex min-w-0 flex-col gap-2.5 px-5 pt-4 pb-5">
      <h3 id={titleId} className="text-[14px] leading-5 font-semibold">{title}</h3>
      {children}
    </section>
  )
}

const CHECK_LOOK: Record<CheckState, { icon: typeof CheckIcon; className: string }> = {
  ok: { icon: CheckIcon, className: TONE_TEXT.green },
  bad: { icon: X, className: TONE_TEXT.red },
  warn: { icon: CircleAlert, className: TONE_TEXT.amber },
  off: { icon: Minus, className: "text-muted-foreground" },
}

export function Checks({ checks }: { checks: Check[] }) {
  return (
    <ul className="flex flex-col divide-y">
      {checks.map(({ icon: Icon, label, value, state }) => {
        const { icon: Mark, className } = CHECK_LOOK[state]
        return (
          <li key={label} className="flex min-h-[35px] items-center gap-2.5 py-1.5 text-[13px] leading-[18px]">
            <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">{label}</span>
            <span className={cn("flex max-w-[60%] items-center gap-1.5 text-right font-semibold tabular-nums", className)}>
              <Mark aria-hidden className="size-3.5 shrink-0" />
              {value}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

/** What each of the book's features comes back as. */
export function Features({ preview }: { preview: AnyImportPreview }) {
  const { i18n } = useLingui()
  const { included, regenerate, available } = groupFeatures(preview)
  const listed = [...included, ...regenerate]
  const availableCount = available.length
  return (
    <>
      {listed.length > 0 && (
        <ul className="-mt-1 flex flex-col divide-y border-b">
          {listed.map(({ feature, status }) => {
            const Icon = feature.icon
            // A feature that is all there needs only its name.
            const note = status === "partial"
              ? <Trans>Kept where nothing changed since export. The rest is generated again.</Trans>
              : status === "recovered" ? null : <Trans>The publication uses this, but its editable data isn’t in the archive.</Trans>
            return (
              <li key={feature.slug} className={cn("flex gap-2.5 py-1.5", note ? "items-start" : "items-center")}>
                <span
                  className="grid size-[26px] shrink-0 place-items-center rounded-lg text-[var(--feature)] bg-[color-mix(in_srgb,var(--feature)_14%,transparent)] dark:text-[color-mix(in_srgb,var(--feature)_60%,white)]"
                  style={{ "--feature": feature.hex } as React.CSSProperties}
                >
                  <Icon aria-hidden className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1 text-[13px] leading-[18px]">
                  <span className={cn("block", note && "pt-1")}>{i18n._(feature.label)}</span>
                  {note && <span className="block text-[12px] leading-[17px] text-muted-foreground">{note}</span>}
                </span>
                {status === "partial"
                  ? <Pill tone="blue"><Trans>Partly included</Trans></Pill>
                  : status === "recovered" ? <Pill tone="green"><Trans>Included</Trans></Pill> : <Pill tone="amber"><Trans>Generate again</Trans></Pill>}
              </li>
            )
          })}
        </ul>
      )}
      {availableCount > 0 && (
        <>
          <p className="text-[12.5px] text-muted-foreground">
            {listed.length > 0
              ? <Trans>{availableCount} more you can generate after import:</Trans>
              : <Trans>You can generate these after import:</Trans>}
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {available.map(({ feature }) => {
              const Icon = feature.icon
              return (
                <li key={feature.slug} className="flex h-[26px] items-center gap-1.5 rounded-full border px-2.5 text-[12px] text-foreground/80">
                  <Icon aria-hidden className="size-3" />
                  {i18n._(feature.label)}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </>
  )
}

/** What happens next, step by step. The count is of what has to be done before the import. */
export function ImportWill({ steps }: { steps: Step[] }) {
  const required = steps.filter((step) => step.state !== "later")
  const done = required.filter((step) => step.state === "done").length
  const total = required.length
  return (
    <>
      <div className="flex items-baseline justify-between gap-3 text-[13px]">
        <span className="font-semibold">{done === total ? <Trans>Ready to import</Trans> : <Trans>Before you import</Trans>}</span>
        <span className="text-[12.5px] text-muted-foreground tabular-nums"><Trans>{done} of {total} done</Trans></span>
      </div>
      <ol className="flex flex-col">
        {steps.map((step, index) => (
          <li key={step.title} className="relative flex items-start gap-3 pb-3 last:pb-0">
            {index < steps.length - 1 && <span aria-hidden className="absolute top-[22px] bottom-0.5 left-[9.5px] w-px bg-border" />}
            <span
              aria-hidden
              className={cn(
                "grid size-5 shrink-0 place-items-center rounded-full border",
                step.state === "done" && "border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500 dark:text-neutral-950",
                step.state === "todo" && "border-amber-600 bg-amber-50 dark:border-amber-400 dark:bg-amber-500/10",
              )}
            >
              {step.state === "done" && <CheckIcon className="size-3" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] leading-5 font-semibold">{step.title}</span>
              <span className="block text-[12.5px] leading-[17px] text-muted-foreground">{step.text}</span>
            </span>
            <Pill tone={step.state === "done" ? "green" : step.state === "todo" ? "amber" : "plain"}>{step.status}</Pill>
          </li>
        ))}
      </ol>
    </>
  )
}

export function Facts({ facts }: { facts: NonNullable<ReviewModel["facts"]> }) {
  return (
    <dl className="flex flex-col divide-y">
      {facts.map((fact) => (
        <div key={fact.label} className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] gap-3 py-2 text-[13px] leading-[18px]">
          <dt className="text-muted-foreground">{fact.label}</dt>
          <dd className="break-words">{fact.value}</dd>
        </div>
      ))}
    </dl>
  )
}
