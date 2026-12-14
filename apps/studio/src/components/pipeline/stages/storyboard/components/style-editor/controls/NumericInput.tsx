import {
  useEffect,
  useRef,
  useState,
  type FocusEventHandler,
  type ReactNode,
} from "react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

const COMMIT_DEBOUNCE_MS = 200
const DECIMAL_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i

export interface NumericInputProps {
  value: number
  "aria-label"?: string
  onCommit: (n: number) => void
  /** Right-side suffix (unit token, glyph, or any node). */
  suffix?: ReactNode
  disabled?: boolean
  placeholder?: string
  /** Hint to mobile keyboards. Defaults to "decimal" so `.` is reachable. */
  inputMode?: "numeric" | "decimal"
  className?: string
  onFocus?: FocusEventHandler<HTMLInputElement>
  onBlur?: FocusEventHandler<HTMLInputElement>
}

export function NumericInput({
  value,
  onCommit,
  "aria-label": ariaLabel,
  suffix,
  disabled,
  placeholder = "0",
  inputMode = "decimal",
  className,
  onFocus,
  onBlur,
}: NumericInputProps) {
  const [draft, setDraft] = useState(String(value))
  const [focused, setFocused] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!focused) setDraft(String(value))
  }, [value, focused])

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    },
    []
  )

  const cancelPendingCommit = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  const commit = (raw: string) => {
    const trimmed = raw.trim()
    if (trimmed === "") {
      if (value !== 0) onCommit(0)
      return
    }
    const decimal = trimmed.replace(",", ".")
    if (!DECIMAL_NUMBER.test(decimal)) return
    const n = Number(decimal)
    if (!Number.isFinite(n)) return
    if (n !== value) onCommit(n)
  }

  const append =
    typeof suffix === "string" || typeof suffix === "number" ? (
      <span className="text-[10px]">{suffix}</span>
    ) : (
      suffix
    )

  return (
    <Input
      type="text"
      aria-label={ariaLabel}
      inputMode={inputMode}
      value={draft}
      placeholder={placeholder}
      disabled={disabled}
      appendIcon={append}
      className={cn(
        "h-8 px-2 py-0 border-0 bg-muted/60 ring-offset-0 text-[12px] tabular-nums",
        "focus-visible:bg-background focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-violet-500 focus-visible:ring-offset-0",
        className
      )}
      onFocus={(e) => {
        setFocused(true)
        onFocus?.(e)
      }}
      onBlur={(e) => {
        setFocused(false)
        if (timerRef.current !== null) {
          cancelPendingCommit()
          commit(draft)
        }
        onBlur?.(e)
      }}
      onChange={(e) => {
        const next = e.target.value
        setDraft(next)
        cancelPendingCommit()
        timerRef.current = setTimeout(() => {
          timerRef.current = null
          commit(next)
        }, COMMIT_DEBOUNCE_MS)
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.currentTarget.blur()
        } else if (e.key === "Escape") {
          cancelPendingCommit()
          e.currentTarget.blur()
        }
      }}
    />
  )
}
