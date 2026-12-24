import { useId, type CSSProperties, type ReactNode } from "react"
import { Link, type LinkProps } from "@tanstack/react-router"
import { ArrowRight, FileArchive } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import type { ImportedAdtUnavailableStage } from "@adt/types"
import { cn } from "@/lib/utils"
import { getStageLabelI18n } from "../pipeline-i18n"
import type { STAGES } from "../stage-config"

/** One entry per stage in `IMPORTED_ADT_UNAVAILABLE_STAGES`. The Record type is
 * exhaustive, so widening that set is a type error until copy is written. */
const IMPORTED_ADT_UNAVAILABLE_COPY: Record<
  ImportedAdtUnavailableStage,
  { title: (stageLabel: string) => ReactNode; body: ReactNode }
> = {
  extract: {
    title: (stageLabel) => <Trans>{stageLabel} starts from a source PDF</Trans>,
    body: (
      <Trans>This project was created from an exported ADT publication, so it does not include the source PDF. The imported HTML already contains the book content.</Trans>
    ),
  },
  sectioning: {
    title: (stageLabel) => <Trans>{stageLabel} starts from extracted PDF pages</Trans>,
    body: (
      <Trans>This project uses the published HTML as its page structure. The original PDF sections and extraction history are not available to rerun.</Trans>
    ),
  },
}

/** The stage's own colour, mixed with the theme's surfaces so it holds in light and dark. */
const TINT = "bg-[color-mix(in_oklab,var(--stage-hex)_9%,var(--card))]"
const TINT_STRONG = "bg-[color-mix(in_oklab,var(--stage-hex)_16%,var(--card))]"
const INK = "text-[color-mix(in_oklab,var(--stage-hex)_80%,black)] dark:text-[color-mix(in_oklab,var(--stage-hex)_55%,white)]"

/** What a step shows when the book came from an exported ADT, which already has what the step makes. */
export function NotNeededPanel({ stage, slug, storyboard }: { stage: (typeof STAGES)[number]; slug: ImportedAdtUnavailableStage; storyboard: Pick<LinkProps, "to" | "params"> }) {
  const Icon = stage.icon
  const copy = IMPORTED_ADT_UNAVAILABLE_COPY[slug]
  const titleId = useId()
  const storyboardLabel = getStageLabelI18n("storyboard")
  return (
    <div className="flex min-h-full flex-1 items-center justify-center overflow-auto p-6 sm:p-10" style={{ "--stage-hex": stage.hex } as CSSProperties}>
      <section aria-labelledby={titleId} className="w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="flex items-start gap-4 px-7 pt-[26px] pb-7">
          <span className={cn("grid size-11 shrink-0 place-items-center rounded-xl", TINT, INK)}>
            <Icon aria-hidden className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <span className={cn("inline-flex rounded-full px-[9px] py-[3px] text-[11.5px] leading-4 font-semibold", TINT_STRONG, INK)}>
              <Trans>Not needed for this source</Trans>
            </span>
            <h2 id={titleId} className="mt-2.5 text-[18px] leading-6 font-semibold tracking-tight text-foreground">
              {copy.title(getStageLabelI18n(slug))}
            </h2>
            <p className="mt-2 text-[14px] leading-[22px] text-muted-foreground">
              {copy.body}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border px-7 py-3.5">
          <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
            <FileArchive aria-hidden className={cn("size-4", INK)} />
            <span><Trans>Working source: imported HTML</Trans></span>
          </div>
          <Link
            {...storyboard}
            className="inline-flex h-[30px] shrink-0 items-center justify-center gap-2 rounded-md bg-brand-700 px-3 text-[13px] font-semibold text-white transition-colors hover:bg-brand-800 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none dark:text-neutral-950"
          >
            <ArrowRight aria-hidden className="size-3.5" />
            <Trans>Open {storyboardLabel}</Trans>
          </Link>
        </div>
      </section>
    </div>
  )
}
