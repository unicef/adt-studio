import {
  createContext,
  useContext,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from "react"
import { cn } from "@/lib/utils"
import { UnavailableHint } from "@/components/pipeline/components/UnavailableHint"

export interface SegmentedControlOption<T extends string = string> {
  value: T
  label: string
  icon?: ReactNode
  disabled?: boolean
  /** Why the option is unavailable — shown in a tooltip on hover, focus or click. */
  disabledHint?: string
  /** Id of the text that says what the option does. */
  describedBy?: string
}

interface SegmentedControlProps<T extends string = string> {
  options: SegmentedControlOption<T>[]
  value: T | ""
  onValueChange: (value: T) => void
  className?: string
  color?: string
  /** Accessible name for the group when no visible label references it. */
  ariaLabel?: string
  /** Id of the visible label that names the group. Falls back to the
   *  surrounding field label (see `FieldLabelIdContext`). */
  ariaLabelledBy?: string
}

/**
 * Carries the id of a surrounding field's visible label so radio groups and
 * other composite controls inside it can name themselves with
 * `aria-labelledby` without every caller wiring the id by hand.
 */
export const FieldLabelIdContext = createContext<string | undefined>(undefined)

/** Shared focus ring: 2px in the stage accent (`--ring`) with a 2px offset. */
export const FOCUS_RING_CLASSES =
  "outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-background"

/**
 * Index of the next enabled option from `from` in `direction`, wrapping
 * around. Returns -1 when no option is enabled.
 */
export function nextEnabledIndex(
  disabled: boolean[],
  from: number,
  direction: 1 | -1,
): number {
  const n = disabled.length
  if (n === 0) return -1
  for (let step = 1; step <= n; step++) {
    const i = (((from + direction * step) % n) + n) % n
    if (!disabled[i]) return i
  }
  return -1
}

/**
 * Maps a radio-group key press to the target option index (APG radio group
 * pattern): ArrowLeft/Up = previous, ArrowRight/Down = next (both wrap),
 * Home/End = first/last enabled. Returns null for keys the group ignores.
 */
export function radioGroupKeyTarget(
  key: string,
  current: number,
  disabled: boolean[],
): number | null {
  switch (key) {
    case "ArrowLeft":
    case "ArrowUp":
      return nextEnabledIndex(disabled, current, -1)
    case "ArrowRight":
    case "ArrowDown":
      return nextEnabledIndex(disabled, current, 1)
    case "Home":
      return nextEnabledIndex(disabled, -1, 1)
    case "End":
      return nextEnabledIndex(disabled, disabled.length, -1)
    default:
      return null
  }
}

export function SegmentedControl<T extends string = string>({
  options,
  value,
  onValueChange,
  className,
  color,
  ariaLabel,
  ariaLabelledBy,
}: SegmentedControlProps<T>) {
  const fieldLabelId = useContext(FieldLabelIdContext)
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([])
  const activeIndex = options.findIndex((o) => o.value === value)
  const showIndicator = activeIndex >= 0 && options.length > 0
  const disabledFlags = options.map((o) => Boolean(o.disabled))

  // Roving tabindex: the checked option is the single tab stop; when nothing
  // is checked (or the checked option is disabled), the first enabled one is.
  const tabStopIndex =
    activeIndex >= 0 && !options[activeIndex]?.disabled
      ? activeIndex
      : nextEnabledIndex(disabledFlags, -1, 1)

  const select = (index: number) => {
    const option = options[index]
    if (!option || option.disabled) return
    // Don't re-save a value that is already selected.
    if (option.value === value) return
    onValueChange(option.value)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault()
      select(index)
      return
    }
    const target = radioGroupKeyTarget(e.key, index, disabledFlags)
    if (target === null) return
    e.preventDefault()
    if (target < 0) return
    optionRefs.current[target]?.focus()
    select(target)
  }

  return (
    <div
      className={cn(
        "relative flex h-11 items-center rounded-lg bg-secondary p-1",
        className,
      )}
      role="radiogroup"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabel ? undefined : (ariaLabelledBy ?? fieldLabelId)}
    >
      {showIndicator ? (
        <div
          aria-hidden
          className="pointer-events-none absolute top-1 bottom-1 rounded-md bg-card ring-1 ring-border shadow-sm transition-all duration-200 motion-reduce:transition-none dark:bg-accent"
          style={{
            width: `calc((100% - 8px) / ${options.length})`,
            left: `calc(4px + ${activeIndex} * (100% - 8px) / ${options.length})`,
          }}
        />
      ) : null}
      {options.map((option, index) => {
        const checked = value === option.value
        // An unavailable option keeps receiving pointer events (aria-disabled
        // rather than disabled) so its hint tooltip can open on hover, focus or
        // click; `select` ignores the click itself.
        const button = (
          <button
            key={option.value}
            ref={(el) => {
              optionRefs.current[index] = el
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-disabled={option.disabled || undefined}
            data-option={option.value}
            // Left out when there is none: a tooltip's own description comes in from outside.
            {...(option.describedBy ? { "aria-describedby": option.describedBy } : undefined)}
            tabIndex={index === tabStopIndex ? 0 : -1}
            onClick={() => select(index)}
            onKeyDown={(e) => handleKeyDown(e, index)}
            className={cn(
              "relative z-10 flex h-7 flex-1 items-center justify-center rounded-md text-sm",
              // Tailwind v4 `scale-*` utilities animate the standalone `scale` property.
              "[transition:color_0.4s_ease,background-color_100ms_ease-out,scale_100ms_ease-out] motion-reduce:active:scale-100",
              FOCUS_RING_CLASSES,
              option.disabled
                ? "cursor-not-allowed font-normal text-muted-foreground/60"
                : checked
                  ? "cursor-pointer font-bold active:scale-[0.98]"
                  : "cursor-pointer font-normal text-muted-foreground hover:bg-muted/60 hover:text-foreground active:scale-[0.98]",
            )}
            style={
              !option.disabled && checked
                ? { color: color ?? "var(--accent-ink, var(--accent-color, var(--primary)))" }
                : undefined
            }
          >
            {option.icon ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-flex shrink-0 items-center" aria-hidden>
                  {option.icon}
                </span>
                {option.label}
              </span>
            ) : (
              option.label
            )}
          </button>
        )
        return option.disabled && option.disabledHint ? (
          <UnavailableHint key={option.value} hint={option.disabledHint}>
            {button}
          </UnavailableHint>
        ) : (
          button
        )
      })}
    </div>
  )
}
