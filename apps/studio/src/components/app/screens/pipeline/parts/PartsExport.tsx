import { useId, useState } from "react"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import { CircleCheck, Download, Scissors, SlidersHorizontal } from "lucide-react"
import type { PageRange, SplitStatus } from "@/api/client"
import type { ExportPartState } from "@/components/parts/ExportPartControls"
import { fmtRange, rangeKey } from "@/components/parts/parts-utils"
import { Button } from "@/components/ui/button"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { StepperInput } from "@/components/ui/stepper-input"
import { cn } from "@/lib/utils"
import { ColumnHeading, FIELD_LABEL, PRIMARY_BUTTON } from "./partsLook"

export interface PartsExportProps {
  state: ExportPartState
  pageCount: number
  status: SplitStatus | undefined
  /** Opens the pages of the PDF; left out where they are already on screen. */
  onPickPages?: () => void
}

/** "Export a part": equal windows or a range of one's own, and the download. All state lives in `useExportPartState`. */
export function PartsExport({ state, pageCount, status, onPickPages }: PartsExportProps) {
  const { t } = useLingui()
  const headingId = useId()
  const errorId = useId()
  const splitId = useId()
  // Named for the shared "Decrease {label}" messages.
  const label = t`Split into`
  const [announce, setAnnounce] = useState("")
  const { startPage, endPage, invalid } = state
  const exported = status?.exported ?? []
  const wholeBookSplit = status?.fullySplit === true

  const selectWindow = (range: PageRange) => {
    state.setStartPage(range.startPage)
    state.setEndPage(range.endPage)
    state.setTouched(true)
    setAnnounce(t`Selected pages ${fmtRange(range)}.`)
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3.5">
      <ColumnHeading id={headingId} icon={Download} title={<Trans>Export a part</Trans>}>
        <Trans>
          Download a lightweight part (the full PDF plus a page range and a
          fingerprint) for someone else to process on their own machine, then
          merge their result back here.
        </Trans>
      </ColumnHeading>

      {pageCount > 0 && (
        <>
          <SegmentedControl
            ariaLabelledBy={headingId}
            className="h-[38px] rounded-[10px] text-[13px]"
            color="var(--brand-700)"
            options={[
              { value: "split", label: t`Split into parts`, icon: <Scissors className="size-3.5" /> },
              { value: "custom", label: t`Custom range`, icon: <SlidersHorizontal className="size-3.5" /> },
            ]}
            value={state.mode}
            onValueChange={state.setMode}
          />

          {state.mode === "split" ? (
            <>
              <div className="flex flex-col gap-1.5">
                <label htmlFor={splitId} className={FIELD_LABEL}>
                  {label}
                </label>
                <div className="flex items-center gap-3">
                  <StepperInput
                    id={splitId}
                    value={state.partsInput === "" ? null : Number(state.partsInput)}
                    min={2}
                    max={pageCount}
                    wrapperClassName="h-8 w-[126px] shrink-0 rounded-lg"
                    decrementLabel={t`Decrease ${label}`}
                    incrementLabel={t`Increase ${label}`}
                    onChange={(n) => state.onPartsChange(n == null ? "" : String(n))}
                  />
                  <p className="text-[12px] leading-[17px] text-muted-foreground">
                    <Trans>Divide the book into equal windows, then export each to hand out.</Trans>
                  </p>
                </div>
              </div>
              {state.plan && state.plan.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <span className={FIELD_LABEL}>
                    <Trans>Windows</Trans>
                  </span>
                  <div className="flex max-h-[104px] flex-wrap gap-1.5 overflow-y-auto p-0.5" role="group" aria-label={t`Windows`}>
                    {state.plan.map((range) => (
                      <WindowChip
                        key={rangeKey(range)}
                        range={range}
                        exported={exported.some((r) => rangeKey(r) === rangeKey(range))}
                        active={range.startPage === startPage && range.endPage === endPage}
                        onSelect={() => selectWindow(range)}
                      />
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <CustomRange state={state} pageCount={pageCount} errorId={errorId} />
          )}

          <div className="flex items-center justify-between gap-3 rounded-xl border bg-muted/30 py-2.5 pr-3 pl-3.5">
            <div className="flex min-w-0 flex-col">
              <span className="text-[12px] text-muted-foreground">
                <Trans>Exporting</Trans>
              </span>
              {invalid ? (
                <span className="text-[14px] font-semibold text-red-700 dark:text-red-300">
                  <Trans>Invalid range</Trans>
                </span>
              ) : (
                <span className="text-[14px] font-semibold tabular-nums">
                  <Trans>Pages {fmtRange({ startPage, endPage })}</Trans>
                  {" · "}
                  <Plural value={Math.max(0, endPage - startPage + 1)} one="# page" other="# pages" />
                </span>
              )}
            </div>
            <Button
              type="button"
              variant={wholeBookSplit ? "outline" : "default"}
              disabled={invalid}
              aria-describedby={invalid ? errorId : undefined}
              onClick={state.onExport}
              className={cn("h-[34px] rounded-lg px-3 text-[13px] font-semibold", !wholeBookSplit && PRIMARY_BUTTON)}
            >
              <Download aria-hidden />
              <Trans>Download part</Trans>
            </Button>
          </div>

          {onPickPages && (
            <Button type="button" variant="outline" data-pick-pages="" onClick={onPickPages} className="h-[34px] rounded-lg text-[13px] font-semibold">
              <Scissors aria-hidden />
              <Trans>See the book & pick pages</Trans>
            </Button>
          )}
          <span className="sr-only" aria-live="polite">
            {announce}
          </span>
        </>
      )}

      <div role="status" className="flex flex-col gap-1 text-[12.5px] leading-[18px] text-muted-foreground tabular-nums empty:hidden">
        {exported.length > 0 && status ? (
          <>
            {wholeBookSplit ? (
              <span className="flex items-center gap-1.5 font-semibold text-emerald-800 dark:text-emerald-300">
                <CircleCheck aria-hidden className="size-3.5 shrink-0" />
                <Trans>The whole book has been split into parts.</Trans>
              </span>
            ) : (
              <span>
                <Trans>Not yet split:</Trans> <strong className="font-semibold text-foreground">{status.exportGaps.map(fmtRange).join(", ")}</strong>
              </span>
            )}
            <span>
              <Trans>Exported:</Trans> <strong className="font-semibold text-foreground">{exported.map(fmtRange).join(", ")}</strong>
            </span>
          </>
        ) : pageCount > 0 ? (
          <span>
            <Trans>This book has {pageCount} pages.</Trans>
          </span>
        ) : null}
      </div>
    </section>
  )
}

function WindowChip({ range, exported, active, onSelect }: { range: PageRange; exported: boolean; active: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onSelect}
      className={cn(
        "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[12px] tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
        active
          ? "border-brand-700 bg-brand-50 font-semibold text-brand-800"
          : exported
            ? "border-transparent bg-muted text-muted-foreground hover:text-foreground"
            : "bg-card font-medium hover:border-brand-400 hover:bg-muted/40",
      )}
    >
      {exported && (
        <>
          <CircleCheck aria-hidden className={cn("size-3.5", !active && "text-emerald-700 dark:text-emerald-400")} />
          <span className="sr-only">
            <Trans>Exported:</Trans>{" "}
          </span>
        </>
      )}
      {fmtRange(range)}
    </button>
  )
}

function CustomRange({ state, pageCount, errorId }: { state: ExportPartState; pageCount: number; errorId: string }) {
  const { t } = useLingui()
  const fromId = useId()
  const toId = useId()
  const fields = [
    { id: fromId, label: t`From page`, value: state.startPage, set: state.setStartPage },
    { id: toId, label: t`To page`, value: state.endPage, set: state.setEndPage },
  ]
  return (
    <div className="flex flex-col gap-1.5">
      <div className="grid grid-cols-2 gap-2">
        {fields.map(({ id, label, value, set }) => (
          <div key={id} className="flex flex-col gap-1.5">
            <label htmlFor={id} className={FIELD_LABEL}>
              {label}
            </label>
            <StepperInput
              id={id}
              value={value}
              min={1}
              max={state.max}
              wrapperClassName="h-8 w-full rounded-lg"
              aria-invalid={state.invalid || undefined}
              aria-describedby={state.invalid ? errorId : undefined}
              decrementLabel={t`Decrease ${label}`}
              incrementLabel={t`Increase ${label}`}
              onChange={(n) => {
                if (n == null) return
                set(n)
                state.setTouched(true)
              }}
            />
          </div>
        ))}
      </div>
      {state.invalid && (
        <p id={errorId} role="alert" className="text-[12px] font-medium text-red-700 dark:text-red-300">
          <Trans>Enter a valid page range within 1–{pageCount}.</Trans>
        </p>
      )}
    </div>
  )
}
