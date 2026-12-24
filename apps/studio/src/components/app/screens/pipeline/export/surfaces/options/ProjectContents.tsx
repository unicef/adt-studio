import { Trans, useLingui } from "@lingui/react/macro"
import { Check, Database, FileText, History } from "lucide-react"
import { useBook } from "@/hooks/use-books"
import { cn } from "@/lib/utils"
import { tint } from "@/components/app/screens/pipeline/shared/tint"
import { EXPORT_LINK } from "../ExportParts"
import type { ExportFlow } from "../useExportFlow"
import { stageLook, useOptionText } from "./optionMeta"
import type { ExportOptions } from "./useExportOptions"

const TICK = "size-4 shrink-0 text-emerald-700 dark:text-emerald-400"

/** What a project archive holds: the whole book, and which steps have made something in it. */
export function ProjectContents({ flow, options, label }: { flow: ExportFlow; options: ExportOptions; label: string }) {
  const { t } = useLingui()
  const text = useOptionText()
  const { data: book } = useBook(label)
  const parts = [
    { icon: Database, label: t`The project database`, hint: t`Every step's results, in one place` },
    ...(book?.hasSourcePdf === false ? [] : [{ icon: FileText, label: t`The source PDF`, hint: t`The file the book was made from` }]),
    { icon: History, label: t`Every version`, hint: t`So nothing is lost when you open it again` },
  ]
  const { items, known, failed } = options.generated
  const done = items.filter((item) => item.done).length
  const total = items.length
  return (
    <>
      <ul className="divide-y rounded-xl border px-3.5">
        {parts.map((part) => (
          <li key={part.label} className="flex h-[46px] items-center gap-3 text-[13px]">
            <part.icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate font-medium">{part.label}</span>
            <span className="truncate text-[12.5px] text-muted-foreground">{part.hint}</span>
            <Check aria-hidden className={TICK} />
          </li>
        ))}
      </ul>
      <section aria-labelledby="export-generated" aria-busy={!known && !failed} className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-3">
          <h3 id="export-generated" className="text-[13px] font-semibold">
            <Trans>What the steps have made</Trans>
          </h3>
          {known && (
            <span className="text-[12.5px] text-muted-foreground">
              <Trans>
                {done} of {total} features generated
              </Trans>
            </span>
          )}
        </div>
        {failed ? (
          <p role="alert" className="flex items-center gap-2 text-[13px] text-red-700 dark:text-red-300">
            <Trans>What the steps have made couldn't be loaded. The archive still holds all of it.</Trans>
            <button type="button" onClick={flow.retryLoad} className={EXPORT_LINK}>
              <Trans>Retry</Trans>
            </button>
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-x-6 gap-y-2">
            {items.map(({ slug, done: made }) => {
              const look = stageLook(slug)
              return (
                <li key={slug} className="flex h-6 items-center gap-2.5 text-[13px]">
                  <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-md" style={{ backgroundColor: tint(look.hex, 0.14), color: look.hex }}>
                    <look.icon className="size-3.5" />
                  </span>
                  <span className={cn("min-w-0 flex-1 truncate", known && !made && "text-muted-foreground")}>{text.name(slug)}</span>
                  {!known ? (
                    <span aria-hidden className="h-2.5 w-14 rounded-full bg-muted" />
                  ) : made ? (
                    <Check role="img" aria-label={t`Generated`} className={TICK} />
                  ) : (
                    <span className="text-[12.5px] text-muted-foreground">
                      <Trans>Not generated</Trans>
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </>
  )
}
