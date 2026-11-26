import { ArrowRight } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { getPageThumbnailUrl } from "@/api/client"
import { useBookConfig } from "@/hooks/use-book-config"
import { usePersistConfig } from "@/hooks/use-persist-config"
import { Switch } from "@/components/ui/switch"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { cn } from "@/lib/utils"

type SplitMode = "page" | "dynamic"

/** Brackets drawn on the book's own page: one part per page, or the AI's split of a busy page into two. */
function PagePicture({ label, page, mode }: { label: string; page: PipelinePage | undefined; mode: SplitMode }) {
  return (
    <div className="relative mx-auto aspect-[3/4] h-[min(34vh,320px)] overflow-hidden rounded-md border bg-white">
      {page && <img src={getPageThumbnailUrl(label, page.pageId, 400)} alt="" className="size-full object-contain" />}
      <div aria-hidden className="pointer-events-none absolute inset-[6%] flex flex-col gap-[4%]">
        {mode === "page" ? (
          <span className="flex-1 rounded-md border-2 border-[var(--guide-hex)] bg-[color-mix(in_oklab,var(--guide-hex)_8%,transparent)]" />
        ) : (
          <>
            <span className="flex-[3] rounded-md border-2 border-[var(--guide-hex)] bg-[color-mix(in_oklab,var(--guide-hex)_8%,transparent)]" />
            <span className="flex-[2] rounded-md border-2 border-dashed border-[var(--guide-hex)] bg-[color-mix(in_oklab,var(--guide-hex)_8%,transparent)]" />
          </>
        )}
      </div>
    </div>
  )
}

/**
 * Setup guide step 5, How to split (extract-sectioning design §4.2): two option cards drawn on the book's own page,
 * each with its "what it changes" line, and the Find exercises switch. The status row's primary runs the split.
 * Option labels change; the config values (`page_sectioning.mode`, `generate_activities`) do not.
 */
export function HowToSplitStep({ label, pages, hex, locked }: { label: string; pages: readonly PipelinePage[]; hex: string; locked: boolean }) {
  const { t } = useLingui()
  const { data } = useBookConfig(label)
  const persist = usePersistConfig(label)
  const config = (data?.config ?? {}) as Record<string, unknown>
  const sectioning = (config.page_sectioning ?? {}) as Record<string, unknown>
  const mode: SplitMode = sectioning.mode === "page" ? "page" : "dynamic"
  const activities = config.generate_activities !== false
  const sample = pages.find((page) => page.wordCount > 20 && page.imageCount > 0) ?? pages[0]
  const options: { value: SplitMode; title: string; sentence: string; changes: string }[] = [
    {
      value: "page",
      title: t`One part per page`,
      sentence: t`Best for storybooks. Each page of the PDF becomes one page of the digital book.`,
      changes: t`${plural(pages.length, { one: "# page becomes # Storyboard page", other: "# pages become # Storyboard pages" })}`,
    },
    {
      value: "dynamic",
      title: t`Let AI split busy pages`,
      sentence: t`Best for textbooks. A page with a text and an exercise becomes two parts.`,
      changes: t`The number of pages is known after the split`,
    },
  ]
  return (
    <div style={{ ["--guide-hex" as string]: hex }} className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto pb-24">
      <div role="radiogroup" aria-label={t`How to split`} className="grid gap-4 min-[900px]:grid-cols-2">
        {options.map((option) => {
          const on = option.value === mode
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={locked}
              onClick={() => persist({ page_sectioning: { ...sectioning, mode: option.value } })}
              className={cn(
                "flex flex-col gap-3 rounded-xl border bg-card p-4 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60",
                on ? "outline-2 -outline-offset-2 outline-[color-mix(in_oklab,var(--guide-hex)_70%,black)] dark:outline-[color-mix(in_oklab,var(--guide-hex)_62%,white)]" : "hover:bg-muted/50",
              )}
            >
              <PagePicture label={label} page={sample} mode={option.value} />
              <span className="text-[15px] font-semibold text-foreground">{option.title}</span>
              <span className="text-[13px] leading-relaxed text-muted-foreground">{option.sentence}</span>
              <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[color-mix(in_oklab,var(--guide-hex)_78%,black)] dark:text-[color-mix(in_oklab,var(--guide-hex)_62%,white)]">
                <ArrowRight aria-hidden className="size-3.5" />
                {option.changes}
              </span>
            </button>
          )
        })}
      </div>
      <label className="flex items-start gap-3 rounded-xl border bg-card p-4">
        <Switch checked={activities} disabled={locked} onCheckedChange={(next) => persist({ generate_activities: next })} />
        <span className="flex flex-col gap-1">
          <span className="text-[14px] font-semibold text-foreground">
            <Trans>Find exercises</Trans>
          </span>
          <span className="text-[13px] text-muted-foreground">
            <Trans>Questions and exercises printed in the book become their own parts, so readers can answer them on screen.</Trans>
          </span>
          <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[color-mix(in_oklab,var(--guide-hex)_78%,black)] dark:text-[color-mix(in_oklab,var(--guide-hex)_62%,white)]">
            <ArrowRight aria-hidden className="size-3.5" />
            <Trans>Adds activity pages to the Storyboard</Trans>
          </span>
        </span>
      </label>
    </div>
  )
}
