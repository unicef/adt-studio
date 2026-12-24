import { useId, useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { ChevronDown, ChevronRight, CircleAlert } from "lucide-react"
import { OUTPUT_KIND_TO_STAGE, type OutputDisclosureOptions, type OutputStatus } from "@adt/types"
import { identityKey } from "@/components/pipeline/components/output-review/review-plan"
import { reviewStatus } from "@/components/pipeline/components/output-review/review-status"
import { useReviewFilters } from "@/components/pipeline/components/output-review/useReviewFilters"
import { useReviewWords } from "@/components/pipeline/components/output-review/useReviewWords"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { useOutputs } from "@/hooks/use-outputs"
import { cn } from "@/lib/utils"
import { EXPORT_FOCUS, EXPORT_LINK } from "../ExportParts"
import { usePageNames, type PageNames } from "./usePageNames"

/** Rows drawn at once: a book can have hundreds waiting. */
const STEP = 50

function Filter({ label, value, onChange, all, options }: { label: string; value: string; onChange: (value: string) => void; all: string; options: { value: string; label: string }[] }) {
  return (
    <span className="relative">
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cn("h-7 max-w-44 field-sizing-content appearance-none truncate rounded-lg border bg-background pr-7 pl-2.5 text-[12.5px] transition-colors hover:bg-muted", EXPORT_FOCUS)}
      >
        <option value="">{all}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute top-2 right-2 size-3 text-muted-foreground" />
    </span>
  )
}

function Details({ output, catalog }: { output: OutputStatus; catalog: OutputStatus[] }) {
  const { t } = useLingui()
  const words = useReviewWords()
  const [showSource, setShowSource] = useState(false)
  const sources = catalog.filter((item) => output.warnings.some((warning) => warning.source && identityKey(warning.source) === identityKey(item.identity)))
  return (
    <div className="flex flex-col gap-1 rounded-lg bg-muted/60 px-3 py-2 text-[12.5px] leading-[18px] wrap-anywhere">
      {output.text && output.text !== output.sourceText && <p>{output.text}</p>}
      {words.reasons(output).map((reason) => (
        <p key={reason}>{reason}</p>
      ))}
      <p>{output.included ? t`Existing output is included.` : t`Missing output is omitted.`}</p>
      {sources.length > 0 && (
        <button type="button" aria-expanded={showSource} onClick={() => setShowSource(!showSource)} className={cn(EXPORT_LINK, "self-start text-[12.5px]")}>
          <Trans>Review source</Trans>
        </button>
      )}
      {showSource &&
        sources.map((source) => (
          <div key={identityKey(source.identity)} className="flex flex-col gap-1 border-l pl-2.5">
            <p className="font-medium">{[words.kind(source), source.identity.language && words.language(source.identity.language), words.status(source)].filter(Boolean).join(" · ")}</p>
            {source.sourceText && <p>{source.sourceText}</p>}
            <Details output={source} catalog={catalog} />
          </div>
        ))}
    </div>
  )
}

function Item({ output, group, names, children }: { output: OutputStatus; group: string; names: PageNames; children: ReactNode }) {
  const { t } = useLingui()
  const words = useReviewWords()
  const [open, setOpen] = useState(false)
  const id = useId()
  const stages = [...new Set(output.warnings.flatMap((warning) => (warning.source ? [OUTPUT_KIND_TO_STAGE[warning.source.kind]] : [])))].map(getStageLabelI18n).join(", ")
  const kind = words.kind(output)
  const text = output.sourceText || output.text || kind
  const where = [
    group,
    text !== kind && kind,
    output.identity.language && words.language(output.identity.language),
    output.pageIds.length > 0 && names.pages(output.pageIds),
    stages && t`Source needs review: ${stages}`,
  ]
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="flex w-full items-start gap-2.5 px-3.5 py-2 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-(--export)/60 focus-visible:ring-inset"
      >
        <Chevron aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] leading-[18px]" title={text}>
            {text}
          </span>
          <span className="block text-[12px] leading-[17px] text-muted-foreground">{where.filter(Boolean).join(" · ")}</span>
        </span>
        <span
          className={cn(
            "shrink-0 rounded-full px-2 py-px text-[11.5px] leading-[18px] font-medium",
            reviewStatus(output) === "missing" ? "bg-muted text-foreground" : "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200",
          )}
        >
          {words.status(output)}
        </span>
      </button>
      <div id={id} hidden={!open} className="pr-3.5 pb-3 pl-[38px]">
        {open && children}
      </div>
    </li>
  )
}

/**
 * The classic Export's list of what is out of date, waiting for a decision or missing in this file, on one line that
 * opens in place. Nothing here stops the export.
 */
