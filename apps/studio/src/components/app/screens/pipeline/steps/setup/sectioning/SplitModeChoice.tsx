import { useId } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { ArrowRight } from "lucide-react"
import { useBookConfig } from "@/hooks/use-book-config"
import { usePages } from "@/hooks/use-pages"
import { usePersistConfig } from "@/hooks/use-persist-config"
import { cn } from "@/lib/utils"

/**
 * **How to split** (extract-sectioning design §2.7): One part per page · Let AI split busy pages, each with its
 * sentence, and one stage-coloured "what it changes" line. The config values (`page` / `dynamic`) never change.
 */
export function SplitModeChoice({ label, value, onChange }: { label: string; value?: "page" | "dynamic"; onChange?: (mode: "page" | "dynamic") => void }) {
  const { t } = useLingui()
  const id = useId()
  const { data } = useBookConfig(label)
  const { data: pages } = usePages(label, { enabled: false })
  const persist = usePersistConfig(label)
  const stored = ((data?.config?.page_sectioning ?? {}) as Record<string, unknown>).mode === "page" ? "page" : "dynamic"
  const mode = value ?? stored
  const pageCount = pages?.length ?? 0
  const choose = (next: "page" | "dynamic") => {
    if (onChange) onChange(next)
    else persist({ page_sectioning: { ...((data?.config?.page_sectioning ?? {}) as Record<string, unknown>), mode: next } })
  }
  const options = [
    { value: "page" as const, title: t`One part per page`, body: t`Best for storybooks. Each page of the PDF becomes one page of the digital book.` },
    { value: "dynamic" as const, title: t`Let AI split busy pages`, body: t`Best for textbooks. A page with a text and an exercise becomes two parts.` },
  ]
  return (
    <div role="radiogroup" aria-labelledby={`${id}-title`} className="flex flex-col gap-2">
      <p id={`${id}-title`} className="text-[13px] font-semibold text-foreground">
        <Trans>How to split</Trans>
      </p>
      {options.map((option) => {
        const on = option.value === mode
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => choose(option.value)}
            className={cn(
              "flex flex-col gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              on ? "border-[color-mix(in_oklab,var(--chrome-hex)_55%,transparent)] bg-[color-mix(in_oklab,var(--chrome-hex)_8%,var(--card))]" : "bg-card hover:bg-muted",
            )}
          >
            <span className="flex items-center gap-2 text-[12.5px] font-semibold text-foreground">
              <span aria-hidden className={cn("grid size-3.5 place-items-center rounded-full border", on && "border-[color:var(--chrome-hex)]")}>
                {on && <span className="size-1.5 rounded-full bg-[color:var(--chrome-hex)]" />}
              </span>
              {option.title}
            </span>
            <span className="pl-5.5 text-[11.5px] leading-snug text-muted-foreground">{option.body}</span>
          </button>
        )
      })}
      <p className="flex items-center gap-1 text-[11.5px] font-medium text-[color-mix(in_oklab,var(--chrome-hex)_78%,black)] dark:text-[color-mix(in_oklab,var(--chrome-hex)_62%,white)]">
        <ArrowRight aria-hidden className="size-3.5 shrink-0" />
        {mode === "page" && pageCount > 0
          ? t`${plural(pageCount, { one: "# page becomes # Storyboard page", other: "# pages become # Storyboard pages" })}`
          : t`The number of pages is known after the split`}
      </p>
    </div>
  )
}
