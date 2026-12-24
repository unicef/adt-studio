import { useId, type ReactNode } from "react"
import { CircleAlert } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import type { FigureExtractionMode } from "@adt/types"
import { SettingsGroup, SettingsRow } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { RangeSlider } from "@/components/ui/range-slider"
import { SegmentedControl, type SegmentedControlOption } from "@/components/ui/segmented-control"
import { useSavedBefore } from "@/hooks/config-draft"
import { useBookRun } from "@/hooks/use-book-run"
import { SettingsField } from "./ui/SettingsCard"
import { ToggleRow } from "./ui/ToggleCard"
import { useWasWords, WasChip } from "./ui/WasChip"

/** Extract's choices in the Settings window: the start page's controls, the page range on a wide line and the rest as rows. */
export function ExtractChoices({
  label,
  range,
  totalPages,
  rangeLocked,
  rangeDisabled,
  lockedNote,
  onRange,
  onRangeCommit,
  spread,
  spreadOptions,
  onSpread,
  figures,
  figureOptions,
  onFigures,
  watermarks,
  onWatermarks,
}: {
  label: string
  range: [number, number]
  totalPages: number
  rangeLocked: boolean
  rangeDisabled: boolean
  lockedNote: ReactNode
  onRange: (range: [number, number]) => void
  onRangeCommit: (range: [number, number]) => void
  spread: "single" | "spread"
  spreadOptions: SegmentedControlOption<"single" | "spread">[]
  onSpread: (value: "single" | "spread") => void
  figures: FigureExtractionMode
  figureOptions: SegmentedControlOption<FigureExtractionMode>[]
  onFigures: (value: FigureExtractionMode) => void
  watermarks: boolean
  onWatermarks: (value: boolean) => void
}) {
  const { t } = useLingui()
  const words = useWasWords()
  const savedBefore = useSavedBefore(label)
  const startBefore = savedBefore("start_page")
  const endBefore = savedBefore("end_page")
  const from = startBefore ? Number(startBefore.value) : range[0]
  const to = endBefore ? Number(endBefore.value) : range[1]
  const rangeBefore = t`${from} to ${to}`
  const spreadBefore = savedBefore("spread_mode")
  const spreadName = spreadBefore && spreadOptions.find((option) => option.value === (spreadBefore.value === true ? "spread" : "single"))?.label
  const figuresBefore = savedBefore("figure_extraction_mode")
  const figuresName = figuresBefore && figureOptions.find((option) => option.value === figuresBefore.value)?.label

  return (
    <>
      <SettingsField label={<Trans>Pages to read</Trans>} was={startBefore || endBefore ? words.was(rangeBefore) : null}>
        <div className="rounded-xl border px-5 py-4">
          <RangeSlider
            label={t`Pages to read`}
            hideLabel
            min={1}
            max={totalPages || 1}
            startLabel={t`Initial Page`}
            endLabel={t`Final Page`}
            value={range}
            onChange={onRange}
            onCommit={onRangeCommit}
            disabled={rangeDisabled}
            readOnly={rangeLocked}
            inline={totalPages > 0 ? t`The PDF has ${totalPages} pages` : ""}
          />
          {rangeLocked && <p className="mt-2 text-[13px] leading-[18px] text-muted-foreground">{lockedNote}</p>}
        </div>
      </SettingsField>

      <SettingsGroup title={<span className="text-[14px] text-foreground">{t`How the pages are read`}</span>}>
        <SettingsRow
          label={
            <>
              <Trans>Page grouping</Trans>
              <WasChip>{spreadName && words.was(spreadName)}</WasChip>
            </>
          }
          help={spread === "spread" ? t`Joins facing pages, like 2 and 3.` : t`Each PDF page on its own.`}
          control={(ids) => <SegmentedControl options={plain(spreadOptions)} value={spread} onValueChange={onSpread} ariaLabelledBy={ids.labelId} className="grid h-9 grid-flow-col auto-cols-fr [&>button]:px-4" />}
        />
        <SettingsRow
          label={
            <>
              <Trans>Charts and figures</Trans>
              <WasChip>{figuresName && words.was(figuresName)}</WasChip>
            </>
          }
          help={
            figures === "off"
              ? t`Words on charts become text.`
              : figures === "auto"
                ? t`Charts and pictures with labels stay whole.`
                : t`Coloured boxes are kept as pictures too.`
          }
          control={(ids) => <SegmentedControl options={plain(figureOptions)} value={figures} onValueChange={onFigures} ariaLabelledBy={ids.labelId} className="grid h-9 grid-flow-col auto-cols-fr [&>button]:px-4 [&>button]:whitespace-nowrap" />}
        />
        <ToggleRow title={<Trans>Remove watermarks</Trans>} description={t`Takes out words stamped across every page.`} checked={watermarks} onCheckedChange={onWatermarks} changed={savedBefore("remove_watermarks") !== null} />
      </SettingsGroup>
    </>
  )
}

/** The guides that describe the options are beside the start page's settings only. */
const plain = <T extends string>(options: SegmentedControlOption<T>[]): SegmentedControlOption<T>[] => options.map(({ describedBy: _guide, ...option }) => option)

/** Above the choices: the book can't be extracted again. The changes can still be saved. */
export function ExtractBlockedAlert({ reason }: { reason: string | undefined }) {
  const { t } = useLingui()
  const { extractRerun } = useBookRun()
  const titleId = useId()
  return (
    <div role="note" aria-labelledby={titleId} className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 dark:border-amber-500/30 dark:bg-amber-500/10">
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300" />
      <div className="flex min-w-0 flex-col gap-0.5">
        <p id={titleId} className="text-[14px] leading-[18px] font-semibold text-foreground">
          <Trans>Extract cannot run again on this book</Trans>
        </p>
        <p className="text-[13px] leading-[18px] text-muted-foreground">
          {extractRerun?.blockedReason === "downstream-output" ? t`This book already has work from Sectioning or later stages. To extract again, create a new book from the PDF.` : reason}
        </p>
      </div>
    </div>
  )
}
