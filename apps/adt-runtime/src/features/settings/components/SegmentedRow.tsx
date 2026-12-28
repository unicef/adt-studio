import { useId } from "react"
import { cn } from "@/shared/lib/utils"

interface SegmentedOption<T extends string> {
  value: T
  label: string
}

interface SegmentedRowProps<T extends string> {
  label: string
  value: T
  options: SegmentedOption<T>[]
  onChange: (next: T) => void
  borderTop?: boolean
  className?: string
}

/**
 * With a text size above 100 % (SPEC-0028, `data-text-size` on `<html>`) a
 * label and its options no longer fit side by side: the options go under the
 * label, share the row's width and may wrap.
 */
export const LARGE_TEXT_ROW =
  "[[data-text-size]_&]:flex-col [[data-text-size]_&]:items-stretch [[data-text-size]_&]:justify-start"
export const LARGE_TEXT_GROUP =
  "[[data-text-size]_&]:flex [[data-text-size]_&]:w-full [[data-text-size]_&]:flex-wrap"
export const LARGE_TEXT_OPTION = "[[data-text-size]_&]:flex-1 [[data-text-size]_&]:break-words"

/**
 * Labelled row with an inline segmented control on the right. Used for
 * binary-ish settings choices (dock width, dock position) where a dropdown
 * would be more friction than the choice merits.
 */
export function SegmentedRow<T extends string>({
  label,
  value,
  options,
  onChange,
  borderTop = false,
  className,
}: SegmentedRowProps<T>) {
  const groupId = useId()
  return (
    <div
      className={cn(
        "flex flex-col gap-1.5 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-2",
        LARGE_TEXT_ROW,
        borderTop && "border-t border-border",
        className,
      )}
      role="group"
      aria-labelledby={groupId}
    >
      <span id={groupId} className="min-w-0 break-words text-base font-medium text-foreground">
        {label}
      </span>
      <div className={cn("flex w-full rounded-lg bg-muted p-0.5 ring-1 ring-border sm:inline-flex sm:w-auto", LARGE_TEXT_GROUP)}>
        {options.map((opt) => {
          const active = opt.value === value
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(opt.value)}
              className={cn(
                "flex-1 rounded-md px-3 py-2 text-center text-base transition-colors duration-150 sm:flex-none sm:px-4",
                LARGE_TEXT_OPTION,
                "focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {opt.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
