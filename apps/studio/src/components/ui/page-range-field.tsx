import type { FocusEvent, KeyboardEvent } from "react"
import { useLingui } from "@lingui/react/macro"
import { StepperField } from "@/components/ui/stepper-input"

interface PageRangeFieldProps {
  /** Current [start, end] range. */
  value: [number, number]
  onChange: (value: [number, number]) => void
  min?: number
  max?: number
  startLabel?: string
  endLabel?: string
  /** Marks both inputs invalid and wires aria-describedby to the error. */
  invalid?: boolean
  errorId?: string
  /**
   * Focus left the range (not just moved from From to To), or Enter was pressed in a field: the
   * moment to settle the typed range, e.g. put its ends in order. Settling when From alone is left
   * would reorder a half-typed range (From 40, then To still 11, becomes 11–40).
   */
  onCommit?: () => void
}

/**
 * Slider-free page-range picker: a pair of labelled stepper inputs (From / To)
 * sharing one [start, end] value. Token-aware so it works on any surface, and
 * reusable anywhere a page range is chosen without the wizard's slider.
 */
export function PageRangeField({
  value,
  onChange,
  min = 1,
  max,
  startLabel,
  endLabel,
  invalid,
  errorId,
  onCommit,
}: PageRangeFieldProps) {
  const { t } = useLingui()
  const [start, end] = value
  const commit = onCommit && {
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") onCommit()
    },
  }
  const leave = onCommit && ((e: FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onCommit()
  })
  return (
    <div className="grid grid-cols-2 gap-3" onBlur={leave}>
      <StepperField
        label={startLabel ?? t`From page`}
        value={start}
        min={min}
        max={max}
        widthClass="w-full"
        invalid={invalid}
        errorId={errorId}
        onValueChange={(n) => { if (n != null) onChange([n, end]) }}
        {...commit}
      />
      <StepperField
        label={endLabel ?? t`To page`}
        value={end}
        min={min}
        max={max}
        widthClass="w-full"
        invalid={invalid}
        errorId={errorId}
        onValueChange={(n) => { if (n != null) onChange([start, n]) }}
        {...commit}
      />
    </div>
  )
}
