import type { ReactNode } from "react"
import { Link, type LinkProps } from "@tanstack/react-router"
import { ArrowRight, FileArchive } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import type { ImportedAdtUnavailableStage } from "@adt/types"
import { cn } from "@/lib/utils"
import type { STAGES } from "../stage-config"

/** One entry per stage in `IMPORTED_ADT_UNAVAILABLE_STAGES`. The Record type is
 * exhaustive, so widening that set is a type error until copy is written. */
const IMPORTED_ADT_UNAVAILABLE_COPY: Record<
  ImportedAdtUnavailableStage,
  { title: ReactNode; body: ReactNode }
> = {
  extract: {
    title: <Trans>Extract starts from a source PDF</Trans>,
    body: (
      <Trans>This project was created from an exported ADT publication, so it does not include the source PDF. The imported HTML already contains the book content.</Trans>
    ),
  },
  sectioning: {
    title: <Trans>Sectioning starts from extracted PDF pages</Trans>,
    body: (
      <Trans>This project uses the published HTML as its page structure. The original PDF sections and extraction history are not available to rerun.</Trans>
    ),
  },
}

/** What a step shows when the book came from an exported ADT, which already has what the step makes. */
export function NotNeededPanel({ stage, slug, storyboard }: { stage: (typeof STAGES)[number]; slug: ImportedAdtUnavailableStage; storyboard: Pick<LinkProps, "to" | "params"> }) {
  const Icon = stage.icon
  const copy = IMPORTED_ADT_UNAVAILABLE_COPY[slug]
  return (
    <div className="flex min-h-full flex-1 items-center justify-center overflow-auto bg-muted/30 p-6 sm:p-10">
      <section className="w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="px-6 py-6 sm:px-7 sm:py-7">
          <div className="flex items-start gap-4">
            <span className={cn(
              "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl",
              stage.bgLight,
              stage.textColor,
            )}>
              <Icon className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <span className={cn(
                "inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                stage.bgLight,
                stage.borderColor,
                stage.textColor,
              )}>
                <Trans>Not needed for this source</Trans>
              </span>
              <h3 className="mt-2.5 text-lg font-semibold tracking-tight text-foreground">
                {copy.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                {copy.body}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-border bg-muted/40 px-6 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-7">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <FileArchive className={cn("h-4 w-4", stage.textColor)} />
            <span><Trans>Working source: imported HTML</Trans></span>
          </div>
          <Link
            {...storyboard}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
          >
            <Trans>Open Storyboard</Trans>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </section>
    </div>
  )
}
