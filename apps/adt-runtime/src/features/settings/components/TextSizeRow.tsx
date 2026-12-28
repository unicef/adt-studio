import { useId, useRef, type KeyboardEvent } from "react"
import { cn } from "@/shared/lib/utils"
import { useTranslation } from "@/features/language/hooks/useTranslation"
import { LARGE_TEXT_GROUP, LARGE_TEXT_OPTION, LARGE_TEXT_ROW } from "@/features/settings/components/SegmentedRow"
import { TEXT_SCALE_SKIP_ATTR, TEXT_SIZES, type TextSize } from "@/features/settings/lib/text-scale"

interface TextSizeRowProps {
  value: TextSize
  onChange: (next: TextSize) => void
}

/** The glyph of each size, in px. Fixed, so the control keeps its shape at every size. */
const GLYPH_PX = [14, 17, 20, 24, 28]

/**
 * The text-size setting (SPEC-0028): five "A"s, each drawn larger than the
 * last. Every size is one tap away, the current one is visible, and there is no
 * number to read.
 *
 * A radio group with one tab stop, on the chosen size. Arrow keys, Home and End
 * move the choice and the focus with it.
 */
export function TextSizeRow({ value, onChange }: TextSizeRowProps) {
  const { t } = useTranslation()
  const labelId = useId()
  const radios = useRef<Array<HTMLButtonElement | null>>([])
  const total = TEXT_SIZES.length

  const choose = (index: number): void => {
    onChange(TEXT_SIZES[index])
    radios.current[index]?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const current = TEXT_SIZES.indexOf(value)
    // The row is mirrored in a right-to-left language, and so are the arrows.
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl"
    const forward = rtl ? "ArrowLeft" : "ArrowRight"
    const back = rtl ? "ArrowRight" : "ArrowLeft"
    let next: number
    if (event.key === forward || event.key === "ArrowDown") next = (current + 1) % total
    else if (event.key === back || event.key === "ArrowUp") next = (current + total - 1) % total
    else if (event.key === "Home") next = 0
    else if (event.key === "End") next = total - 1
    else return
    event.preventDefault()
    event.stopPropagation()
    choose(next)
  }

  return (
    <div className={cn("flex flex-col gap-1.5 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-2", LARGE_TEXT_ROW)}>
      <span id={labelId} className="min-w-0 break-words text-base font-medium text-foreground">
        {t("text-size-label", {}, "Text size")}
      </span>
      <div
        role="radiogroup"
        aria-labelledby={labelId}
        onKeyDown={onKeyDown}
        className={cn("flex w-full shrink-0 rounded-lg bg-muted p-0.5 ring-1 ring-border sm:inline-flex sm:w-auto", LARGE_TEXT_GROUP)}
      >
        {TEXT_SIZES.map((size, index) => {
          const checked = size === value
          return (
            <button
              key={size}
              ref={(el) => {
                radios.current[index] = el
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={t(
                "text-size-option",
                { n: String(index + 1), m: String(total) },
                `Size ${index + 1} of ${total}`,
              )}
              tabIndex={checked ? 0 : -1}
              data-text-size-option={size}
              onClick={() => choose(index)}
              className={cn(
                "flex h-11 min-w-11 flex-1 items-end justify-center rounded-md pb-2 transition-colors duration-150 sm:flex-none",
                "focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                LARGE_TEXT_OPTION,
                checked
                  ? "bg-foreground text-background shadow-sm"
                  : "text-foreground hover:bg-background",
              )}
            >
              <span
                aria-hidden="true"
                {...{ [TEXT_SCALE_SKIP_ATTR]: "" }}
                className="font-semibold leading-none"
                style={{ fontSize: `${GLYPH_PX[index]}px` }}
              >
                A
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