export function AttentionItems({ label, features }: { label: string; features: OutputDisclosureOptions }) {
  const { t } = useLingui()
  const words = useReviewWords()
  const names = usePageNames(label)
  const { data, error } = useOutputs(label, true, features)
  const catalog = data?.outputs ?? []
  const review = useReviewFilters({ outputs: catalog.filter((output) => !output.excluded), catalog, conflicts: data?.conflicts ?? [] })
  const [open, setOpen] = useState(false)
  const [shown, setShown] = useState(STEP)
  const listId = useId()

  if (error) {
    return (
      <p role="alert" className="text-[13px] text-red-700 dark:text-red-300">
        {error.message}
      </p>
    )
  }
  if (!review.total) return null

  const pick = (set: (value: string) => void) => (value: string) => {
    set(value)
    setShown(STEP)
  }
  const rows = review.visible.slice(0, shown)
  return (
    <section aria-label={t`Content updates`} className="rounded-xl border">
      <div className="flex min-h-11 items-center gap-2.5 px-3.5 text-[13px]">
        <CircleAlert aria-hidden className="size-4 shrink-0 text-amber-700 dark:text-amber-400" />
        <span className="shrink-0 font-semibold">{t`Items needing attention: ${review.count}`}</span>
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-muted-foreground">
          {open ? (
            review.filtered ? t`Filtered items` : t`Across this book`
          ) : (
            review.issues.filter((issue) => issue.count > 0).map((issue) => (
              <span key={issue.value} className="mr-2.5">
                {issue.label} {issue.count}
              </span>
            ))
          )}
        </span>
        <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)} className={EXPORT_LINK}>
          {open ? t`Hide details` : t`Review items`}
        </button>
      </div>
      <div id={listId} hidden={!open}>
        {open && (
          <>
            <div role="group" aria-label={t`Issue types`} className="flex flex-wrap gap-1.5 px-3.5 pb-2.5">
              {review.issues.map((issue) => (
                <button
                  key={issue.value}
                  type="button"
                  aria-pressed={review.status === issue.value}
                  title={issue.description}
                  disabled={!issue.count && review.status !== issue.value}
                  onClick={() => pick(review.setStatus)(review.status === issue.value ? "" : issue.value)}
                  className={cn(
                    "h-[26px] rounded-full px-2.5 text-[12.5px] font-medium tabular-nums transition-colors disabled:text-muted-foreground disabled:opacity-70",
                    EXPORT_FOCUS,
                    review.status === issue.value ? "bg-(--export-solid) text-white" : "bg-muted enabled:hover:bg-muted-foreground/20",
                  )}
                >
                  {issue.label} {issue.count}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 border-b px-3.5 pb-2.5">
              <Filter label={t`Content type`} value={review.category} onChange={pick(review.setCategory)} all={t`All content`} options={review.categories.map((value) => ({ value, label: words.category(value) }))} />
              <Filter label={t`Language`} value={review.language} onChange={pick(review.setLanguage)} all={t`All languages`} options={review.languages.map((value) => ({ value, label: words.language(value) }))} />
              <Filter label={t`Page`} value={review.page} onChange={pick(review.setPage)} all={t`All pages`} options={review.pages.map((value) => ({ value, label: names.page(value) }))} />
              <Filter label={t`Section`} value={review.section} onChange={pick(review.setSection)} all={t`All sections`} options={review.sections.map((value) => ({ value, label: names.section(value) }))} />
              <Filter label={t`Status`} value={review.status} onChange={pick(review.setStatus)} all={t`All issues`} options={review.issues.map(({ value, label: name }) => ({ value, label: name }))} />
              {review.filtered && (
                <button type="button" onClick={review.clear} className={cn(EXPORT_LINK, "px-1 text-[12.5px]")}>
                  {t`Clear filters`}
                </button>
              )}
            </div>
            <ul className="divide-y">
              {review.visibleConflicts.map(({ id, pageIds }) => (
                <li key={id} className="flex flex-col gap-0.5 px-3.5 py-2 text-[12.5px] leading-[18px]">
                  <p className="font-medium">{t`Duplicate source ID: ${id}`}</p>
                  <p>{t`Different texts share this ID. The first text in reading order is used. Give different content distinct IDs in the source.`}</p>
                  <p className="text-muted-foreground">{names.pages(pageIds)}</p>
                </li>
              ))}
              {rows.map((output) => (
                <Item key={identityKey(output.identity)} output={output} group={words.category(review.group(output))} names={names}>
                  <Details output={output} catalog={catalog} />
                </Item>
              ))}
              {review.count === 0 && <li className="px-3.5 py-4 text-[13px] text-muted-foreground">{t`No items need attention with these filters.`}</li>}
            </ul>
            {review.visible.length > shown && (
              <div className="flex items-center justify-between gap-3 border-t px-3.5 py-2.5 text-[12.5px] text-muted-foreground">
                {t`${rows.length} of ${review.visible.length}`}
                <button type="button" onClick={() => setShown(shown + STEP)} className={cn(EXPORT_LINK, "text-[12.5px]")}>
                  <Trans>Show more</Trans>
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  )
}
